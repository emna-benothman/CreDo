"""Download the pretrained models CreDo runs locally. Nothing is trained here.

    py -3.12 scripts/fetch_models.py speech     # speech recognition and voices (~2.2 GB kept, ~4 GB downloaded)
    py -3.12 scripts/fetch_models.py speaker    # speaker verification: who is speaking (27 MB)
    py -3.12 scripts/fetch_models.py llm        # local language model and runtime (~2.8 GB)
    py -3.12 scripts/fetch_models.py all

Files go to %LOCALAPPDATA%/CreDo/models (CREDO_HOME to override), outside OneDrive.
Every file is pinned to a revision and checked against a SHA-256 where the host
publishes one. Delete that folder to free the space.
"""
import hashlib
import os
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

HOME = Path(os.environ.get("CREDO_HOME") or Path(os.environ.get("LOCALAPPDATA", Path.home())) / "CreDo")
MODELS = HOME / "models"
HF = "https://huggingface.co"

PIPER = ("rhasspy/piper-voices", "0e65c26a78e9a841beb05f417d0240aca74d38cb")
# folder, file stem, SHA-256 of the .onnx
VOICES = [
    ("fr/fr_FR/siwis/medium", "fr_FR-siwis-medium",
     "b1d946fd68d0347155fa59bce0a018924abbef3c1561181db45ca463d83963ef"),
    ("en/en_US/ljspeech/medium", "en_US-ljspeech-medium",
     "6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22"),
    ("ar/ar_JO/clartts/medium", "ar_JO-clartts-medium",
     "51b34b7b88800a6c76ec6e7ea9a6f968b7c8a76803ca7cf4410b0fc801bc8a09"),
]
# Speech recognition runs on ONNX Runtime. repository, revision, {file: SHA-256 or None}
WHISPER_ONNX = ("onnx-community/whisper-small", "36050c46d777d46dc4b5f43f6d90574fc38f8732", {
    "onnx/encoder_model.onnx": "b37cd6625dc36f9178ec7539a1876b9680ea26a910097e092be39dc766320c7b",
    "onnx/decoder_model_merged.onnx": "6ed5e35feaba79ad2e89b368ddc7b4ddaa3c00b4c37a664375d3428a76fecc6a"})
WHISPER_BASE = ("openai/whisper-small", "973afd24965f72e36ca33b3055d56a652f456b4d",
                "1d7734884874f1a1513ed9aa760a4f8e97aaa02fd6d93a3a85d27b2ae9ca596b")
DERJA = ("TheBiggyBang/whisper-small-tunisian-derja", "7adf288a170c41f0778f6bb17d6dd8170a4586e7",
         "da0d043d70520f82543e3377dc5dcc22f5fbfed65a76d1111f89249058184c93")
# Speaker verification: WeSpeaker ResNet34 (VoxCeleb, ONNX), as published by the sherpa-onnx project.
SPEAKER_URL = ("https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/"
               "wespeaker_en_voxceleb_resnet34_LM.onnx")
SPEAKER_SHA = "e9848563da86f263117134dfd7ad63c92355b37de492b55e325400c9d9c39012"
LLAMA_URL = "https://github.com/ggml-org/llama.cpp/releases/download/b13018/llama-b13018-bin-win-vulkan-x64.zip"
LLAMA_SHA = "5481437d981f73dc7daf3b793ce7bf0ec63bf19ec8983adda24c48d2785d5b4f"
LLM = ("unsloth/Qwen3.5-4B-GGUF", "e87f176479d0855a907a41277aca2f8ee7a09523", "Qwen3.5-4B-Q4_K_M.gguf",
       "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4")


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(1 << 20):
            value.update(chunk)
    return value.hexdigest()


