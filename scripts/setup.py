"""One command to prepare a development machine. Safe to run again.

    py -3.12 scripts/setup.py              # everything, including speech models
    py -3.12 scripts/setup.py --no-voice   # skip the speech models (about 4 GB of downloads)
    py -3.12 scripts/setup.py --llm        # also fetch the optional local language model (2.8 GB)

PostgreSQL and the Python environment are placed in %LOCALAPPDATA%/CreDo (CREDO_HOME to
override), outside OneDrive. Downloads: PostgreSQL (~370 MB), Python packages, face
models (~45 MB), avatar libraries and model (~50 MB), app packages (~500 MB).
"""
import os
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SERVER, APP = ROOT / "server", ROOT / "apps" / "mobile"
HOME = Path(os.environ.get("CREDO_HOME") or Path(os.environ.get("LOCALAPPDATA", Path.home())) / "CreDo")
VENV = HOME / "venv"
PYTHON = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
SAMPLES = ["portrait.jpg", "business-person.png"]  # public MediaPipe test images, for the face smoke tests


def run(*command, cwd=ROOT):
    print(">", " ".join(str(c) for c in command), flush=True)
    subprocess.run([str(c) for c in command], cwd=cwd, check=True)


def main():
    if not (3, 10) <= sys.version_info[:2] <= (3, 12):
        sys.exit("Run this with Python 3.12:  py -3.12 scripts/setup.py")
    run(sys.executable, ROOT / "scripts" / "db.py", "setup")
    if not PYTHON.exists():
        run(sys.executable, "-m", "venv", VENV)
    run(PYTHON, "-m", "pip", "install", "--disable-pip-version-check", "-q", "-r", SERVER / "requirements-dev.txt")
    for command in (["migrate", "-v", "0"], ["fetch_face_models"], ["fetch_avatar_assets"], ["seed_demo"]):
        run(PYTHON, "-X", "utf8", "manage.py", *command, cwd=SERVER)

    # Small (27 MB) and always needed: the voice enrolment of sign-up and the speaker check of the assistant.
    run(sys.executable, "-X", "utf8", ROOT / "scripts" / "fetch_models.py", "speaker")
    if "--no-voice" not in sys.argv:
        run(sys.executable, "-X", "utf8", ROOT / "scripts" / "fetch_models.py", "speech")
    if "--llm" in sys.argv:
        run(sys.executable, "-X", "utf8", ROOT / "scripts" / "fetch_models.py", "llm")

    assets = SERVER / "tests" / "_assets"
    assets.mkdir(parents=True, exist_ok=True)
    for name in SAMPLES:
        if not (assets / name).exists():
            urllib.request.urlretrieve(f"https://storage.googleapis.com/mediapipe-assets/{name}", assets / name)

    npm = shutil.which("npm")
    if npm is None:
        sys.exit("Node.js is required for the mobile app.")
    if not (APP / "node_modules").exists():
        run(npm, "ci", "--no-audit", "--no-fund", cwd=APP)
    if not (ROOT / "api" / "node_modules").exists():
        run(npm, "ci", "--no-audit", "--no-fund", cwd=ROOT / "api")
    print("\nReady.\n  Voice   : copy api/.env.example to api/.env and set GEMINI_API_KEY (free key: aistudio.google.com/apikey)"
          "\n  Backend : py -3.12 scripts/serve.py   (also starts the voice service)\n  App     : cd apps/mobile ; npx expo start")


if __name__ == "__main__":
    main()
