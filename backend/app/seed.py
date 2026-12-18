"""Tables, plus the fictitious sample data used in demo mode."""
import json
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from . import models as m
from .db import Base
from .security import hash_password

DATA = Path(__file__).parent / "seed_data"


def load(name: str) -> Any:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def at(value: str) -> datetime:
    return datetime.fromisoformat(value)


# Every organisation that has confirmed members or real datasets
ADD_ORGANISATIONS = """
    INSERT INTO organisations (id, name, created_at)
    SELECT gen_random_uuid()::text, min(name), now() FROM (
        SELECT organisation AS name FROM users WHERE organisation_verified AND organisation <> ''
        UNION SELECT organisation FROM datasets WHERE NOT synthetic
    ) names GROUP BY lower(name) ON CONFLICT DO NOTHING"""


def create_schema(engine: Engine) -> None:
    with engine.begin() as c:
        c.execute(text("CREATE EXTENSION IF NOT EXISTS postgis"))
    Base.metadata.create_all(engine)
    with engine.begin() as c:  # databases made before organisations had their own administrators
        c.execute(text("ALTER TABLE announcements ADD COLUMN IF NOT EXISTS organisation TEXT"))
        c.execute(text("UPDATE users SET role = 'orgAdmin' WHERE role = 'steward'"))
        c.execute(text("""UPDATE notifications SET audience = replace(audience::text, '"steward"', '"admin"')::jsonb
                          WHERE audience::text LIKE '%"steward"%'"""))
        c.execute(text(ADD_ORGANISATIONS))


def data_type(fmt: str, metadata: dict) -> str:
    """A GeoPackage may hold rasters, so the stored representation type decides"""
    return "raster" if fmt == "GeoTIFF" or metadata["spatialRepresentationType"] == "grid" else "vector"


def dataset_row(rec: dict, **extra: Any) -> m.Dataset:
    """Portal record (src/types/iso19115.ts DatasetRecord) to table row"""
    meta = rec["metadata"]
    b = meta["geographicExtent"]
    return m.Dataset(
        id=rec["id"], title=meta["title"], organisation=meta["pointOfContact"]["organisationName"], metadata_=meta,
        format=rec["format"], data_type=data_type(rec["format"], meta), file_name=rec["fileName"], technical=rec["technical"],
        attributes=rec.get("attributes"), publication=rec["publication"], uploaded_by=rec["uploadedBy"],
        uploaded_at=at(rec["uploadedAt"]),
        extent=func.ST_MakeEnvelope(
            b["westBoundLongitude"], b["southBoundLatitude"], b["eastBoundLongitude"], b["northBoundLatitude"], 4326),
        **extra,
    )


def seed_datasets(db: Session) -> None:
    db.add_all(dataset_row(rec) for rec in load("datasets.json"))


def demo_leftovers(db: Session) -> list[str]:
    """What demo mode left in this database: accounts with public passwords, sample and synthetic datasets."""
    emails = [u["email"] for u in load("users.json")]
    found = [f"demo account {e}" for e in db.scalars(select(m.User.email).where(m.User.email.in_(emails)))]
    samples = db.scalar(select(func.count()).select_from(m.Dataset).where(m.Dataset.id.in_([r["id"] for r in load("datasets.json")])))
    synthetic = db.scalar(select(func.count()).select_from(m.Dataset).where(m.Dataset.synthetic))
    found += [f"{samples} sample datasets"] if samples else []
    found += [f"{synthetic} synthetic test datasets"] if synthetic else []
    return found


def seed_demo(db: Session) -> bool:
    """Fills an empty database; returns False if it already has accounts."""
    if db.scalar(select(func.count()).select_from(m.User)):
        return False
    for u in load("users.json"):
        db.add(m.User(
            id=u["id"], email=u["email"], name=u["name"], organisation=u["organisation"], organisation_verified=True,
            position=u["position"], role=u["role"], password_hash=hash_password(u["password"]),
            created_at=at("2026-01-15T08:00:00Z"), notification_prefs={},
        ))
    db.flush()
    seed_datasets(db)
    _seed_requests(db)
    _seed_messages(db)
    db.flush()
    db.execute(text(ADD_ORGANISATIONS))
    db.commit()
    return True


ENV_CENTRE = "Environmental Monitoring Centre (sample)"


