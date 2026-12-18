"""Catalogue records and their files."""
import uuid
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse
from pydantic import ValidationError
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session, selectinload
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from . import mapdata, notify, storage
from .config import get_settings
from .models import Dataset, DatasetFile, User
from .notify import iso, owns
from .organisations import ensure_organisation
from .schemas import DataFormat, DatasetIn, DataType, Licence, Publication, StatusIn
from .security import Admin, AnyCaller, Caller, Db, has_role, manages, now, require_scope
from .seed import dataset_row, seed_datasets, synthetic_rows

router = APIRouter(prefix="/api")


def dataset_out(d: Dataset) -> dict:
    out = {
        "id": d.id, "metadata": d.metadata_, "format": d.format, "fileName": d.file_name, "technical": d.technical,
        "publication": d.publication, "uploadedBy": d.uploaded_by, "attributes": d.attributes, "ownerId": d.owner_id,
        "uploadedAt": iso(d.uploaded_at),
        "hasFile": bool(d.files),  # can be drawn on the map
    }
    return {k: v for k, v in out.items() if v is not None}


def visible(user: User | None):
    """Published records are public. Others: their data owner (see notify.owns) and superadmins."""
    if has_role(user, "admin"):
        return True
    rules = [Dataset.publication == "published"]
    if user:
        rules.append(Dataset.owner_id == user.id)
        if has_role(user, "publisher") and user.organisation_verified:
            rules.append(Dataset.organisation == user.organisation)
    return or_(*rules)


def find(db: Session, caller: Caller, dataset_id: str) -> Dataset:
    d = db.get(Dataset, dataset_id)
    if not d or not (d.publication == "published" or has_role(caller.user, "admin") or owns(caller.user, d.owner_id, d.organisation)):
        raise HTTPException(404, "This dataset does not exist in the catalogue.")
    return d


def writer(caller: Caller, minimum: str = "publisher") -> User:
    if not caller.user:
        raise HTTPException(401, "Please sign in to continue.")
    require_scope(caller, "datasets:write")
    if not has_role(caller.user, minimum):
        raise HTTPException(403, "You don't have permission to do that.")
    return caller.user


@router.get("/datasets")
def list_datasets(
    caller: AnyCaller, db: Db,
    text: Annotated[str | None, Query(max_length=200)] = None, format: DataFormat | None = None, dataType: DataType | None = None,
    topic: Annotated[str | None, Query(max_length=100)] = None, publication: Publication | None = None,
    licence: Licence | None = None,
    bbox: Annotated[str | None, Query(description="west,south,east,north in degrees")] = None,
) -> list[dict]:
    require_scope(caller, "catalogue:read")
    q = select(Dataset).options(selectinload(Dataset.files)).where(visible(caller.user)).order_by(Dataset.uploaded_at.desc(), Dataset.id)
    if format:
        q = q.where(Dataset.format == format)
    if dataType:
        q = q.where(Dataset.data_type == dataType)
    if publication:
        q = q.where(Dataset.publication == publication)
    if licence:
        q = q.where(Dataset.metadata_["otherConstraints"].astext == licence)
    if topic:
        q = q.where(Dataset.metadata_["topicCategory"].contains([topic]))
    if text and text.strip():
        fields = [Dataset.title, Dataset.file_name, *(Dataset.metadata_[k].astext for k in ("abstract", "geographicDescription", "keywords"))]
        q = q.where(or_(*(f.icontains(text.strip(), autoescape=True) for f in fields)))
    if bbox:
        try:
            w, s, e, n = (float(x) for x in bbox.split(","))
        except ValueError:
            raise HTTPException(400, "bbox must be four numbers: west,south,east,north.") from None
        q = q.where(func.ST_Intersects(Dataset.extent, func.ST_MakeEnvelope(w, s, e, n, 4326)))
    return [dataset_out(d) for d in db.scalars(q)]


@router.get("/datasets/{dataset_id}")
def get_dataset(dataset_id: str, caller: AnyCaller, db: Db) -> dict:
    require_scope(caller, "catalogue:read")
    return dataset_out(find(db, caller, dataset_id))


@router.get("/datasets/{dataset_id}/map")
def get_map(dataset_id: str, caller: AnyCaller, db: Db) -> dict:
    """The data itself, simplified for the coverage map: shapes without attributes, or where to place a picture."""
    require_scope(caller, "services:read")
    return mapdata.describe(find(db, caller, dataset_id))


@router.get("/datasets/{dataset_id}/map.png")
def get_map_picture(dataset_id: str, caller: AnyCaller, db: Db) -> FileResponse:
    require_scope(caller, "services:read")
    return FileResponse(mapdata.picture(find(db, caller, dataset_id)), media_type="image/png", headers={"Cache-Control": "private, no-cache"})


