"""Inbox, preferences and announcements."""
import uuid
from datetime import timedelta

from fastapi import APIRouter, HTTPException
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from .models import Announcement, Notification, NotificationRead
from .notify import iso, matches
from .schemas import AnnouncementIn, PreferencesIn, ReadIn
from .security import Admin, Db, SignedIn, now

router = APIRouter(prefix="/api")

KEEP_VIEWED = timedelta(days=30)  # KEEP_VIEWED_DAYS in src/types/notifications.ts
MAX_EVENTS = 1000
DEFAULT_PREFS = {"announcement": True, "dataset": True, "review": True, "request": True}
AUDIENCES = {
    "everyone": {"kind": "everyone"}, "providers": {"kind": "role", "min": "publisher"}, "stewards": {"kind": "role", "min": "steward"},
}


@router.get("/notifications")
def inbox(user: SignedIn, db: Db) -> list[dict]:
    prefs = {**DEFAULT_PREFS, **(user.notification_prefs or {})}
    viewed = {r.message_id: r.viewed_at for r in db.scalars(select(NotificationRead).where(NotificationRead.user_id == user.id))}
    at = now()
    events = db.scalars(
        select(Notification).where(Notification.at >= user.created_at).order_by(Notification.at.desc()).limit(MAX_EVENTS))
    live = db.scalars(select(Announcement).where(Announcement.status == "published", Announcement.publish_at <= at))
    items = [
        {"id": n.id, "at": iso(n.at), "category": n.category, "title": n.title, "body": n.body, "link": n.link, "audience": []}
        for n in events
        if prefs[n.category] and any(matches(a, user) for a in n.audience) and not any(matches(a, user) for a in n.except_)
    ] + [
        {"id": a.id, "at": iso(a.publish_at), "category": "announcement", "title": a.title, "body": a.body, "link": a.link,
         "audience": [], "important": a.important}
        for a in live if (prefs["announcement"] or a.important) and matches(AUDIENCES[a.audience], user)
    ]
    # unread messages stay until viewed; viewed ones for 30 days after that
    items = [i for i in items if i["id"] not in viewed or viewed[i["id"]] >= at - KEEP_VIEWED]
    items.sort(key=lambda i: i["at"], reverse=True)
    return [{**{k: v for k, v in i.items() if v is not None}, "read": i["id"] in viewed} for i in items]


@router.put("/notifications/read", status_code=204)
def set_read(body: ReadIn, user: SignedIn, db: Db) -> None:
    if body.ids and body.read:
        rows = [{"user_id": user.id, "message_id": i, "viewed_at": now()} for i in set(body.ids)]
        db.execute(insert(NotificationRead).values(rows).on_conflict_do_nothing())  # viewing again doesn't restart the 30 days
    elif body.ids:
        db.execute(delete(NotificationRead).where(NotificationRead.user_id == user.id, NotificationRead.message_id.in_(body.ids)))
    db.commit()


@router.get("/notifications/preferences")
def get_preferences(user: SignedIn) -> dict:
    return {**DEFAULT_PREFS, **(user.notification_prefs or {})}


@router.put("/notifications/preferences", status_code=204)
def set_preferences(body: PreferencesIn, user: SignedIn, db: Db) -> None:
    user.notification_prefs = body.model_dump()
    db.commit()


# ---------- announcements: draft → scheduled / live → withdrawn ----------
def announcement_out(a: Announcement) -> dict:
    out = {
        "id": a.id, "type": a.type, "title": a.title, "body": a.body, "link": a.link, "audience": a.audience, "important": a.important,
        "status": a.status, "publishAt": iso(a.publish_at), "createdBy": a.created_by, "updatedAt": iso(a.updated_at),
    }
    return {k: v for k, v in out.items() if v is not None}


@router.get("/announcements")
def list_announcements(_: Admin, db: Db) -> list[dict]:
    return [announcement_out(a) for a in db.scalars(select(Announcement).order_by(Announcement.updated_at.desc()))]


def _fill(a: Announcement, body: AnnouncementIn, admin, db: Db) -> dict:
    if body.publishAt and not body.body:
        raise HTTPException(400, "Write the message.")
    if body.publishAt and body.publishAt.tzinfo is None:
        raise HTTPException(400, "The send time needs a time zone.")
    for field in ("type", "title", "body", "link", "audience", "important"):
        setattr(a, field, getattr(body, field))
    a.updated_at = now()
    a.status = "published" if body.publishAt else "draft"
    a.publish_at = max(body.publishAt, a.updated_at) if body.publishAt else None
    db.add(a)
    if body.publishAt:  # the author doesn't need an unread badge for their own message
        db.add(NotificationRead(user_id=admin.id, message_id=a.id, viewed_at=now()))
    db.commit()
    return announcement_out(a)


@router.post("/announcements", status_code=201)
def create_announcement(body: AnnouncementIn, admin: Admin, db: Db) -> dict:
    """Saves a draft; with `publishAt` it is sent, now or at that time."""
    return _fill(Announcement(id=str(uuid.uuid4()), created_by=admin.name), body, admin, db)


@router.put("/announcements/{announcement_id}")
def edit_announcement(announcement_id: str, body: AnnouncementIn, admin: Admin, db: Db) -> dict:
    a = db.get(Announcement, announcement_id, with_for_update=True)
    if not a:
        raise HTTPException(404, "Announcement not found.")
    if a.status != "draft":
        raise HTTPException(409, "Only drafts can be edited.")
    return _fill(a, body, admin, db)


@router.post("/announcements/{announcement_id}/withdraw", status_code=204)
def withdraw_announcement(announcement_id: str, _: Admin, db: Db) -> None:
    a = db.get(Announcement, announcement_id)
    if not a:
        raise HTTPException(404, "Announcement not found.")
    a.status, a.updated_at = "withdrawn", now()
    db.commit()
