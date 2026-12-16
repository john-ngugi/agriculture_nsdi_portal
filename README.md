# Agric CoP (first draft)

Upload portal for national geospatial datasets with **ISO 19115:2003** metadata
(exported as **ISO/TS 19139 XML**), built with Vite + React + TypeScript and the
**IBM Carbon Design System** (`@carbon/react`, Carbon SCSS, `@carbon/charts-react`).

## Run

Needs Node.js, Python 3.11+ and PostgreSQL with PostGIS installed.

```powershell
npm install
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
.\.venv\Scripts\python.exe backend\manage.py dev     # database + API + web app, http://localhost:5173
npm run build                                          # type-check + production build
```

The first run creates a private database in `backend/.pgdata` (port 5440) and writes its generated password to
`backend/.env`; other databases on the computer are not touched. To use another PostgreSQL server, create
`backend/.env` from `backend/.env.example` first. API docs: http://localhost:5173/api/docs.

Tests: `pip install -r backend\requirements-dev.txt`, `python backend\manage.py start-db`, then `python -m pytest backend`.

**Before other people can reach it:** set `DEMO_MODE=false` with a new, empty database (the demo passwords are in this
repository), add an administrator with `python backend\manage.py create-admin`, serve over HTTPS and set
`COOKIE_SECURE=true`. There is no migration tool: `manage.py setup` creates missing tables and applies the small
upgrades listed in `backend/app/seed.py`. Back up first, and run it after pulling a new version.

## What's in the draft

| Page | Purpose |
|---|---|
| Dashboard | Dataset count, total volume, % of Kenya covered, counties with data, high-res raster coverage, charts by format / ISO topic / growth, coverage map, recent uploads |
| Upload dataset | 6-step wizard: file → identification → extent & CRS → constraints & lineage → contacts → ISO 19139 review |
| Data catalogue | Searchable, sortable table with structure / licence / topic / status filters |
| Dataset detail | Extent map, summary, **Access & APIs** tab with service URLs and output formats, full ISO 19115 view, XML export, review workflow |
| Coverage map | The uploaded data itself over Kenya, datasets per county, gap counties |
| Organisation | Members and invitations, data approvals, branding, announcements (organisational admins; superadmins for every organisation) |

**Ingest formats:** GeoPackage (`.gpkg`), GeoTIFF (`.tif/.tiff`), Shapefile (`.zip` or `.shp+.shx+.dbf(+.prj)`), GeoJSON (`.geojson/.json`),
CSV point tables (`.csv/.txt`) and Excel workbooks (`.xlsx`).

**CSV points:** the wizard auto-detects common coordinate headers (lat/latitude/y, lon/lng/longitude/x,
KoBo/ODK `_gps_*`, easting/northing), lets you pick or swap the columns and their CRS (WGS 84, Arc 1960,
UTM 36/37), previews the points on a map, flags rows with missing/invalid coordinates and points outside
Kenya, and lets you choose which other columns to keep. Kept columns become feature attributes; their
inferred types (integer, real, boolean, date, text) are saved as the dataset's attribute schema.

**Excel points:** same mapping as CSV, plus a worksheet picker and a header-row picker with a preview of the
first rows (so title/notes rows above the table are skipped). The sheet with a table and its header row are
detected automatically; Excel dates become ISO dates and TRUE/FALSE become booleans. Only `.xlsx` is read —
re-save legacy `.xls` files as `.xlsx`. Workbooks over 150 MB should be exported to CSV.
Metadata is harvested in the browser where possible: extent (reprojected to WGS 84), EPSG code,
feature counts / geometry type, raster size / bands / data type / resolution / NoData.

**Distribution:** the upload format only matters at ingest. Once a record is approved it is served
through OGC APIs and users choose the output format:

| Structure | Services | Example output formats |
|---|---|---|
| Raster | WMS 1.3.0, WCS 2.0.1 | PNG/JPEG (WMS), Cloud Optimized GeoTIFF, NetCDF (WCS) |
| Vector | WFS 2.0.0, OGC API – Features | GeoJSON, GML, SHAPE-ZIP, GeoPackage, CSV, KML |

**Raster processing (OGC API – Processes):** published rasters also offer server-side analysis,
planned on pygeoapi with Python plug-ins (rasterio / rasterstats). Each process is listed on the dataset's
*Access & APIs* tab with its inputs, outputs and a ready-to-run request:

