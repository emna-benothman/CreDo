"""Start PostgreSQL and the backend for phones on the same network.

    py -3.12 scripts/serve.py            # port 8000, reachable on the local network
    py -3.12 scripts/serve.py --local    # this computer only (use with a tunnel)
    py -3.12 scripts/serve.py --llm      # also start the local language model, if downloaded

It also runs the scheduler (allowances, bill reminders, retention) every minute.

Windows may ask to allow Python through the firewall: allow "private networks" only.
"""
import os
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


def main():
    if not PYTHON.exists():
        sys.exit("Run  py -3.12 scripts/setup.py  first.")
    subprocess.run([sys.executable, str(ROOT / "scripts" / "db.py"), "start"], check=True)
    local = "--local" in sys.argv
    host = "127.0.0.1" if local else "0.0.0.0"
    print(f"CreDo backend on http://{'127.0.0.1' if local else lan_address()}:8000  (Ctrl+C to stop)")
    print("Shop QR codes: http://localhost:8000/demo/merchants", flush=True)
    environment = dict(os.environ)
    helpers = []
    if "--llm" in sys.argv:
        helpers.append(start_llm(environment))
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
