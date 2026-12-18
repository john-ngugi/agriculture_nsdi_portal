"""Raw-data requests: submitted → review → decision → delivery."""
import uuid
from datetime import timedelta
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from sqlalchemy import func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from . import notify, storage
from .config import get_settings
from .models import DataRequest, Dataset, DatasetFile, User
from .notify import iso, owns
from .schemas import DataRequestIn, TransitionIn
from .security import Db, SignedIn, has_role, now

router = APIRouter(prefix="/api/requests")

# Allowed moves, by who makes them
OWNER_MOVES = {
    "submitted": {"inReview", "moreInfo", "approved", "rejected"},
    "inReview": {"moreInfo", "approved", "rejected"},
    "moreInfo": {"inReview", "rejected"},
    "approved": {"fulfilled"},
}
REQUESTER_MOVES = {
    "submitted": {"withdrawn"}, "inReview": {"withdrawn"}, "approved": {"withdrawn"},
    "moreInfo": {"inReview", "withdrawn"},  # inReview = answering the owner's question
}


def request_out(r: DataRequest) -> dict:
    out = {
        "id": r.id, "reference": r.reference, "datasetId": r.dataset_id, "datasetTitle": r.dataset_title, "custodian": r.custodian,
        "ownerId": r.owner_id, "requester": r.requester, **r.details, "status": r.status, "createdAt": iso(r.created_at),
        "updatedAt": iso(r.updated_at), "history": r.history,
    }
    if r.delivery_expires_at:
        out["delivery"] = {"url": f"/api/requests/{r.id}/download", "expiresAt": iso(r.delivery_expires_at)}
    return {k: v for k, v in out.items() if v is not None}


def can_decide(user: User, r: DataRequest) -> bool:
    """Nobody decides on their own request"""
    return r.requester_id != user.id and (has_role(user, "admin") or owns(user, r.owner_id, r.custodian["organisation"]))


def find(db: Session, user: User, request_id: str, lock: bool = False) -> DataRequest:
    q = select(DataRequest).where(DataRequest.id == request_id)
    r = db.scalar(q.with_for_update() if lock else q)
    if not r or not (r.requester_id == user.id or can_decide(user, r)):
        raise HTTPException(404, "Request not found.")
    return r


@router.get("/mine")
def mine(user: SignedIn, db: Db) -> list[dict]:
    q = select(DataRequest).where(DataRequest.requester_id == user.id).order_by(DataRequest.updated_at.desc())
    return [request_out(r) for r in db.scalars(q)]


@router.get("/inbox")
def inbox(user: SignedIn, db: Db) -> list[dict]:
    """Requests this person can act on as data owner, or as superadmin"""
    q = select(DataRequest).where(DataRequest.requester_id != user.id).order_by(DataRequest.updated_at.desc())
    if not has_role(user, "admin"):
        rules = [DataRequest.owner_id == user.id]
        if has_role(user, "publisher") and user.organisation_verified:
            rules.append(DataRequest.custodian["organisation"].astext == user.organisation)
        q = q.where(or_(*rules))
    return [request_out(r) for r in db.scalars(q)]


@router.post("", status_code=201)
def create(body: DataRequestIn, user: SignedIn, db: Db) -> dict:
    d = db.get(Dataset, body.datasetId)
    if not d or d.publication != "published":
        raise HTTPException(404, "This dataset is not available for requests.")
    if owns(user, d.owner_id, d.organisation):
        raise HTTPException(400, "Your organisation already owns this dataset.")
    at, contact = now(), d.metadata_["pointOfContact"]
    db.execute(text("SELECT pg_advisory_xact_lock(hashtext('data_request_reference'))"))  # references are numbered in order
    prefix = f"DR-{at.year}-"
    last = db.scalar(select(func.max(DataRequest.reference)).where(DataRequest.reference.startswith(prefix)))
    r = DataRequest(
        id=str(uuid.uuid4()), reference=f"{prefix}{int(last.removeprefix(prefix)) + 1 if last else 1:04}", dataset_id=d.id,
        dataset_title=d.title, owner_id=d.owner_id, requester_id=user.id, status="submitted", created_at=at, updated_at=at,
        custodian={k: v for k, v in {
            "organisation": d.organisation, "name": contact.get("individualName"), "email": contact["email"]}.items() if v},
        requester={"userId": user.id, "name": user.name, "email": user.email, **body.requester.model_dump(exclude_none=True)},
        details=body.model_dump(mode="json", exclude_none=True, exclude={"datasetId", "requester"}),
        history=[{"at": iso(at), "status": "submitted", "by": user.name, "note": f"Shared with {d.organisation} ({contact['email']})."}],
    )
    db.add(r)
    notify.request_changed(db, r, user)
    try:
        db.commit()
    except IntegrityError:
        raise HTTPException(409, "You already have an open request for this dataset.") from None
    return request_out(r)