def _seed_requests(db: Session) -> None:
    viewer, chebet = "Demo Data User", "M. Chebet"

    def add(n: int, dataset: int, title: str, details: dict, history: list[tuple]) -> None:
        events = [{"at": a, "status": s, "by": by, **({"note": note[0]} if note else {})} for a, s, by, *note in history]
        db.add(m.DataRequest(
            id=f"req-seed-{n}", reference=f"DR-2026-{n:04}", dataset_id=f"00000000-0000-4000-8000-{dataset:012}", dataset_title=title,
            custodian={"organisation": ENV_CENTRE, "name": chebet, "email": "eo@env.example.ke"}, requester_id="user-4",
            requester={
                "userId": "user-4", "name": viewer, "organisation": "University Research Group (sample)",
                "position": "Researcher", "email": "viewer@datahub.example.ke",
            },
            details={"format": "Cloud Optimized GeoTIFF", "acceptedTerms": True, **details},
            status=events[-1]["status"], created_at=at(events[0]["at"]), updated_at=at(events[-1]["at"]), history=events,
        ))

    add(1, 5, "Nakuru Sentinel-2 Mosaic Q1 2026", {
        "purposeCategory": "Research / academic",
        "purpose": "MSc thesis on smallholder maize yield estimation using Sentinel-2 surface reflectance in Nakuru County.",
        "projectTitle": "Maize yield estimation from Sentinel-2", "area": {"scope": "counties", "counties": ["Nakuru"]},
        "neededBy": "2027-01-31",
    }, [("2026-12-08T09:12:00.000Z", "submitted", viewer)])
    add(2, 3, "Meru County Land Use / Land Cover 2025", {
        "purposeCategory": "Extension services / farmer support",
        "purpose": "Targeting coffee extension visits in Meru by identifying smallholder cropland near forest margins.",
        "area": {"scope": "all"},
    }, [
        ("2026-11-28T14:30:00.000Z", "submitted", viewer), ("2026-12-01T10:00:00.000Z", "inReview", chebet),
        ("2026-12-02T08:05:00.000Z", "moreInfo", chebet,
         "Which extension programme is this for, and will the derived maps be shared publicly?"),
    ])
    add(3, 8, "Rangeland Condition Index 2026", {
        "purposeCategory": "Humanitarian or development programme",
        "purpose": "Drought early-warning bulletins for pastoralist communities in Marsabit and Isiolo.",
        "area": {"scope": "counties", "counties": ["Marsabit", "Isiolo"]},
    }, [
        ("2026-10-14T07:45:00.000Z", "submitted", viewer),
        ("2026-10-15T09:20:00.000Z", "approved", chebet,
         "Approved for non-commercial early-warning use. Please credit the Environmental Monitoring Centre."),
        ("2026-10-20T12:00:00.000Z", "fulfilled", chebet, "Clipped to Marsabit and Isiolo."),
    ])


def _seed_messages(db: Session) -> None:
    db.add_all([
        m.Notification(
            id="ntf-seed-1", at=at("2026-12-08T09:12:00Z"), category="request", title="New data request DR-2026-0001",
            body="Demo Data User asked for “Nakuru Sentinel-2 Mosaic Q1 2026”.", link="/requests", except_=[],
            audience=[{"kind": "dataOwner", "organisation": ENV_CENTRE}, {"kind": "role", "min": "admin"}],
        ),
        m.Notification(
            id="ntf-seed-2", at=at("2026-12-02T08:05:00Z"), category="request", title="DR-2026-0002: more information needed",
            body="Which extension programme is this for, and will the derived maps be shared publicly?",
            link="/account?tab=requests", audience=[{"kind": "user", "id": "user-4"}], except_=[],
        ),
        m.Notification(
            id="ntf-seed-3", at=at("2026-10-04T13:30:00Z"), category="dataset", title="New dataset: Coastal Mangrove Extent",
            body=f"Published by {ENV_CENTRE}.", link="/datasets/00000000-0000-4000-8000-000000000010",
            audience=[{"kind": "everyone"}], except_=[],
        ),
        m.Announcement(
            id="ann-seed-1", organisation=ENV_CENTRE, type="Event", title="Metadata clinic this Friday",
            body="Bring the datasets you plan to upload and we will complete their metadata together.",
            link="/upload", audience="organisation", important=False, status="published", publish_at=at("2026-12-14T12:00:00Z"),
            created_by="Demo Organisation Admin", updated_at=at("2026-12-14T12:00:00Z"),
        ),
    ])


