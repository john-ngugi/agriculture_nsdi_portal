"""Turns platform events into notifications, and decides who receives them."""
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from .models import DataRequest, Dataset, Notification, User
from .security import has_role, now

STEWARDS = {"kind": "role", "min": "steward"}
EVERYONE = {"kind": "everyone"}


def iso(value: datetime | None) -> str | None:
    """Same form as JavaScript's toISOString(), which the portal compares as text"""
    return value.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z") if value else None


def owns(user: User | None, owner_id: str | None, organisation: str) -> bool:
    """Data owner: the uploader, or a data provider confirmed as belonging to the custodian organisation."""
    if user is None:
        return False
    if owner_id and owner_id == user.id:
        return True
    return has_role(user, "publisher") and user.organisation_verified and user.organisation == organisation


def matches(rule: dict[str, Any], user: User) -> bool:
    match rule["kind"]:
        case "everyone":
            return True
        case "role":
            return has_role(user, rule["min"])
        case "user":
            return user.id == rule["id"]
        case "dataOwner":
            return owns(user, rule.get("ownerId"), rule["organisation"])
    return False


def emit(db: Session, category: str, title: str, body: str, link: str, audience: list[dict], except_: list[dict] | None = None) -> None:
    db.add(Notification(
        id=str(uuid.uuid4()), at=now(), category=category, title=title, body=body, link=link,
        audience=audience, except_=except_ or [],
    ))


def person(user: User) -> dict[str, Any]:
    return {"kind": "user", "id": user.id}


def dataset_status(db: Session, d: Dataset, actor: User) -> None:
    owner = {"kind": "dataOwner", "organisation": d.organisation, "ownerId": d.owner_id}
    link, me = f"/datasets/{d.id}", person(actor)
    if d.publication == "pendingReview":
        emit(db, "review", f"Ready for review: {d.title}", f"Submitted by {actor.name}.", link, [STEWARDS], [me])
    elif d.publication == "published":
        emit(db, "review", f"Your dataset was published: {d.title}",
             f"Approved by {actor.name}. Its services are now available.", link, [owner], [me])
        # owners already get the message above
        emit(db, "dataset", f"New dataset: {d.title}", f"Published by {d.organisation}.", link, [EVERYONE], [owner, me])
    elif d.publication == "rejected":
        emit(db, "review", f"Your dataset was not approved: {d.title}",
             f"Reviewed by {actor.name}. You can correct it and submit it again.", link, [owner], [me])


def dataset_removed(db: Session, d: Dataset, actor: User) -> None:
    if d.publication == "published":  # nobody was told about drafts
        emit(db, "dataset", f"Dataset removed: {d.title}",
             "It is no longer in the catalogue and its services have been switched off.", "/catalogue", [EVERYONE], [person(actor)])


def request_changed(db: Session, r: DataRequest, actor: User, note: str | None = None) -> None:
    if actor.id == r.requester_id:
        title = {
            "submitted": f"New data request {r.reference}",
            "inReview": f"{r.reference}: the requester replied",
            "withdrawn": f"{r.reference} was withdrawn",
        }[r.status]
        body = note if r.status == "inReview" and note else f"{r.requester['name']} — “{r.dataset_title}”."
        owner = {"kind": "dataOwner", "organisation": r.custodian["organisation"], "ownerId": r.owner_id}
        emit(db, "request", title, body, "/requests", [owner, STEWARDS], [person(actor)])
        return
    outcome = {
        "inReview": " is being reviewed", "moreInfo": ": more information needed", "approved": " was approved",
        "rejected": " was declined", "fulfilled": ": your data is ready",
    }[r.status]
    emit(db, "request", f"{r.reference}{outcome}", note or f"“{r.dataset_title}”", "/account?tab=requests",
         [{"kind": "user", "id": r.requester_id}])
