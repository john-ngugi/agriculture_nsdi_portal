"""
Local development commands. Run with the project's virtual environment, from any folder:

    .venv\\Scripts\\python.exe backend\\manage.py dev        start database, API and web app together
    .venv\\Scripts\\python.exe backend\\manage.py setup      create the private database (dev does this too)
    .venv\\Scripts\\python.exe backend\\manage.py start-db   start / stop only the database
    .venv\\Scripts\\python.exe backend\\manage.py stop-db
    .venv\\Scripts\\python.exe backend\\manage.py create-admin   add an administrator (asks for a password)
    python backend/manage.py init-storage    mark STORAGE_DIR (the NAS share) as this installation's file store
    python backend/manage.py check-storage   is the file store reachable, and is every stored file there?
    python backend/manage.py send-test-email you@example.org   check the SMTP settings

The private database is a separate PostgreSQL instance in backend/.pgdata on port 5440, run from the
PostgreSQL already installed on this computer. Other databases on the computer are not touched.
"""
import argparse
import getpass
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid
from pathlib import Path

BACKEND = Path(__file__).resolve().parent
ROOT = BACKEND.parent
PGDATA = BACKEND / ".pgdata"
ENV = BACKEND / ".env"
PG_PORT, API_PORT = 5440, 8010
WEB_PORT = int(os.environ.get("WEB_PORT", 5173))
NAME = "agric_cop"
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

sys.path.insert(0, str(BACKEND))


def pg_bin() -> Path:
    """Newest installed PostgreSQL that has PostGIS (override with the PG_BIN environment variable)."""
    if os.environ.get("PG_BIN"):
        return Path(os.environ["PG_BIN"])
    base = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "PostgreSQL"
    found = sorted(base.glob("*/share/extension/postgis.control"), key=lambda p: float(p.parents[2].name), reverse=True)
    if found:
        return found[0].parents[2] / "bin"
    on_path = shutil.which("pg_ctl")
    if on_path:
        return Path(on_path).parent
    sys.exit("PostgreSQL with PostGIS was not found. Install both, or set DATABASE_URL in backend/.env.")


def pg(tool: str, *args: str) -> int:
    # Hidden console of its own: Ctrl+C in this window must not kill the database mid-write.
    # No pipes: the server would inherit them and this call would never return.
    return subprocess.run(
        [str(pg_bin() / tool), *args], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=NO_WINDOW,
    ).returncode


def private_db() -> bool:
    return PGDATA.exists() and ENV.exists() and f"127.0.0.1:{PG_PORT}/" in ENV.read_text()


def start_db() -> None:
    if not private_db() or pg("pg_ctl", "status", "-D", str(PGDATA)) == 0:
        return
    if pg("pg_ctl", "start", "-w", "-D", str(PGDATA), "-l", str(PGDATA / "server.log")):
        sys.exit(f"The database did not start. See {PGDATA / 'server.log'}")


def stop_db() -> None:
    if private_db() and pg("pg_ctl", "status", "-D", str(PGDATA)) == 0:
        pg("pg_ctl", "stop", "-m", "fast", "-w", "-D", str(PGDATA))


def create_private_db() -> None:
    import psycopg

    if PGDATA.exists():
        sys.exit("backend/.pgdata exists but backend/.env is missing or points elsewhere. Restore .env, or move .pgdata away to start again.")
    print("Creating the private database...")
    password = secrets.token_urlsafe(24)
    with tempfile.TemporaryDirectory() as tmp:
        pwfile = Path(tmp) / "pw"
        pwfile.write_text(password)
        if pg("initdb", "-D", str(PGDATA), "-U", NAME, "-A", "scram-sha-256", f"--pwfile={pwfile}", "-E", "UTF8", "--locale=C"):
            sys.exit("initdb failed.")
    with (PGDATA / "postgresql.conf").open("a") as f:
        f.write(f"\nlisten_addresses = '127.0.0.1'\nport = {PG_PORT}\n")
    example = (BACKEND / ".env.example").read_text()
    url = f"postgresql+psycopg://{NAME}:{password}@127.0.0.1:{PG_PORT}/{NAME}"
    ENV.write_text(re.sub(r"^DATABASE_URL=.*$", f"DATABASE_URL={url}", example, flags=re.M))
    start_db()
    with psycopg.connect(host="127.0.0.1", port=PG_PORT, user=NAME, password=password, dbname="postgres", autocommit=True) as c:
        c.execute(f"CREATE DATABASE {NAME}")


