"""
Database tables. ISO 19115 metadata is kept whole as JSONB (its keys are the ISO element
names the portal uses); the parts that are searched or joined on have their own columns.
"""
from datetime import datetime
from typing import Any

from geoalchemy2 import Geometry
from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Index, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

Timestamp = DateTime(timezone=True)


class Organisation(Base):
    """People and datasets refer to it by name."""

    __tablename__ = "organisations"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(300))
    description: Mapped[str | None] = mapped_column(Text)
    website: Mapped[str | None] = mapped_column(Text)
    accent: Mapped[str | None] = mapped_column(String(7))  # #rrggbb
    logo: Mapped[str | None] = mapped_column(String(50))  # file name in storage/organisations/<id>
    created_at: Mapped[datetime] = mapped_column(Timestamp)

    __table_args__ = (Index("one_organisation_per_name", text("lower(name)"), unique=True),)


class Invitation(Base):
    __tablename__ = "invitations"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    organisation_id: Mapped[str] = mapped_column(ForeignKey("organisations.id", ondelete="CASCADE"), index=True)
    email: Mapped[str] = mapped_column(String(254))
    role: Mapped[str] = mapped_column(String(20))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    invited_by: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(Timestamp)
    expires_at: Mapped[datetime] = mapped_column(Timestamp)
    accepted_at: Mapped[datetime | None] = mapped_column(Timestamp)
    revoked_at: Mapped[datetime | None] = mapped_column(Timestamp)


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)  # always lower case
    name: Mapped[str] = mapped_column(String(200))
    organisation: Mapped[str] = mapped_column(String(200))
    # People type their own organisation when they register, so it gives no rights over that
    # organisation's data until one of its administrators (or a superadmin) has confirmed it.
    organisation_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    position: Mapped[str | None] = mapped_column(String(200))
    phone: Mapped[str | None] = mapped_column(String(50))
    role: Mapped[str] = mapped_column(String(20))
    password_hash: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(Timestamp)
    last_login_at: Mapped[datetime | None] = mapped_column(Timestamp)
    notification_prefs: Mapped[dict[str, bool]] = mapped_column(JSONB, default=dict)


class UserSession(Base):
    __tablename__ = "sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(Timestamp)


class PasswordReset(Base):
    """A link sent by email. Only the token's hash is stored; it works once, until expires_at."""

    __tablename__ = "password_resets"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(Timestamp)
    expires_at: Mapped[datetime] = mapped_column(Timestamp)


class ApiKey(Base):
    __tablename__ = "api_keys"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    prefix: Mapped[str] = mapped_column(String(20))
    key_hash: Mapped[str] = mapped_column(String(64), unique=True)
    scopes: Mapped[list[str]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(Timestamp)
    expires_at: Mapped[datetime | None] = mapped_column(Timestamp)
    last_used_at: Mapped[datetime | None] = mapped_column(Timestamp)
    revoked_at: Mapped[datetime | None] = mapped_column(Timestamp)


class Dataset(Base):
    __tablename__ = "datasets"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(Text)
    organisation: Mapped[str] = mapped_column(Text, index=True)  # custodian (pointOfContact)
    metadata_: Mapped[dict[str, Any]] = mapped_column("metadata", JSONB)
    format: Mapped[str] = mapped_column(String(20))
    data_type: Mapped[str] = mapped_column(String(10))  # raster | vector
    file_name: Mapped[str] = mapped_column(Text)
    technical: Mapped[dict[str, Any]] = mapped_column(JSONB)
    attributes: Mapped[list[dict[str, str]] | None] = mapped_column(JSONB(none_as_null=True))
    publication: Mapped[str] = mapped_column(String(20), index=True)
    uploaded_by: Mapped[str] = mapped_column(Text)
    owner_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    uploaded_at: Mapped[datetime] = mapped_column(Timestamp, index=True)
    synthetic: Mapped[bool] = mapped_column(Boolean, default=False)
    extent = mapped_column(Geometry("POLYGON", srid=4326, spatial_index=True), nullable=False)
    files: Mapped[list["DatasetFile"]] = relationship(cascade="all, delete-orphan", passive_deletes=True)


class DatasetFile(Base):
    __tablename__ = "dataset_files"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    dataset_id: Mapped[str] = mapped_column(ForeignKey("datasets.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(Text)
    path: Mapped[str] = mapped_column(Text)  # relative to STORAGE_DIR
    size: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(String(64))


class DataRequest(Base):
    """Keeps its own copy of the dataset title and custodian: requests outlive deleted datasets."""

    __tablename__ = "data_requests"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    reference: Mapped[str] = mapped_column(String(20), unique=True)
    dataset_id: Mapped[str] = mapped_column(String(64), index=True)
    dataset_title: Mapped[str] = mapped_column(Text)
    custodian: Mapped[dict[str, Any]] = mapped_column(JSONB)
    owner_id: Mapped[str | None] = mapped_column(String(64))
    requester_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    requester: Mapped[dict[str, Any]] = mapped_column(JSONB)
    details: Mapped[dict[str, Any]] = mapped_column(JSONB)  # purpose, area, format, deadline
    status: Mapped[str] = mapped_column(String(20), index=True)
    created_at: Mapped[datetime] = mapped_column(Timestamp)
    updated_at: Mapped[datetime] = mapped_column(Timestamp)
    history: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    # Prepared extract attached by the data owner; without one the stored upload is delivered
    delivery_path: Mapped[str | None] = mapped_column(Text)
    delivery_name: Mapped[str | None] = mapped_column(Text)
    delivery_expires_at: Mapped[datetime | None] = mapped_column(Timestamp)

    __table_args__ = (
        Index(
            "one_open_request_per_dataset", "requester_id", "dataset_id", unique=True,
            postgresql_where=text("status IN ('submitted', 'inReview', 'moreInfo', 'approved')"),
        ),
    )


class Notification(Base):
    """Stored once with an audience rule; who sees it is worked out when an inbox is opened."""

    __tablename__ = "notifications"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    at: Mapped[datetime] = mapped_column(Timestamp, index=True)
    category: Mapped[str] = mapped_column(String(20))
    title: Mapped[str] = mapped_column(Text)
    body: Mapped[str | None] = mapped_column(Text)
    link: Mapped[str | None] = mapped_column(Text)
    audience: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    except_: Mapped[list[dict[str, Any]]] = mapped_column("except", JSONB, default=list)


class Announcement(Base):
    """Written by an organisation for its own members. Platform news is automatic (see notify.py)."""

    __tablename__ = "announcements"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    organisation: Mapped[str | None] = mapped_column(Text)
    type: Mapped[str] = mapped_column(String(40))
    title: Mapped[str] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    link: Mapped[str | None] = mapped_column(Text)
    audience: Mapped[str] = mapped_column(String(20))
    important: Mapped[bool] = mapped_column(Boolean)
    status: Mapped[str] = mapped_column(String(20))  # draft | published | withdrawn
    publish_at: Mapped[datetime | None] = mapped_column(Timestamp)
    created_by: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(Timestamp)


class NotificationRead(Base):
    """message_id is a notification or an announcement"""

    __tablename__ = "notification_reads"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    message_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    viewed_at: Mapped[datetime] = mapped_column(Timestamp)
