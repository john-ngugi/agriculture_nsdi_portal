"""Organisations: names, and what happens to people's rights when they leave one."""
import uuid

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from .models import DataRequest, Dataset, Organisation, User
from .security import now


def find_organisation(db: Session, name: str) -> Organisation | None:
    return db.scalar(select(Organisation).where(func.lower(Organisation.name) == name.strip().lower()))


def official_name(db: Session, name: str) -> str:
    """Rights follow the exact name, so a different capitalisation must not create a second organisation"""
    found = find_organisation(db, name)
    return found.name if found else name


def ensure_organisation(db: Session, name: str) -> Organisation:
    org = find_organisation(db, name)
    if not org:
        org = Organisation(id=str(uuid.uuid4()), name=name, created_at=now())
        db.add(org)
        db.flush()
    return org


def leave(db: Session, user: User) -> None:
    """The organisation keeps its data: someone who leaves no longer owns what they uploaded for it."""
    if user.organisation_verified:
        for table, organisation in ((Dataset, Dataset.organisation), (DataRequest, DataRequest.custodian["organisation"].astext)):
            db.execute(
                update(table).where(table.owner_id == user.id, organisation == user.organisation).values(owner_id=None),
                execution_options={"synchronize_session": False},
            )
    user.organisation_verified = False
    if user.role == "orgAdmin":
        user.role = "publisher"
