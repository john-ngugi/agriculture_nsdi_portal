"""Sign-in, profiles, API keys and (admin) user management."""
import secrets
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from .config import get_settings
from .models import ApiKey, User, UserSession
from .notify import iso
from .schemas import ApiKeyIn, LoginIn, PasswordIn, ProfileIn, RegisterIn, UserAdminIn
from .security import (
    COOKIE, PASSWORD_RULES, Admin, AnyCaller, Db, SignedIn, has_role, hash_password, now, password_ok, require_same_origin,
    sha256, start_session, throttle, verify_password,
)

router = APIRouter(prefix="/api")


def user_out(u: User) -> dict:
    out = {
        "id": u.id, "email": u.email, "name": u.name, "organisation": u.organisation, "organisationVerified": u.organisation_verified,
        "position": u.position, "phone": u.phone, "role": u.role, "createdAt": iso(u.created_at), "lastLoginAt": iso(u.last_login_at),
    }
    return {k: v for k, v in out.items() if v is not None}


def key_out(k: ApiKey) -> dict:
    out = {
        "id": k.id, "userId": k.user_id, "name": k.name, "prefix": k.prefix, "scopes": k.scopes, "createdAt": iso(k.created_at),
        "expiresAt": iso(k.expires_at), "lastUsedAt": iso(k.last_used_at), "revokedAt": iso(k.revoked_at),
    }
    return {k_: v for k_, v in out.items() if v is not None}


# ---------- sessions ----------
@router.post("/auth/login", dependencies=[Depends(require_same_origin)])
def login(body: LoginIn, request: Request, response: Response, db: Db) -> dict:
    email = body.email.strip().lower()
    throttle_key = f"{request.client.host if request.client else ''}|{email}"
    throttle.check(throttle_key)
    user = db.scalar(select(User).where(User.email == email))
    # Same message for unknown email and wrong password: don't reveal which accounts exist
    if not verify_password(user, body.password) or user is None:
        throttle.fail(throttle_key)
        raise HTTPException(401, "Incorrect email or password.")
    throttle.clear(throttle_key)
    user.last_login_at = now()
    token = start_session(db, user)
    db.commit()
    settings = get_settings()
    response.set_cookie(
        COOKIE, token, httponly=True, samesite="lax", secure=settings.cookie_secure, path="/api",
        max_age=settings.session_hours * 3600 if body.remember else None,
    )
    return user_out(user)


@router.post("/auth/logout", status_code=204, dependencies=[Depends(require_same_origin)])
def logout(request: Request, response: Response, db: Db) -> None:
    token = request.cookies.get(COOKIE)
    if token:
        db.execute(delete(UserSession).where(UserSession.token_hash == sha256(token)))
        db.commit()
    response.delete_cookie(COOKIE, path="/api")


@router.get("/auth/me")
def me(caller: AnyCaller) -> dict | None:
    return user_out(caller.user) if caller.user and not caller.key else None


# ---------- own account ----------
@router.post("/auth/register", status_code=201, dependencies=[Depends(require_same_origin)])
def register(body: RegisterIn, db: Db) -> dict:
    if not password_ok(body.password):
        raise HTTPException(400, PASSWORD_RULES)
    user = User(
        id=str(uuid.uuid4()), email=body.email.lower(), name=body.name, organisation=body.organisation, organisation_verified=False,
        role=body.role, password_hash=hash_password(body.password), created_at=now(), notification_prefs={},
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        raise HTTPException(409, "An account with this email already exists.") from None
    return user_out(user)


@router.put("/account/profile")
def update_profile(body: ProfileIn, user: SignedIn, db: Db) -> dict:
    if body.organisation != user.organisation:
        user.organisation_verified = False
    user.name, user.organisation, user.position, user.phone = body.name, body.organisation, body.position or None, body.phone or None
    db.commit()
    return user_out(user)


@router.put("/account/password", status_code=204)
def change_password(body: PasswordIn, user: SignedIn, request: Request, db: Db) -> None:
    throttle.check(f"password|{user.id}")
    if not verify_password(user, body.current):
        throttle.fail(f"password|{user.id}")
        raise HTTPException(400, "Current password is incorrect.")
    if not password_ok(body.next):
        raise HTTPException(400, PASSWORD_RULES)
    user.password_hash = hash_password(body.next)
    # Signs out every other device
    db.execute(delete(UserSession).where(UserSession.user_id == user.id, UserSession.token_hash != sha256(request.cookies[COOKIE])))
    db.commit()


# ---------- API keys ----------
@router.get("/account/keys")
def list_keys(user: SignedIn, db: Db) -> list[dict]:
    return [key_out(k) for k in db.scalars(select(ApiKey).where(ApiKey.user_id == user.id).order_by(ApiKey.created_at.desc()))]


@router.post("/account/keys", status_code=201)
def create_key(body: ApiKeyIn, user: SignedIn, db: Db) -> dict:
    """Returns the key itself exactly once; only its hash is stored."""
    if "datasets:write" in body.scopes and not has_role(user, "publisher"):
        raise HTTPException(403, "The datasets:write scope needs the Data provider role.")
    secret = f"acop_{secrets.token_urlsafe(24)}"
    key = ApiKey(
        id=str(uuid.uuid4()), user_id=user.id, name=body.name, prefix=secret[:12], key_hash=sha256(secret),
        scopes=sorted(set(body.scopes)), created_at=now(),
        expires_at=now() + timedelta(days=body.expiresInDays) if body.expiresInDays else None,
    )
    db.add(key)
    db.commit()
    return {"key": key_out(key), "secret": secret}


@router.delete("/account/keys/{key_id}", status_code=204)
def revoke_key(key_id: str, user: SignedIn, db: Db) -> None:
    key = db.get(ApiKey, key_id)
    if not key or key.user_id != user.id:
        raise HTTPException(404, "API key not found.")
    key.revoked_at = key.revoked_at or now()
    db.commit()


# ---------- user management ----------
@router.get("/users")
def list_users(_: Admin, db: Db) -> list[dict]:
    return [user_out(u) for u in db.scalars(select(User).order_by(User.created_at))]


@router.patch("/users/{user_id}")
def update_user(user_id: str, body: UserAdminIn, admin: Admin, db: Db) -> dict:
    """Change someone's role, or confirm that they belong to the organisation they entered."""
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found.")
    if body.role and user.id == admin.id and body.role != "admin":
        raise HTTPException(400, "You can't remove your own administrator role.")
    if body.role:
        user.role = body.role
    if body.organisationVerified is not None:
        user.organisation_verified = body.organisationVerified
    db.commit()
    return user_out(user)