def download(url, target, expected=None):
    if target.exists():
        print("  ok ", target.name, flush=True)
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(target.name + ".part")
    for attempt in range(5):
        done = partial.stat().st_size if partial.exists() else 0
        request = urllib.request.Request(url, headers={"User-Agent": "model-fetch",
                                                       **({"Range": f"bytes={done}-"} if done else {})})
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                resumed = done and response.status == 206
                total = int(response.headers.get("Content-Length", 0)) + (done if resumed else 0)
                with partial.open("ab" if resumed else "wb") as out:
                    while chunk := response.read(1 << 20):
                        out.write(chunk)
            if total and partial.stat().st_size < total:
                raise OSError("incomplete download")
            break
        except OSError as error:
            if attempt == 4:
                raise
            print(f"  retry {target.name}: {error}", flush=True)
    if expected and digest(partial) != expected:
        partial.unlink()
        sys.exit(f"Checksum failed for {target.name}")
    partial.rename(target)
    print("  got", target.name, f"({target.stat().st_size / 1e6:.0f} MB)", flush=True)


def speech():
    repo, revision = PIPER
    for folder, stem, sha in VOICES:
        base = f"{HF}/{repo}/resolve/{revision}/{folder}"
        download(f"{base}/{stem}.onnx", MODELS / "piper" / f"{stem}.onnx", sha)
        download(f"{base}/{stem}.onnx.json", MODELS / "piper" / f"{stem}.onnx.json")
    recognition()


def recognition():
    repo, revision, files = WHISPER_ONNX
    base = MODELS / "whisper-small-onnx"
    for name, sha in files.items():
        download(f"{HF}/{repo}/resolve/{revision}/{name}", base / Path(name).name, sha)
    for name in ("tokenizer.json", "generation_config.json"):
        download(f"{HF}/{WHISPER_BASE[0]}/resolve/{WHISPER_BASE[1]}/{name}", base / name)
    derja = MODELS / "whisper-derja-onnx"
    if (derja / "decoder_model_merged.onnx").exists():
        print("  ok  Tunisian Derja model", flush=True)
        return
    work = HOME / "downloads" / "derja"
    for label, (repository, rev, sha) in (("base", WHISPER_BASE), ("derja", DERJA)):
        download(f"{HF}/{repository}/resolve/{rev}/model.safetensors", work / f"{label}.safetensors", sha)
    python = HOME / "venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    building = MODELS / "whisper-derja-onnx.part"
    subprocess.run([str(python), "-X", "utf8", str(Path(__file__).with_name("convert_derja.py")),
                    str(work / "base.safetensors"), str(work / "derja.safetensors"), str(base), str(building)],
                   check=True)
    for name in ("tokenizer.json", "generation_config.json"):
        download(f"{HF}/{DERJA[0]}/resolve/{DERJA[1]}/{name}", building / name)
    building.rename(derja)
    shutil.rmtree(work)  # only the two files downloaded above


def speaker():
    download(SPEAKER_URL, MODELS / "speaker" / "wespeaker_resnet34_LM.onnx", SPEAKER_SHA)


def llm():
    if os.name != "nt":
        sys.exit("The bundled runtime is for Windows. Install llama.cpp yourself and point ASSISTANT_LLM_URL at it.")
    archive = HOME / "downloads" / "llama-vulkan.zip"
    download(LLAMA_URL, archive, LLAMA_SHA)
    runtime = HOME / "llama"
    if not (runtime / "llama-server.exe").exists():
        with zipfile.ZipFile(archive) as bundle:
            bundle.extractall(runtime)
        print("  runtime extracted", flush=True)
    repo, revision, name, sha = LLM
    download(f"{HF}/{repo}/resolve/{revision}/{name}", MODELS / "llm" / name, sha)


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    if what not in ("speech", "speaker", "llm", "all"):
        sys.exit(__doc__)
    if what in ("speech", "all"):
        speech()
    if what in ("speaker", "all"):
        speaker()
    if what in ("llm", "all"):
        llm()
    print("Models ready in", MODELS)
