"""Request bodies. Field names match src/types/*.ts, so records pass through unchanged."""
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Str = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
LongStr = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20_000)]
OptStr = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None
Email = Annotated[str, StringConstraints(strip_whitespace=True, max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")]

Role = Literal["viewer", "publisher", "orgAdmin", "admin"]
MemberRole = Literal["viewer", "publisher", "orgAdmin"]  # only superadmins make superadmins
# Only public data is accepted, under one of these open licences (LICENCES in src/types/iso19115.ts)
Licence = Literal["CC0 1.0", "CC BY 4.0", "CC BY-SA 4.0", "CC BY-NC 4.0", "CC BY-NC-SA 4.0", "ODbL 1.0"]
Publication = Literal["draft", "pendingReview", "published", "rejected"]
DataFormat = Literal["GPKG", "GeoTIFF", "Shapefile", "GeoJSON", "CSV", "XLSX"]
DataType = Literal["raster", "vector"]
RequestStatus = Literal["submitted", "inReview", "moreInfo", "approved", "rejected", "fulfilled", "withdrawn"]
Scope = Literal["catalogue:read", "services:read", "processes:execute", "datasets:write"]


# ---------- accounts ----------
class LoginIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)
    remember: bool = False


class RegisterIn(BaseModel):
    email: Email
    password: str = Field(max_length=200)
    name: Str
    organisation: Str
    role: Literal["viewer", "publisher"] = "viewer"  # higher roles are granted by an administrator


class ProfileIn(BaseModel):
    name: Str
    organisation: Str
    position: OptStr = None
    phone: Annotated[str, StringConstraints(strip_whitespace=True, max_length=50)] | None = None


class PasswordIn(BaseModel):
    current: str = Field(max_length=200)
    next: str = Field(max_length=200)


class ResetRequestIn(BaseModel):
    email: str = Field(max_length=254)


class ResetIn(BaseModel):
    token: str = Field(max_length=200)
    password: str = Field(max_length=200)


class ApiKeyIn(BaseModel):
    name: Str
    scopes: list[Scope] = Field(min_length=1)
    expiresInDays: int | None = Field(default=None, ge=1, le=3650)


class UserAdminIn(BaseModel):
    role: Role | None = None
    organisationVerified: bool | None = None


# ---------- organisations ----------
class OrganisationIn(BaseModel):
    name: Str


class BrandingIn(BaseModel):
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] | None = None
    website: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300, pattern=r"^(https?://[^\s]+)?$")] | None = None
    accent: Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None


class MemberIn(BaseModel):
    role: MemberRole | None = None


class InvitationIn(BaseModel):
    email: Email
    role: MemberRole = "viewer"


class TokenIn(BaseModel):
    token: str = Field(max_length=200)


class AcceptInvitationIn(TokenIn):
    name: Str | None = None
    password: str | None = Field(default=None, max_length=200)


# ---------- datasets (ISO 19115) ----------
class Party(BaseModel):
    individualName: OptStr = None
    organisationName: Str
    positionName: OptStr = None
    email: Email
    phone: OptStr = None
    role: Str


class BoundingBox(BaseModel):
    westBoundLongitude: float = Field(ge=-180, le=180)
    eastBoundLongitude: float = Field(ge=-180, le=180)
    southBoundLatitude: float = Field(ge=-90, le=90)
    northBoundLatitude: float = Field(ge=-90, le=90)

    @model_validator(mode="after")
    def ordered(self):
        if self.westBoundLongitude > self.eastBoundLongitude or self.southBoundLatitude > self.northBoundLatitude:
            raise ValueError("West must be less than east, and south less than north.")
        return self


class CitationDate(BaseModel):
    date: date
    dateType: Literal["creation", "publication", "revision"]


class Period(BaseModel):
    begin: Str
    end: Str


class ReferenceSystem(BaseModel):
    code: Str
    codeSpace: Literal["EPSG"]


class DistributionFormat(BaseModel):
    name: Str
    version: Str


class Metadata(BaseModel):
    fileIdentifier: Str
    language: Str
    characterSet: Literal["utf8"]
    hierarchyLevel: Literal["dataset", "series", "service"]
    contact: Party
    dateStamp: datetime
    metadataStandardName: Str
    metadataStandardVersion: Str
    title: Str
    alternateTitle: OptStr = None
    dates: list[CitationDate] = Field(min_length=1, max_length=20)
    abstract: LongStr
    purpose: LongStr | None = None
    status: Str
    pointOfContact: Party
    keywords: list[Str] = Field(max_length=100)
    topicCategory: list[Str] = Field(min_length=1, max_length=19)
    spatialRepresentationType: Literal["vector", "grid", "textTable", "tin", "stereoModel", "video"]
    equivalentScale: float | None = None
    spatialResolutionMetres: float | None = None
    resourceLanguage: Str
    maintenanceFrequency: Str
    geographicExtent: BoundingBox
    geographicDescription: OptStr = None
    temporalExtent: Period | None = None
    referenceSystem: ReferenceSystem
    useLimitation: LongStr
    accessConstraints: Literal["license"]
    otherConstraints: Licence
    classification: Literal["unclassified"]
    distributionFormat: DistributionFormat
    transferSize: int = Field(ge=0)
    onlineResource: OptStr = None
    lineage: LongStr


class Attribute(BaseModel):
    name: Annotated[str, StringConstraints(max_length=300)]
    type: Annotated[str, StringConstraints(max_length=50)]


class DatasetIn(BaseModel):
    """Owner, dates and identifiers the server decides itself are ignored if sent."""

    model_config = ConfigDict(extra="ignore")
    id: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")]
    metadata: Metadata
    format: DataFormat
    fileName: Str
    technical: dict[str, str | int | float] = Field(default_factory=dict, max_length=50)
    publication: Literal["draft", "pendingReview"]
    attributes: list[Attribute] | None = Field(default=None, max_length=2000)


class StatusIn(BaseModel):
    status: Literal["pendingReview", "published", "rejected"]


# ---------- data requests ----------
class RequesterIn(BaseModel):
    organisation: Str
    position: OptStr = None
    phone: OptStr = None


class Area(BaseModel):
    scope: Literal["all", "counties"]
    counties: list[Str] | None = Field(default=None, max_length=47)

    @model_validator(mode="after")
    def has_counties(self):
        if self.scope == "counties" and not self.counties:
            raise ValueError("Choose at least one county.")
        if self.scope == "all":
            self.counties = None
        return self


class DataRequestIn(BaseModel):
    """Who is asking, the custodian and the title come from the server's own records."""

    model_config = ConfigDict(extra="ignore")
    datasetId: Str
    requester: RequesterIn
    purposeCategory: Str
    purpose: LongStr
    projectTitle: OptStr = None
    area: Area
    format: Str
    neededBy: date | None = None
    acceptedTerms: Literal[True]


class TransitionIn(BaseModel):
    status: RequestStatus
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=5000)] | None = None


# ---------- notifications ----------
class ReadIn(BaseModel):
    ids: list[Annotated[str, StringConstraints(max_length=64)]] = Field(max_length=2000)
    read: bool


class PreferencesIn(BaseModel):
    announcement: bool
    dataset: bool
    review: bool
    request: bool


class AnnouncementIn(BaseModel):
    type: Literal["News", "Event", "Notice"]
    title: Str
    body: Annotated[str, StringConstraints(strip_whitespace=True, max_length=20_000)]
    link: Annotated[str, StringConstraints(max_length=300, pattern=r"^/([^/\\].*)?$")] | None = None  # in-app paths only
    important: bool = False
    publishAt: datetime | None = None
