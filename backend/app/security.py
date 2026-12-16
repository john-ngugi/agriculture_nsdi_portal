"""Passwords, sessions, API keys and role checks."""
import hashlib
import secrets
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from threading import Lock
from typing import Annotated
from urllib.parse import urlsplit

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Depends, HTTPException, Request
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .models import ApiKey, User, UserSession

# orgAdmin manages one organisation; admin is the superadmin, with access to everything
ROLES = ["viewer", "publisher", "orgAdmin", "admin"]
COOKIE = "agric_cop_session"
PASSWORD_RULES = "At least 10 characters, with upper- and lower-case letters, a number and a symbol."

Db = Annotated[Session, Depends(get_db)]
_hasher = PasswordHasher()  # Argon2id
_DUMMY_HASH = _hasher.hash(secrets.token_hex(16))


def now() -> datetime:
    return datetime.now(timezone.utc)


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def has_role(user: User | None, minimum: str) -> bool:
    return user is not None and ROLES.index(user.role) >= ROLES.index(minimum)


def manages(user: User | None, organisation: str) -> bool:
    """Superadmins manage every organisation; organisational admins only the one they are confirmed in."""
    if has_role(user, "admin"):
        return True
    return has_role(user, "orgAdmin") and user.organisation_verified and user.organisation == organisation


# ---------- passwords ----------
def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(user: User | None, password: str) -> bool:
    # Unknown accounts take as long as known ones, so timing doesn't reveal which emails exist
    try:
        return _hasher.verify(user.password_hash if user else _DUMMY_HASH, password) and user is not None
    except (VerificationError, InvalidHashError):
        return False


def password_ok(p: str) -> bool:
    return (
        10 <= len(p) <= 200 and any(c.islower() for c in p) and any(c.isupper() for c in p)
        and any(c.isdigit() for c in p) and any(not c.isalnum() for c in p)
    )


class LoginThrottle:
    """Slows password guessing. Per process: use a shared store when running several workers."""

    LIMIT, WINDOW = 10, 15 * 60

    def __init__(self) -> None:
        self._failures: dict[str, list[float]] = {}
        self._lock = Lock()

    def _recent(self, key: str) -> list[float]:
        cutoff = time.monotonic() - self.WINDOW
        return [t for t in self._failures.get(key, []) if t > cutoff]

    def check(self, key: str) -> None:
        with self._lock:
            if len(self._recent(key)) >= self.LIMIT:
                raise HTTPException(429, "Too many failed attempts. Wait 15 minutes and try again.")

    def fail(self, key: str) -> None:
        with self._lock:
            if len(self._failures) > 10_000:
                self._failures = {k: r for k in self._failures if (r := self._recent(k))}
            self._failures[key] = [*self._recent(key), time.monotonic()]

    def clear(self, key: str) -> None:
        with self._lock:
            self._failures.pop(key, None)


throttle = LoginThrottle()


# ---------- sessions ----------
def start_session(db: Session, user: User) -> str:
    token = secrets.token_urlsafe(32)
    db.execute(delete(UserSession).where(UserSession.expires_at < now()))
    expires = now() + timedelta(hours=get_settings().session_hours)
    db.add(UserSession(token_hash=sha256(token), user_id=user.id, expires_at=expires))
    return token


@dataclass
class Caller:
    user: User | None
    key: ApiKey | None = None


def require_same_origin(request: Request) -> None:
    """The cookie is SameSite=Lax; this also stops pages on other ports of the same host."""
    origin = request.headers.get("origin")
    if origin is not None and urlsplit(origin).netloc != request.headers.get("host"):
        raise HTTPException(403, "Cross-site request refused.")


def get_caller(request: Request, db: Db) -> Caller:
    secret = request.headers.get("x-api-key")
    if secret:
        key = db.scalar(select(ApiKey).where(ApiKey.key_hash == sha256(secret)))
        if not key or key.revoked_at or (key.expires_at and key.expires_at < now()):
            raise HTTPException(401, "This API key is invalid, expired or revoked.")
        key.last_used_at = now()
        db.commit()
        return Caller(db.get(User, key.user_id), key)
    token = request.cookies.get(COOKIE)
    if not token:
        return Caller(None)
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        require_same_origin(request)
    session = db.get(UserSession, sha256(token))
    if not session or session.expires_at < now():
        return Caller(None)
    return Caller(db.get(User, session.user_id))


AnyCaller = Annotated[Caller, Depends(get_caller)]


def require_scope(caller: Caller, scope: str) -> None:
    """API keys can do only what their scopes say; signed-in people are limited by role alone."""
    if caller.key and scope not in caller.key.scopes:
        raise HTTPException(403, f"This API key doesn't have the {scope} scope.")


def signed_in(caller: AnyCaller) -> User:
    if caller.key:
        raise HTTPException(403, "API keys can't be used here. Sign in instead.")
    if not caller.user:
        raise HTTPException(401, "Please sign in to continue.")
    return caller.user


SignedIn = Annotated[User, Depends(signed_in)]


def admin_only(user: SignedIn) -> User:
    if not has_role(user, "admin"):
        raise HTTPException(403, "Only superadmins can do that.")
    return user


Admin = Annotated[User, Depends(admin_only)]