def _move(db: Session, r: DataRequest, to: str, user: User, note: str | None) -> dict:
    """Records the step and commits"""
    moves = REQUESTER_MOVES if r.requester_id == user.id else OWNER_MOVES
    if to not in moves.get(r.status, set()):
        raise HTTPException(409, "That step isn't possible now. The request may have changed; reload the page.")
    if to in ("rejected", "moreInfo") and not note:
        raise HTTPException(400, "Please add a note for the requester.")
    at = now()
    r.status, r.updated_at = to, at
    r.history = [*r.history, {"at": iso(at), "status": to, "by": user.name, **({"note": note} if note else {})}]
    if to == "fulfilled":
        r.delivery_expires_at = at + timedelta(days=get_settings().delivery_days)
    notify.request_changed(db, r, user, note)
    db.commit()
    return request_out(r)


@router.post("/{request_id}/transition")
def transition(request_id: str, body: TransitionIn, user: SignedIn, db: Db) -> dict:
    if body.status == "fulfilled":
        raise HTTPException(400, "Use the deliver endpoint to send data.")
    return _move(db, find(db, user, request_id, lock=True), body.status, user, body.note)


@router.post("/{request_id}/deliver")
async def deliver(request_id: str, request: Request, user: SignedIn, db: Db) -> dict:
    """
    Multipart form: optional `note`, optional `file` (the prepared extract). Without a file the stored upload
    is delivered, which is only allowed when the whole dataset was requested.
    """
    r = await run_in_threadpool(find, db, user, request_id)
    if not can_decide(user, r):  # before any of the upload is read
        raise HTTPException(403, "You don't have permission to do that.")
    await run_in_threadpool(storage.require)
    db.rollback()  # no transaction held open while the file arrives
    form = await storage.read_form(request)
    try:
        note = str(form.get("note") or "").strip()[:5000] or None
        return await run_in_threadpool(_deliver, db, user, request_id, note, storage.uploads(form, "file"))
    finally:
        await form.close()


def _deliver(db: Session, user: User, request_id: str, note: str | None, files: list[UploadFile]) -> dict:
    r = find(db, user, request_id, lock=True)
    if r.status != "approved":
        raise HTTPException(409, "Only approved requests can be delivered.")
    if not files:
        if r.details["area"]["scope"] != "all":
            raise HTTPException(400, "Only part of the dataset was requested. Attach the extract for those counties.")
        if not db.scalar(select(func.count()).select_from(DatasetFile).where(DatasetFile.dataset_id == r.dataset_id)):
            raise HTTPException(400, "No file is stored for this dataset. Attach the data to deliver.")
        return _move(db, r, "fulfilled", user, note)
    folder = f"deliveries/{r.id}"
    storage.remove(folder)  # left over from an interrupted attempt
    try:
        saved = storage.save(files[0], folder)
        r.delivery_path, r.delivery_name = saved["path"], saved["name"]
        return _move(db, r, "fulfilled", user, note)
    except BaseException:
        db.rollback()
        storage.remove(folder)
        raise


@router.get("/{request_id}/download")
def download(request_id: str, user: SignedIn, db: Db) -> FileResponse:
    r = find(db, user, request_id)
    if r.status != "fulfilled" or not r.delivery_expires_at:
        raise HTTPException(404, "There is nothing to download for this request.")
    if r.delivery_expires_at < now():
        raise HTTPException(410, "This download link has expired. Send a new request if you still need the data.")
    storage.require()
    if r.delivery_path:
        path = storage.root() / r.delivery_path
        if path.is_file():
            return FileResponse(path, filename=f"{r.reference}{Path(r.delivery_name or '').suffix}", media_type="application/octet-stream")
        raise HTTPException(404, "The delivered file is no longer stored.")
    files = [(f.name, f.path) for f in db.scalars(select(DatasetFile).where(DatasetFile.dataset_id == r.dataset_id))]
    if not files or not all((storage.root() / rel).is_file() for _, rel in files):
        raise HTTPException(404, "This dataset's files are no longer stored.")
    bundle = storage.bundle(files)
    return FileResponse(bundle, filename=f"{r.reference}.zip", media_type="application/zip", background=BackgroundTask(bundle.unlink, missing_ok=True))