| Process id | What it does | Agricultural use |
|---|---|---|
| `raster-zonal-statistics` | Statistics of raster values per polygon (county, ward, farm, custom GeoJSON) | Mean NDVI per parcel, rainfall per county |
| `raster-clip` | Clip to a polygon or bbox, optional reprojection → COG | Imagery for one county or irrigation scheme |
| `raster-band-index` | NDVI / NDWI / SAVI / EVI or custom band maths (needs ≥ 2 bands) | Crop vigour, water stress |
| `raster-reclassify` | Value ranges → classes, with area (ha) per class / zone | Hectares per land-cover or stress class |

Execute with `POST {OGC_API}/processes/{id}/execution` (add `Prefer: respond-async` for jobs, then poll
`/jobs/{jobId}`). Calls need an API key with the `processes:execute` scope. Definitions live in
`src/lib/processes.ts`.

Endpoints are derived in `src/lib/services.ts` and written to the ISO 19139 record as
`CI_OnlineResource` entries (protocol `OGC:WMS`, `OGC:WCS`, `OGC:WFS`, `OGCAPI:Features`).
Point them at your servers with a `.env` file:

```
VITE_OGC_BASE_URL=https://your-host/geoserver
VITE_OGC_API_URL=https://your-host/ogcapi
```

**Theme:** light (Carbon White) / dark (Carbon Gray 100) toggle in the header; defaults to the OS
preference and is remembered per browser.

## Accounts, roles and API keys

Browsing published datasets (dashboard, catalogue, coverage map, dataset pages) is public; drafts and
submissions are visible only to their data owner, that organisation's admins and superadmins. Signing in is required to
upload and to manage your account.

| Role | Can |
|---|---|
| Data user (`viewer`) | Browse, create read-only API keys |
| Data provider (`publisher`) | + upload datasets, submit own drafts for review, `datasets:write` keys |
| Organisational admin (`orgAdmin`) | + for their own organisation only: invite and manage members, branding, announcements, approve / reject and delete datasets |
| Superadmin (`admin`) | System-wide access: every organisation, all users and roles, reset the demo database |

Demo accounts for each role (demo mode only) are in `backend/app/seed_data/users.json`.

**Organisations:** people pick or type their organisation when they register. It gives no access to that
organisation's drafts or data requests until one of its admins (or a superadmin) confirms them under *Organisation → Members*;
changing it needs a new confirmation. Admins can also invite people: the invitation is a link, shown once, that works once
for 14 days. No email is sent yet, so the admin passes the link on. Someone who leaves keeps their account; their uploads stay with
the organisation.

**Public data only:** every dataset is unclassified and has one of these licences: CC0 1.0, CC BY 4.0, CC BY-SA 4.0,
CC BY-NC 4.0, CC BY-NC-SA 4.0 or ODbL 1.0. The server refuses anything else.

**API keys** (Account → API keys): named, scoped (`catalogue:read`, `services:read`,
`datasets:write`), optional expiry, revocable, at most 4 active per person. The full key is shown once; only a SHA-256 hash and
a short prefix are stored. Clients send it as `X-API-Key`.

> Passwords are hashed with Argon2id and sessions are HTTP-only cookies. API keys work for the catalogue API;
> the gateway in front of GeoServer / pygeoapi must still check them for the OGC services.

## Messages and notifications

Platform news is automatic: nobody writes it. It goes through one pipeline:
**event → audience rule → user preferences → bell and inbox**.

| Trigger | Who is told |
|---|---|
| Dataset submitted for review | The organisation's admins and superadmins |
| Dataset published | Its owner, and everyone else as "New dataset" |
| Dataset not approved | Its owner |
| Published dataset deleted, or organisation added | Everyone |
| Someone asks to join an organisation | The organisation's admins and superadmins |
| An invitation is accepted | The organisation's admins |
| Data request created, answered or withdrawn | The data owner, the organisation's admins and superadmins |
| Data request reviewed, questioned, decided or delivered | The requester |
| Organisation announcement (news, event, notice) | Confirmed members of that organisation |

