"""Organisations: branding, members, invitations and announcements. Organisational admins manage only their own."""
import secrets
import uuid
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from . import notify, storage
from .models import Announcement, Invitation, NotificationRead, Organisation, User
from .notify import iso
from .organisations import ensure_organisation, find_organisation, leave
from .routes_accounts import user_out
from .schemas import AcceptInvitationIn, AnnouncementIn, BrandingIn, InvitationIn, MemberIn, OrganisationIn, TokenIn
from .security import PASSWORD_RULES, Admin, AnyCaller, Db, SignedIn, hash_password, manages, now, password_ok, require_same_origin, sha256

router = APIRouter(prefix="/api")

INVITATION_DAYS = 14
MAX_LOGO = 512 * 1024
LOGO_TYPES = {b"\x89PNG\r\n\x1a\n": "png", b"\xff\xd8\xff": "jpg"}


def organisation_out(o: Organisation) -> dict:
    out = {
        "id": o.id, "name": o.name, "description": o.description, "website": o.website, "accent": o.accent,
        # the address changes with the picture, so browsers don't keep showing the old one
        "logo": f"/api/organisations/{o.id}/logo?v={o.logo.split('.')[0]}" if o.logo else None,
    }
    return {k: v for k, v in out.items() if v is not None}


def managed(organisation_id: str, user: SignedIn, db: Db) -> Organisation:
    o = db.get(Organisation, organisation_id)
    if not o:
        raise HTTPException(404, "Organisation not found.")
    if not manages(user, o.name):
        raise HTTPException(403, "Only this organisation's administrators can do that.")
    return o


Managed = Annotated[Organisation, Depends(managed)]


# ---------- organisations and branding ----------
@router.get("/organisations")
def list_organisations(db: Db) -> list[dict]:
    """Public: names and branding only"""
    return [organisation_out(o) for o in db.scalars(select(Organisation).order_by(Organisation.name))]


@router.post("/organisations", status_code=201)
def add_organisation(body: OrganisationIn, admin: Admin, db: Db) -> dict:
    if find_organisation(db, body.name):
        raise HTTPException(409, "An organisation with this name already exists.")
    o = ensure_organisation(db, body.name)
    notify.organisation_added(db, o.name, admin)
    db.commit()
    return organisation_out(o)


@router.put("/organisations/{organisation_id}")
def set_branding(body: BrandingIn, o: Managed, db: Db) -> dict:
    o.description, o.website, o.accent = body.description or None, body.website or None, body.accent
    db.commit()
    return organisation_out(o)


@router.put("/organisations/{organisation_id}/logo")
async def set_logo(request: Request, o: Managed, db: Db) -> dict:
    """The request body is the picture itself (PNG or JPEG)"""
    await run_in_threadpool(storage.require)
    data = b""
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_LOGO:
            raise HTTPException(413, "The logo must be smaller than 512 KB.")
    ext = next((e for magic, e in LOGO_TYPES.items() if data.startswith(magic)), None)
    if not ext:
        raise HTTPException(400, "The logo must be a PNG or JPEG picture.")
    return await run_in_threadpool(_store_logo, db, o, data, ext)


def _store_logo(db: Session, o: Organisation, data: bytes, ext: str) -> dict:
    old, o.logo = o.logo, f"{uuid.uuid4().hex}.{ext}"
    storage.write_bytes(f"organisations/{o.id}/{o.logo}", data)
    db.commit()
    if old:
        (storage.root() / "organisations" / o.id / old).unlink(missing_ok=True)
    return organisation_out(o)


@router.delete("/organisations/{organisation_id}/logo")
def remove_logo(o: Managed, db: Db) -> dict:
    storage.require()
    o.logo = None
    db.commit()
    storage.remove(f"organisations/{o.id}")
    return organisation_out(o)


@router.get("/organisations/{organisation_id}/logo")
def get_logo(organisation_id: str, db: Db) -> FileResponse:
    o = db.get(Organisation, organisation_id)
    if o and o.logo:
        storage.require()
    path = storage.root() / "organisations" / o.id / o.logo if o and o.logo else None
    if not path or not path.is_file():
        raise HTTPException(404, "This organisation has no logo.")
    return FileResponse(
        path, media_type="image/png" if path.suffix == ".png" else "image/jpeg",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=86400"},
    )