# ---------- synthetic records, to try the portal at catalogue scale ----------
_SUBJECTS = [
    # name, format, ISO topic, resolution (m)
    ("Sentinel-2 mosaic", "GeoTIFF", "imageryBaseMapsEarthCover", 10), ("Land cover", "GeoTIFF", "imageryBaseMapsEarthCover", 10),
    ("Orthophoto", "GeoTIFF", "imageryBaseMapsEarthCover", 0.5), ("Rainfall anomaly", "GeoTIFF", "climatologyMeteorologyAtmosphere", 5000),
    ("Soil moisture", "GeoTIFF", "geoscientificInformation", 1000), ("Farm parcels", "GPKG", "farming", None),
    ("Building footprints", "GPKG", "structure", None), ("Health facilities", "CSV", "health", None),
    ("Schools", "CSV", "society", None), ("Water points", "GeoJSON", "inlandWaters", None),
    ("Road inventory", "Shapefile", "transportation", None), ("Ward boundaries", "Shapefile", "boundaries", None),
    ("Forest cover change", "GeoTIFF", "environment", 30), ("Power lines", "GeoJSON", "utilitiesCommunication", None),
    ("Land parcels (cadastre)", "GPKG", "planningCadastre", None),
]
_FORMATS = {
    "GPKG": ("GeoPackage", "1.3", ".gpkg"), "GeoTIFF": ("GeoTIFF", "1.1", ".tif"), "Shapefile": ("ESRI Shapefile", "1.0", ".zip"),
    "GeoJSON": ("GeoJSON", "RFC 7946", ".geojson"), "CSV": ("CSV (point coordinates)", "RFC 4180", ".csv"),
}


def synthetic_rows(n: int) -> list[m.Dataset]:
    import random

    rnd = random.Random(42)  # same records every time
    counties = load("counties.json")
    out = []
    for i in range(n):
        name, fmt, topic, resolution = rnd.choice(_SUBJECTS)
        county = rnd.choice(counties)
        half = rnd.uniform(0.1, 0.6) if rnd.random() < 0.85 else rnd.uniform(0.8, 2.3)  # mostly county-scale
        year, month = rnd.randint(2019, 2025), rnd.randint(1, 12)
        format_name, version, ext = _FORMATS[fmt]
        raster = fmt == "GeoTIFF"
        rec_id = str(uuid.UUID(int=rnd.getrandbits(128), version=4))
        uploaded = f"{year}-{month:02}-15T10:00:00.000Z"
        party = {"organisationName": "Synthetic test data", "email": "test@example.org"}
        meta = {
            "fileIdentifier": rec_id, "language": "eng", "characterSet": "utf8", "hierarchyLevel": "dataset",
            "contact": {**party, "role": "pointOfContact"}, "dateStamp": uploaded,
            "metadataStandardName": "ISO 19115:2003/19139", "metadataStandardVersion": "1.0",
            "title": f"{name} — {county['name']} {year} (test #{1000 + i})",
            "dates": [{"date": f"{year}-{month:02}-01", "dateType": "creation"}],
            "abstract": f"Synthetic {name.lower()} record for {county['name']} County used to stress-test the portal.",
            "status": "completed", "pointOfContact": {**party, "role": "custodian"},
            "keywords": [name.lower(), county["name"], "synthetic"], "topicCategory": [topic],
            "spatialRepresentationType": "grid" if raster else "vector",
            **({"spatialResolutionMetres": resolution} if resolution else {}),
            "resourceLanguage": "eng", "maintenanceFrequency": "irregular",
            "geographicExtent": {
                "westBoundLongitude": round(county["lon"] - half, 4), "eastBoundLongitude": round(county["lon"] + half, 4),
                "southBoundLatitude": round(county["lat"] - half, 4), "northBoundLatitude": round(county["lat"] + half, 4),
            },
            "geographicDescription": county["name"], "referenceSystem": {"code": "4326", "codeSpace": "EPSG"},
            "useLimitation": "Synthetic test data — not for use.", "accessConstraints": "license", "otherConstraints": "CC0 1.0",
            "classification": "unclassified", "distributionFormat": {"name": format_name, "version": version},
            "transferSize": int((rnd.uniform(50, 3050) if raster else rnd.uniform(1, 201)) * 1024 * 1024),
            "lineage": "Generated by the portal stress-test loader.",
        }
        out.append(dataset_row({
            "id": rec_id, "metadata": meta, "format": fmt, "fileName": f"synthetic_{1000 + i}{ext}",
            "technical": {"bands": rnd.randint(1, 4)} if raster else {"features": rnd.randint(100, 50_000)},
            "publication": rnd.choices(["published", "pendingReview", "draft"], [80, 12, 8])[0],
            "uploadedBy": "Synthetic loader", "uploadedAt": uploaded,
        }, synthetic=True))
    return out
