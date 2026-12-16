"""Inbox and preferences. Organisations write their announcements in routes_organisations.py."""
from datetime import timedelta

from fastapi import APIRouter
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from .models import Announcement, Notification, NotificationRead
from .notify import iso, matches
from .schemas import PreferencesIn, ReadIn
from .security import Db, SignedIn, now

router = APIRouter(prefix="/api")

KEEP_VIEWED = timedelta(days=30)  # KEEP_VIEWED_DAYS in src/types/notifications.ts
MAX_EVENTS = 1000
DEFAULT_PREFS = {"announcement": True, "dataset": True, "review": True, "request": True}


@router.get("/notifications")
def inbox(user: SignedIn, db: Db) -> list[dict]:
    prefs = {**DEFAULT_PREFS, **(user.notification_prefs or {})}
    viewed = {r.message_id: r.viewed_at for r in db.scalars(select(NotificationRead).where(NotificationRead.user_id == user.id))}
    at = now()
    events = db.scalars(
        select(Notification).where(Notification.at >= user.created_at).order_by(Notification.at.desc()).limit(MAX_EVENTS))
    live = db.scalars(select(Announcement).where(
        Announcement.organisation == user.organisation, Announcement.status == "published", Announcement.publish_at <= at,
    )) if user.organisation_verified else []
    items = [
        {"id": n.id, "at": iso(n.at), "category": n.category, "title": n.title, "body": n.body, "link": n.link, "audience": []}
        for n in events
        if prefs[n.category] and any(matches(a, user) for a in n.audience) and not any(matches(a, user) for a in n.except_)
    ] + [
        {"id": a.id, "at": iso(a.publish_at), "category": "announcement", "title": a.title, "body": a.body, "link": a.link,
         "audience": [], "important": a.important}
        for a in live if prefs["announcement"] or a.important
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

