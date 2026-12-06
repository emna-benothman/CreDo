"""Local PostgreSQL for development, with no administrator rights and no Docker.

    python scripts/db.py setup    # download (once), initialise, start, create the database
    python scripts/db.py start | stop | status

Binaries and data live in %LOCALAPPDATA%/CreDo (override with CREDO_HOME) so that
OneDrive never synchronises a running database.
"""
import base64
import os
import secrets
import subprocess
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

PG_VERSION = "17.12-2"
PG_URL = f"https://get.enterprisedb.com/postgresql/postgresql-{PG_VERSION}-windows-x64-binaries.zip"
PORT = "54329"
DB_USER = "credo"
DB_NAME = "credo"

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / "server" / ".env"
HOME = Path(os.environ.get("CREDO_HOME") or Path(os.environ.get("LOCALAPPDATA", Path.home())) / "CreDo")
BIN = HOME / "pgsql" / "bin"
DATA = HOME / "pgdata"
LOG = HOME / "postgres.log"


def exe(name):
    return str(BIN / (name + (".exe" if os.name == "nt" else "")))


def read_env():
    values = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                values[key.strip()] = value.strip()
    return values


def ensure_env():
    """Create server/.env with fresh random secrets. Never overwrites an existing value."""
    values = read_env()
    defaults = {
        "DJANGO_SECRET_KEY": secrets.token_urlsafe(48),
        "DJANGO_DEBUG": "false",
        "DJANGO_ALLOWED_HOSTS": "*",
        "DB_NAME": DB_NAME,
        "DB_USER": DB_USER,
        "DB_PASSWORD": secrets.token_urlsafe(24),
        "DB_HOST": "127.0.0.1",
        "DB_PORT": PORT,
        "FACE_TEMPLATE_KEY": base64.urlsafe_b64encode(secrets.token_bytes(32)).decode(),
        # Shared by the backend and the voice service (api/): signs voice sessions and lets the service ask the backend.
        "VOICE_SERVICE_SECRET": secrets.token_urlsafe(48),
    }
    missing = {k: v for k, v in defaults.items() if k not in values}
    if missing:
        ENV_FILE.parent.mkdir(parents=True, exist_ok=True)
        with ENV_FILE.open("a", encoding="utf-8") as handle:
            handle.writelines(f"{k}={v}\n" for k, v in missing.items())
    return read_env()


def download():
    if Path(exe("pg_ctl")).exists():
        return
    if os.name != "nt":
        sys.exit("Automatic download is Windows only. Install PostgreSQL 17 and edit server/.env.")
    archive = HOME / "downloads" / "pg.zip"
    archive.parent.mkdir(parents=True, exist_ok=True)
    if not archive.exists():
        print("Downloading PostgreSQL", PG_VERSION, "(about 370 MB)...")
        urllib.request.urlretrieve(PG_URL, archive)
    with zipfile.ZipFile(archive) as z:
        wanted = [n for n in z.namelist() if n.startswith(("pgsql/bin/", "pgsql/lib/", "pgsql/share/"))]
        z.extractall(HOME, members=wanted)


def running():
    if not DATA.exists():
        return False
    result = subprocess.run([exe("pg_ctl"), "status", "-D", str(DATA)], capture_output=True)
    return result.returncode == 0


def initialise(env):
    if (DATA / "PG_VERSION").exists():
        return
    pwfile = HOME / "pw.tmp"
    pwfile.write_text(env["DB_PASSWORD"], encoding="utf-8")
    try:
        subprocess.run(
            [exe("initdb"), "-D", str(DATA), "-U", DB_USER, "-A", "scram-sha-256",
             f"--pwfile={pwfile}", "-E", "UTF8", "--locale=C"],
            check=True, capture_output=True,
        )
    finally:
        pwfile.unlink(missing_ok=True)


def start():
    if running():
        print("PostgreSQL already running on port", PORT)
        return
    # Detached streams: otherwise the server inherits the console and the command never returns.
    subprocess.run(
        [exe("pg_ctl"), "start", "-D", str(DATA), "-l", str(LOG), "-o", f"-p {PORT} -h 127.0.0.1"],
        check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    for _ in range(60):
        ready = subprocess.run([exe("pg_isready"), "-h", "127.0.0.1", "-p", PORT], capture_output=True)
        if ready.returncode == 0:
            print("PostgreSQL started on 127.0.0.1:" + PORT)
            return
        time.sleep(0.5)
    sys.exit(f"PostgreSQL did not become ready. See {LOG}")


def create_database(env):
    child = {**os.environ, "PGPASSWORD": env["DB_PASSWORD"]}
    common = ["-h", "127.0.0.1", "-p", PORT, "-U", DB_USER]
    found = subprocess.run(
        [exe("psql"), *common, "-d", "postgres", "-tAc", f"select 1 from pg_database where datname='{DB_NAME}'"],
        env=child, capture_output=True, text=True, check=True,
    )
    if found.stdout.strip() != "1":
        subprocess.run([exe("createdb"), *common, DB_NAME], env=child, check=True)
        print("Created database", DB_NAME)


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else "status"
    if command == "setup":
        env = ensure_env()
        download()
        initialise(env)
        start()
        create_database(env)
    elif command == "start":
        start()
    elif command == "stop":
        subprocess.run([exe("pg_ctl"), "stop", "-D", str(DATA), "-m", "fast"], check=False)
    elif command == "status":
        print("running" if running() else "stopped")
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
