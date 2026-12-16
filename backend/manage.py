"""
Local development commands. Run with the project's virtual environment, from any folder:

    .venv\\Scripts\\python.exe backend\\manage.py dev        start database, API and web app together
    .venv\\Scripts\\python.exe backend\\manage.py setup      create the private database (dev does this too)
    .venv\\Scripts\\python.exe backend\\manage.py start-db   start / stop only the database
    .venv\\Scripts\\python.exe backend\\manage.py stop-db
    .venv\\Scripts\\python.exe backend\\manage.py create-admin   add an administrator (asks for a password)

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
    if not ENV.exists():
        create_private_db()
    start_db()
    from sqlalchemy.orm import Session

    from app.db import get_engine
    from app.seed import create_schema, seed_demo
    from app.config import get_settings

    create_schema(get_engine())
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["dev", "setup", "start-db", "stop-db", "create-admin"])
    parser.add_argument("--open", action="store_true", help="dev: open the app in the browser")
    args = parser.parse_args()
    {
        "dev": lambda: dev(args.open), "setup": setup, "start-db": start_db, "stop-db": stop_db, "create-admin": create_admin,
    }[args.command]()