# ---------- members ----------
@router.get("/organisations/{organisation_id}/members")
def list_members(o: Managed, db: Db) -> list[dict]:
    """Includes people who entered this organisation when registering and still need confirming"""
    return [user_out(u) for u in db.scalars(select(User).where(User.organisation == o.name).order_by(User.name))]


def _member(db: Session, o: Organisation, user_id: str, actor: User) -> User:
    u = db.get(User, user_id, with_for_update=True)
    if not u or u.organisation != o.name:
        raise HTTPException(404, "This person is not in the organisation.")
    if u.id == actor.id:
        raise HTTPException(400, "You can't change your own membership here.")
    if u.role == "admin":
        raise HTTPException(403, "Superadmins are managed under All users.")
    return u


@router.patch("/organisations/{organisation_id}/members/{user_id}")
def update_member(user_id: str, body: MemberIn, o: Managed, user: SignedIn, db: Db) -> dict:
    """Confirms the person belongs to the organisation, and sets their role in it"""
    u = _member(db, o, user_id, user)
    if not u.organisation_verified:
        u.organisation_verified = True
        notify.membership_confirmed(db, u, o.name)
    if body.role:
        u.role = body.role
    db.commit()
    return user_out(u)


@router.delete("/organisations/{organisation_id}/members/{user_id}", status_code=204)
def remove_member(user_id: str, o: Managed, user: SignedIn, db: Db) -> None:
    """Their account stays, as a data user without an organisation"""
    u = _member(db, o, user_id, user)
    leave(db, u)
    u.organisation, u.role = "", "viewer"
    db.commit()


# ---------- invitations ----------
def invitation_out(i: Invitation) -> dict:
    state = "accepted" if i.accepted_at else "cancelled" if i.revoked_at else "expired" if i.expires_at < now() else "open"
    return {
        "id": i.id, "email": i.email, "role": i.role, "invitedBy": i.invited_by, "createdAt": iso(i.created_at),
        "expiresAt": iso(i.expires_at), "state": state,
    }


@router.get("/organisations/{organisation_id}/invitations")
def list_invitations(o: Managed, db: Db) -> list[dict]:
    q = select(Invitation).where(Invitation.organisation_id == o.id).order_by(Invitation.created_at.desc()).limit(200)
    return [invitation_out(i) for i in db.scalars(q)]


@router.post("/organisations/{organisation_id}/invitations", status_code=201)
def invite(body: InvitationIn, o: Managed, user: SignedIn, db: Db) -> dict:
    """Returns the invitation token exactly once; only its hash is stored. No email is sent."""
    email, at = body.email.lower(), now()
    if db.scalar(select(User.id).where(User.email == email, User.organisation == o.name, User.organisation_verified)):
        raise HTTPException(409, "This person is already a member.")
    earlier = select(Invitation).where(
        Invitation.organisation_id == o.id, Invitation.email == email, Invitation.accepted_at.is_(None), Invitation.revoked_at.is_(None))
    for old in db.scalars(earlier):
        old.revoked_at = at  # replaced by the new one
    token = secrets.token_urlsafe(32)
    i = Invitation(
        id=str(uuid.uuid4()), organisation_id=o.id, email=email, role=body.role, token_hash=sha256(token), invited_by=user.name,
        created_at=at, expires_at=at + timedelta(days=INVITATION_DAYS),
    )
    db.add(i)
    db.commit()
    return {"invitation": invitation_out(i), "token": token}


@router.delete("/organisations/{organisation_id}/invitations/{invitation_id}", status_code=204)
def cancel_invitation(invitation_id: str, o: Managed, db: Db) -> None:
    i = db.get(Invitation, invitation_id)
    if not i or i.organisation_id != o.id:
        raise HTTPException(404, "Invitation not found.")
    i.revoked_at = i.revoked_at or now()
    db.commit()


def _open_invitation(db: Session, token: str, lock: bool = False) -> tuple[Invitation, Organisation]:
    q = select(Invitation).where(Invitation.token_hash == sha256(token))
    i = db.scalar(q.with_for_update() if lock else q)
    if not i or i.accepted_at or i.revoked_at or i.expires_at < now():
        raise HTTPException(404, "This invitation is no longer valid. Ask your organisation for a new one.")
    return i, db.get_one(Organisation, i.organisation_id)


@router.post("/invitations/lookup")
def look_up_invitation(body: TokenIn, db: Db) -> dict:
    i, o = _open_invitation(db, body.token)
    return {"email": i.email, "role": i.role, "invitedBy": i.invited_by, "organisation": organisation_out(o)}


