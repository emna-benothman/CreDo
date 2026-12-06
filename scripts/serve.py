"""Start PostgreSQL and the backend for phones on the same network.

    py -3.12 scripts/serve.py            # port 8000, reachable on the local network
    py -3.12 scripts/serve.py --local    # this computer only (use with a tunnel)
    py -3.12 scripts/serve.py --llm      # also start the local language model, if downloaded

It also starts the voice service (api/, port 3000) when api/.env holds a GEMINI_API_KEY.

It also runs the scheduler (allowances, bill reminders, retention) every minute.

Windows may ask to allow Python through the firewall: allow "private networks" only.
"""
import os
import shutil
import socket
import subprocess
import sys
from pathlib import Path

LLM_PORT = 8091  # 8081 belongs to Expo

ROOT = Path(__file__).resolve().parent.parent
HOME = Path(os.environ.get("CREDO_HOME") or Path(os.environ.get("LOCALAPPDATA", Path.home())) / "CreDo")
PYTHON = HOME / "venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def lan_address():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            probe.connect(("10.255.255.255", 1))  # no packet is sent for a UDP connect
            return probe.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def start_llm(environment):
    """Optional. Without it the assistant understands through fixed rules and says so."""
    server = HOME / "llama" / "llama-server.exe"
    model = HOME / "models" / "llm" / "Qwen3.5-4B-Q4_K_M.gguf"
    if not server.exists() or not model.exists():
        print("No local model: run  py -3.12 scripts/fetch_models.py llm")
        return None
    log = (HOME / "llama.log").open("w", encoding="utf-8")
    try:
        process = subprocess.Popen(
            [str(server), "-m", str(model), "--host", "127.0.0.1", "--port", str(LLM_PORT), "-c", "4096",
             "--jinja", "--parallel", "1"], stdout=log, stderr=subprocess.STDOUT)
    except OSError as error:
        print(f"The local model could not start ({error}). The assistant will use its rules.")
        return None
    environment["ASSISTANT_LLM_URL"] = f"http://127.0.0.1:{LLM_PORT}/v1"
    print("Local language model starting (it takes a moment). Log:", HOME / "llama.log")
    return process


def read_env(path):
    values = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                key, _, value = line.partition("=")
                values[key.strip()] = value.strip()
    return values


def start_voice(environment, host):
    """The voice service (api/): speech and text in, the assistant's answer and voice out. It reads and
    prepares through this backend and never moves money. Needs GEMINI_API_KEY (or ANTHROPIC_API_KEY) in api/.env."""
    api = ROOT / "api"
    node, npx = shutil.which("node"), shutil.which("npx")
    if not (api / "node_modules").exists() or not node or not npx:
        print("Voice service not started: run  npm ci  in api/ (Node.js 20+ is required).")
        return None
    own = read_env(api / ".env")
    secret = read_env(ROOT / "server" / ".env").get("VOICE_SERVICE_SECRET", "")
    if not (own.get("GEMINI_API_KEY") or own.get("ANTHROPIC_API_KEY") or environment.get("GEMINI_API_KEY")):
        print("Voice service not started: put GEMINI_API_KEY in api/.env (see api/.env.example). Typed messages still work.")
        return None
    if len(secret) < 32:
        print("Voice service not started: VOICE_SERVICE_SECRET is missing in server/.env (run scripts/db.py setup).")
        return None
    local = f"http://127.0.0.1:8000/api/v1/internal/voice/v1"
    settings = {
        "NODE_ENV": "development", "PORT": "3000", "HOST": host, "CREDO_BACKEND_URL": "http://127.0.0.1:8000",
        "VOICE_SERVICE_SECRET": secret,
        # Speech recognition and the free fallback voice are the backend's own (Whisper and Piper on this machine).
        "STT_PRIMARY_URL": local, "STT_PRIMARY_KEY": secret, "STT_PRIMARY_MODEL": "whisper-onnx",
        "LOCAL_TTS_URL": local, "LOCAL_TTS_KEY": secret, "LOCAL_TTS_MODEL": "piper", "TTS_PROVIDER": "gemini,azure,local",
    }
    child = {**environment, **settings, **own}
    # What points at this backend is not up to api/.env: its example file carries addresses that do not exist here.
    managed = ("CREDO_BACKEND_URL", "VOICE_SERVICE_SECRET", "HOST", "PORT", "STT_PRIMARY_URL", "STT_PRIMARY_KEY",
               "STT_PRIMARY_MODEL", "LOCAL_TTS_URL", "LOCAL_TTS_KEY", "LOCAL_TTS_MODEL")
    child.update({k: settings[k] for k in managed})
    try:
        process = subprocess.Popen([npx, "tsx", "src/index.ts"], cwd=api, env=child, shell=os.name == "nt")
    except OSError as error:
        print(f"The voice service could not start ({error}).")
        return None
    print("Voice service on port 3000 (the app connects to it directly).")
    return process


def main():
    if not PYTHON.exists():
        sys.exit("Run  py -3.12 scripts/setup.py  first.")
    subprocess.run([sys.executable, str(ROOT / "scripts" / "db.py"), "start"], check=True)
    # Adds VOICE_SERVICE_SECRET to server/.env the first time (never changes an existing value).
    sys.path.insert(0, str(ROOT / "scripts"))
    import db

    db.ensure_env()
    local = "--local" in sys.argv
    host = "127.0.0.1" if local else "0.0.0.0"
    print(f"CreDo backend on http://{'127.0.0.1' if local else lan_address()}:8000  (Ctrl+C to stop)")
    print("Shop till (QR with the price inside): http://localhost:8000/demo/till", flush=True)
    environment = dict(os.environ)
    helpers = []
    if "--llm" in sys.argv:
        helpers.append(start_llm(environment))
    helpers.append(start_voice(environment, "127.0.0.1" if local else "0.0.0.0"))
    helpers.append(subprocess.Popen([str(PYTHON), "-X", "utf8", "manage.py", "run_scheduled", "--loop"],
                                    cwd=ROOT / "server", env=environment))
    try:
        subprocess.run([str(PYTHON), "-X", "utf8", "-m", "waitress", f"--listen={host}:8000", "--threads=8",
                        "config.wsgi:application"], cwd=ROOT / "server", env=environment)
    except KeyboardInterrupt:
        pass
    finally:
        for process in helpers:
            if process:
                process.terminate()


if __name__ == "__main__":
    main()