def setup() -> None:
    # In Docker the database comes from DATABASE_URL; only local development gets a private one
    if not ENV.exists() and not os.environ.get("DATABASE_URL"):
        create_private_db()
    start_db()
    from sqlalchemy.orm import Session

    from app.db import get_engine
    from app.seed import create_schema, demo_leftovers, seed_demo
    from app.config import get_settings

    create_schema(get_engine())
    if get_settings().production:
        with Session(get_engine()) as db:
            if found := demo_leftovers(db):
                sys.exit(
                    "Refusing to start in production: this database was used in demo mode and holds "
                    + ", ".join(found) + ".\nThe demo passwords are public. Use a new, empty database "
                    "(deploy/UBUNTU.md, Troubleshooting)."
                )
    if get_settings().demo_mode:
        with Session(get_engine()) as db:
            if seed_demo(db):
                print("Loaded the sample datasets and demo accounts.")


def create_admin() -> None:
    setup()
    from sqlalchemy.orm import Session

    from app.db import get_engine
    from app.models import User
    from app.security import PASSWORD_RULES, hash_password, now, password_ok

    email, name, organisation = (input(f"{q}: ").strip() for q in ("Email", "Full name", "Organisation"))
    password = getpass.getpass("Password: ")
    if not password_ok(password):
        sys.exit(PASSWORD_RULES)
    if password != getpass.getpass("Repeat password: "):
        sys.exit("The passwords don't match.")
    with Session(get_engine()) as db:
        db.add(User(
            id=str(uuid.uuid4()), email=email.lower(), name=name, organisation=organisation, organisation_verified=True,
            role="admin", password_hash=hash_password(password), created_at=now(),
        ))
        db.commit()
    print(f"Administrator {email} created.")


def init_storage() -> None:
    from app import storage
    from app.config import get_settings

    settings = get_settings()
    folder, marker = settings.storage_dir, settings.storage_dir / storage.MARKER
    if not settings.storage_id:
        sys.exit('Set STORAGE_ID first, for example to the output of: python -c "import uuid; print(uuid.uuid4())"')
    if not folder.is_dir():
        sys.exit(f"{folder} does not exist. Mount the NAS share there first.")
    if os.name != "nt" and not os.path.ismount(folder):
        print(f"Warning: {folder} is not a mount point. Is the NAS share mounted there?")
    if marker.exists():
        found = marker.read_text(encoding="utf-8").strip()
        if found != settings.storage_id:
            sys.exit(f"{marker} already belongs to STORAGE_ID {found}. Use that value, or another share.")
        print(f"{folder} is already this installation's file store.")
    else:
        try:
            marker.write_text(settings.storage_id + "\n", encoding="utf-8")
        except PermissionError:
            sys.exit(
                f"This user (uid {os.getuid() if hasattr(os, 'getuid') else '?'}) can't write to {folder}. "
                "Let it write on the NAS (QNAP: the shared folder's NFS permissions and owner), "
                "or set NAS_UID / NAS_GID to the user the share allows."
            )
        print(f"Marked {folder} as this installation's file store.")
    (folder / storage.TMP).mkdir(exist_ok=True)
    storage.forget_check()
    reason = storage.check()
    if reason:
        sys.exit(f"The file store can't be used: {reason}")
    print("Write test passed.")