The person who made the change is not notified. Organisational admins write announcements for their own members under
*Organisation → Announcements*: draft, send now or schedule, and withdraw.
Once viewed, any message leaves the bell panel and the unread counts, and stays on the Notifications page
for 30 days. Unread messages stay until they are viewed. Users can mute each category
under *Preferences*; announcements marked important are always delivered.

Events and audience rules live in `backend/app/notify.py` and are checked on the server. In-app only: no email yet.

## Raw data requests

Published datasets have a **Request raw data** button (sign-in required). The form is pre-filled from the
user's profile and states that the request — including name, organisation and contact details — is shared
with the data owner (the dataset's custodian). Requesters give a purpose, intended use, area (whole dataset or
counties), preferred format, optional deadline, and accept the owner's use conditions.

Pipeline: **Submitted → Owner review → Decision → Data delivered**

| Who | Where | Can |
|---|---|---|
| Requester | Account → *Data requests* | Track progress and history, reply when more info is asked, withdraw |
| Data owner (uploader or same organisation as the custodian) | *Data requests* in the side menu (badge = needing action) | Start review, ask for more info, approve (with conditions), decline (note required), deliver the data (30-day download for the requester) |
| Superadmin | *Data requests* | Same as owner, for all datasets |

Only one open request per user per dataset. Delivery sends the stored upload, or a file the owner attaches; when only
some counties were requested, attaching the extract is required. Nobody can decide on their own request.

## Coverage map layer control (built for large catalogues)

- **Actual data:** vector shapes and raster pictures are read from the uploaded files (`backend/app/mapdata.py`) and cached.
  For speed, at most 25 datasets are drawn at once, each with up to 5,000 simplified features or a 1,024-pixel picture, and
  attributes are not sent. Datasets without a stored file show a dashed outline of their extent.
- **Display:** *Auto* draws individual footprints up to 150 datasets and switches to a **density grid**
  (datasets per 0.25° cell) above that; footprints or grid can also be forced.
- **Filters:** structure (raster / vector) and ISO topic category, with counts.
- **Find a dataset:** search by title, place or keyword; hide/show a result or zoom to it.
- Reference layers (Kenya boundary, county coverage), basemap (OpenStreetMap, CARTO, Esri imagery, none).
- Coverage %, county table and map all follow the current selection.

The catalogue is paginated (25/50/100 per page). Admins can load 1,000 synthetic records from the
header (flask icon) to try the UI at scale; *Reset demo database* removes them.

## Project layout

```
src/
  types/iso19115.ts      ISO 19115 model + code lists (MD_TopicCategoryCode, CI_RoleCode, ...)
  db/http.ts             Calls to the API
  db/repository.ts       DatasetRepository interface + API implementation
  lib/extract/           Format harvesters (geotiff, sql.js, fflate, proj4)
  lib/services.ts        Raster/vector → OGC service endpoints (WMS, WCS, WFS, OGC API – Features)
  lib/iso19139.ts        ISO 19139 XML encoder
  theme.tsx              Light/dark mode provider
  auth.tsx               Auth context + <RequireAuth role=…> route guard
  db/auth.ts             Accounts / sessions / API keys
  lib/coverage.ts        Kenya coverage % and county coverage
  lib/kenya.ts           Generalised Kenya outline + approximate county centroids
  pages/, components/    Carbon UI
backend/
  manage.py              Database setup, dev server, create-admin
  app/models.py          Tables
  app/security.py        Passwords, sessions, API keys, roles
  app/routes_*.py        Accounts, datasets, data requests, notifications
  app/organisations.py   Organisation names and membership rules
  app/mapdata.py         Map shapes and pictures from uploaded files
  app/storage.py         Uploaded files and their checks (in backend/storage)
  app/seed_data/         Sample datasets and demo accounts
  tests/                 API tests
```

## Known limitations (draft)

- Map services (WMS, WCS, WFS, OGC APIs) and raster processing are not running: endpoint addresses are placeholders
  and the service status is simulated until the two `VITE_OGC_*` addresses are set. Uploaded files are stored but not
  loaded into GeoServer or PostGIS feature tables.
- The 12 sample datasets have metadata only, no files, so the map shows only their extents.
- Kenya outline is generalised (~1:110m) and county coverage uses approximate centroids — replace
  with authoritative boundaries.
- GeoPackages over 600 MB are not inspected in the browser (enter the extent manually).