@router.post("/invitations/accept", dependencies=[Depends(require_same_origin)])
def accept_invitation(body: AcceptInvitationIn, caller: AnyCaller, db: Db) -> dict:
    """Signed in: joins with that account. Otherwise creates an account for the invited email address."""
    i, o = _open_invitation(db, body.token, lock=True)
    user = None if caller.key else caller.user
    if user:
        if user.email != i.email:
            raise HTTPException(403, f"This invitation is for {i.email}. Log in with that account to accept it.")
        if user.role == "admin":
            raise HTTPException(400, "Superadmins already have access to every organisation.")
        if user.organisation != o.name:
            leave(db, user)
        user.organisation, user.organisation_verified, user.role = o.name, True, i.role
    else:
        if not body.name or not body.password:
            raise HTTPException(400, "Enter your name and a password.")
        if not password_ok(body.password):
            raise HTTPException(400, PASSWORD_RULES)
        user = User(
            id=str(uuid.uuid4()), email=i.email, name=body.name, organisation=o.name, organisation_verified=True, role=i.role,
            password_hash=hash_password(body.password), created_at=now(), notification_prefs={},
        )
        db.add(user)
    i.accepted_at = now()
    try:
        db.flush()
    except IntegrityError:
        raise HTTPException(409, "You already have an account with this email. Log in, then open the invitation link again.") from None
    notify.member_joined(db, user, o.name)
    db.commit()
    return user_out(user)


# ---------- announcements to the organisation's members: draft → scheduled / live → withdrawn ----------
def announcement_out(a: Announcement) -> dict:
    out = {
        "id": a.id, "type": a.type, "title": a.title, "body": a.body, "link": a.link, "important": a.important,
        "status": a.status, "publishAt": iso(a.publish_at), "createdBy": a.created_by, "updatedAt": iso(a.updated_at),
    }
    return {k: v for k, v in out.items() if v is not None}


@router.get("/organisations/{organisation_id}/announcements")
def list_announcements(o: Managed, db: Db) -> list[dict]:
    q = select(Announcement).where(Announcement.organisation == o.name).order_by(Announcement.updated_at.desc())
    return [announcement_out(a) for a in db.scalars(q)]


def _fill(a: Announcement, body: AnnouncementIn, author: User, db: Session) -> dict:
    if body.publishAt and not body.body:
        raise HTTPException(400, "Write the message.")
    if body.publishAt and body.publishAt.tzinfo is None:
        raise HTTPException(400, "The send time needs a time zone.")
    for field in ("type", "title", "body", "link", "important"):
        setattr(a, field, getattr(body, field))
    a.updated_at = now()
    a.status = "published" if body.publishAt else "draft"
    a.publish_at = max(body.publishAt, a.updated_at) if body.publishAt else None
    db.add(a)
    if body.publishAt:  # the author doesn't need an unread badge for their own message
        db.add(NotificationRead(user_id=author.id, message_id=a.id, viewed_at=now()))
    db.commit()
    return announcement_out(a)


def _announcement(db: Session, o: Organisation, announcement_id: str) -> Announcement:
    a = db.get(Announcement, announcement_id, with_for_update=True)
    if not a or a.organisation != o.name:
        raise HTTPException(404, "Announcement not found.")
    return a


@router.post("/organisations/{organisation_id}/announcements", status_code=201)
def create_announcement(body: AnnouncementIn, o: Managed, user: SignedIn, db: Db) -> dict:
    """Saves a draft; with `publishAt` it is sent, now or at that time."""
    return _fill(Announcement(id=str(uuid.uuid4()), organisation=o.name, audience="organisation", created_by=user.name), body, user, db)


@router.put("/organisations/{organisation_id}/announcements/{announcement_id}")
def edit_announcement(announcement_id: str, body: AnnouncementIn, o: Managed, user: SignedIn, db: Db) -> dict:
    a = _announcement(db, o, announcement_id)
    if a.status != "draft":
        raise HTTPException(409, "Only drafts can be edited.")
    return _fill(a, body, user, db)


@router.post("/organisations/{organisation_id}/announcements/{announcement_id}/withdraw", status_code=204)
def withdraw_announcement(announcement_id: str, o: Managed, db: Db) -> None:
    a = _announcement(db, o, announcement_id)
    a.status, a.updated_at = "withdrawn", now()
    db.commit()