@router.post("/datasets", status_code=201)
async def create_dataset(request: Request, caller: AnyCaller, db: Db) -> dict:
    """Multipart form: `record` (JSON, as in src/types/iso19115.ts) and one or more `files`."""
    user = writer(caller)  # before any of the upload is read
    await run_in_threadpool(storage.require)
    form = await storage.read_form(request)
    try:
        body = DatasetIn.model_validate_json(str(form.get("record") or ""))
        return await run_in_threadpool(_create, db, user, body, storage.uploads(form, "files"))
    except ValidationError as e:
        first = e.errors()[0]
        raise HTTPException(422, f"{'.'.join(map(str, first['loc'])) or 'record'}: {first['msg']}") from None
    finally:
        await form.close()


def _create(db: Session, user: User, body: DatasetIn, files: list[UploadFile]) -> dict:
    storage.check_selection(body.format, [storage.safe_name(f.filename or "") for f in files])
    if db.get(Dataset, body.id):
        raise HTTPException(409, "A dataset with this identifier already exists.")
    if not has_role(user, "admin"):  # people upload for their own organisation only
        if not user.organisation:
            raise HTTPException(400, "Enter your organisation in your profile before uploading.")
        body.metadata.pointOfContact.organisationName = user.organisation
    folder = f"datasets/{body.id}"
    stamp = iso(now())
    try:
        saved = [storage.save(f, folder) for f in files]
        storage.check_contents(body.format, [storage.root() / s["path"] for s in saved])
        rec = body.model_dump(mode="json", exclude_none=True)
        rec["metadata"] |= {"fileIdentifier": body.id, "dateStamp": stamp, "transferSize": sum(s["size"] for s in saved)}
        rec |= {"uploadedBy": user.name, "uploadedAt": stamp}
        row = dataset_row(rec, owner_id=user.id)
        row.files = [DatasetFile(id=str(uuid.uuid4()), **s) for s in saved]
        db.add(row)
        if has_role(user, "admin"):
            ensure_organisation(db, row.organisation)
        db.flush()
        notify.dataset_status(db, row, user)
        db.commit()
    except BaseException:
        db.rollback()
        storage.remove(folder)
        raise
    return dataset_out(row)


@router.patch("/datasets/{dataset_id}/status")
def update_status(dataset_id: str, body: StatusIn, caller: AnyCaller, db: Db) -> dict:
    user = writer(caller)
    find(db, caller, dataset_id)
    # Locked, so two reviewers can't decide at once
    d = db.scalar(select(Dataset).where(Dataset.id == dataset_id).with_for_update().execution_options(populate_existing=True))
    if not d:
        raise HTTPException(404, "This dataset does not exist in the catalogue.")
    if body.status == "pendingReview":
        allowed_from, allowed = ("draft", "rejected"), manages(user, d.organisation) or d.owner_id == user.id
    else:
        allowed_from, allowed = ("pendingReview",), manages(user, d.organisation)
    if not allowed:
        raise HTTPException(403, "You don't have permission to do that.")
    if d.publication not in allowed_from:
        raise HTTPException(409, "This dataset's status has changed. Reload the page and try again.")
    d.publication = body.status
    meta = {**d.metadata_, "dateStamp": iso(now())}
    if body.status == "published" and not any(x["dateType"] == "publication" for x in meta["dates"]):
        meta["dates"] = [*meta["dates"], {"date": now().date().isoformat(), "dateType": "publication"}]
    d.metadata_ = meta
    notify.dataset_status(db, d, user)
    db.commit()
    return dataset_out(d)


@router.delete("/datasets/{dataset_id}", status_code=204)
def delete_dataset(dataset_id: str, caller: AnyCaller, db: Db) -> None:
    user = writer(caller)
    d = find(db, caller, dataset_id)
    if not manages(user, d.organisation) and not (d.owner_id == user.id and d.publication != "published"):
        raise HTTPException(403, "You don't have permission to do that.")
    storage.require()  # otherwise the record goes and its files stay behind on the NAS
    notify.dataset_removed(db, d, user)
    db.delete(d)
    db.commit()
    storage.remove(f"datasets/{dataset_id}")
    storage.remove_cache(f"maps/{dataset_id}")


# ---------- demo mode ----------
def _demo_only() -> None:
    # Outside demo mode these endpoints don't exist, as far as callers can tell
    if not get_settings().demo_mode:
        raise HTTPException(404, "Not Found")


@router.post("/demo/reset", status_code=204)
def reset_demo(_: Admin, db: Db) -> None:
    _demo_only()
    storage.require()
    db.execute(delete(Dataset))
    db.expire_all()
    seed_datasets(db)
    db.commit()
    storage.remove("datasets")
    storage.remove_cache("maps")


@router.post("/demo/synthetic", status_code=204)
def load_synthetic(_: Admin, db: Db, n: Annotated[int, Query(ge=1, le=5000)] = 1000) -> None:
    _demo_only()
    db.execute(delete(Dataset).where(Dataset.synthetic))
    db.expire_all()
    db.add_all(synthetic_rows(n))
    db.commit()