def check_storage() -> None:
    from sqlalchemy import select
    from sqlalchemy.orm import Session

    from app import storage
    from app.db import get_engine
    from app.models import DataRequest, DatasetFile

    reason = storage.check()
    if reason:
        sys.exit(f"File storage unavailable: {reason}")
    print(f"File storage reachable at {storage.root()}.")
    problems = 0
    with Session(get_engine()) as db:
        stored = [(f.path, f.size) for f in db.scalars(select(DatasetFile))]
        stored += [(p, None) for p in db.scalars(select(DataRequest.delivery_path).where(DataRequest.delivery_path.is_not(None)))]
    for rel, size in stored:
        path = storage.root() / rel
        if not path.is_file():
            problems += 1
            print(f"Missing: {rel}")
        elif size is not None and path.stat().st_size != size:
            problems += 1
            print(f"Size differs from the record: {rel}")
    print(f"Checked {len(stored)} stored files: {problems or 'no'} problem{'' if problems == 1 else 's'}.")
    sys.exit(1 if problems else 0)


def api_up() -> bool:
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{API_PORT}/api/config", timeout=2).close()
        return True
    except OSError:
        return False


def dev(open_browser: bool) -> None:
    setup()
    npm = shutil.which("npm.cmd") or shutil.which("npm")
    if not npm:
        sys.exit("Node.js was not found. Install it from https://nodejs.org and try again.")
    procs: list[subprocess.Popen] = []
    own_api = not api_up()
    try:
        if own_api:
            procs.append(subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(API_PORT), "--reload", "--reload-dir", "app"], cwd=BACKEND))
            while not api_up():
                if procs[0].poll() is not None:
                    sys.exit("The API did not start. See the messages above.")
                time.sleep(0.5)
        else:
            print("Using the API that is already running.")
        web = [npm, "run", "dev", "--", "--port", str(WEB_PORT), "--strictPort"]
        procs.append(subprocess.Popen(web + (["--open"] if open_browser else []), cwd=ROOT))
        while all(p.poll() is None for p in procs):
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        for p in procs:
            if p.poll() is None:
                try:
                    p.wait(5)  # Ctrl+C reached them too; let them finish
                except (subprocess.TimeoutExpired, KeyboardInterrupt):
                    if os.name == "nt":
                        subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)
                    else:
                        p.terminate()
        if own_api:  # otherwise the other API still needs the database
            stop_db()
        print("Stopped.")


def send_test_email(to: str | None) -> None:
    if not to:
        sys.exit("Give the address to send to: manage.py send-test-email you@example.org")
    from app import mail
    from app.config import get_settings

    s = get_settings()
    if not mail.configured():
        sys.exit("SMTP_HOST is not set, so the portal can't send email. Options: deploy/UBUNTU.md, step 8.")
    print(f"Sending through {s.smtp_host}:{s.smtp_port} ({s.smtp_security}) as {s.mail_from} ...")
    try:
        mail.send(to, "Agric CoP test email", f"The SMTP settings work. Links in emails point to {s.public_url}.\n")
    except Exception as e:  # noqa: BLE001 - show the server's own words
        sys.exit(f"Sending failed: {type(e).__name__}: {e}")
    print(f"Sent. Check {to}'s inbox, and the spam folder.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["dev", "setup", "start-db", "stop-db", "create-admin", "init-storage", "check-storage", "send-test-email"])
    parser.add_argument("to", nargs="?", help="send-test-email: the address to send to")
    parser.add_argument("--open", action="store_true", help="dev: open the app in the browser")
    args = parser.parse_args()
    {
        "dev": lambda: dev(args.open), "setup": setup, "start-db": start_db, "stop-db": stop_db, "create-admin": create_admin,
        "init-storage": init_storage, "check-storage": check_storage, "send-test-email": lambda: send_test_email(args.to),
    }[args.command]()
