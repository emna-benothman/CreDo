#!/usr/bin/env python3
"""
Serveur vocal local compatible OpenAI :
  POST /v1/audio/transcriptions  Whisper derja fine-tuné (STT)
  POST /v1/audio/speech          voix arabe locale VITS, ex. facebook/mms-tts-ara (option --tts)

L'API CreDo (api/src/stt/provider.ts) l'utilise comme n'importe quel fournisseur OpenAI :
    STT_PRIMARY_URL=http://127.0.0.1:8000/v1
    STT_PRIMARY_KEY=            (vide, sauf si --api-key est donné)
    STT_PRIMARY_MODEL=whisper-derja

Sans dépendance web supplémentaire : bibliothèque standard + transformers/peft/soundfile/av déjà requis
par l'entraînement. Écoute sur 127.0.0.1 par défaut : l'audio des utilisateurs ne quitte pas la machine.

Exemples :
    python ml/stt_server.py --model-dir ml/checkpoints/whisper-derja-turbo/best_merged
    python ml/stt_server.py --base openai/whisper-large-v3-turbo \
        --adapter ml/checkpoints/whisper-derja-turbo/checkpoint-1000      # avant la fin de l'entraînement
"""
from __future__ import annotations

import argparse
import hmac
import io
import json
import math
import os
import threading
import time
from email.parser import BytesParser
from email.policy import HTTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Callable

os.environ.setdefault("USE_HUB_KERNELS", "NO")

TARGET_SR = 16000
MAX_SECONDS = 30  # une commande vocale ; Whisper traite une fenêtre de 30 s
MAX_BODY_BYTES = 25 * 1024 * 1024

# transcribe(audio_float32_mono_16k) -> (texte, logprob moyen par jeton | None)
Transcriber = Callable[["object"], tuple[str, float | None]]


# --------------------------------------------------------------------------- requête / réponse (sans modèle)

def parse_multipart(content_type: str, body: bytes) -> dict[str, bytes]:
    """Champs d'un formulaire multipart/form-data -> {nom: octets}."""
    if not content_type.lower().startswith("multipart/form-data"):
        raise ValueError("Content-Type multipart/form-data attendu")
    msg = BytesParser(policy=HTTP).parsebytes(
        b"Content-Type: " + content_type.encode("latin-1") + b"\r\nMIME-Version: 1.0\r\n\r\n" + body
    )
    fields: dict[str, bytes] = {}
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if name:
            fields[str(name)] = part.get_payload(decode=True) or b""
    return fields


def decode_audio(data: bytes):
    """Octets audio (WAV, ou tout format lisible par PyAV) -> float32 mono 16 kHz."""
    import numpy as np

    import soundfile as sf

    try:
        audio, sr = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    except Exception:
        audio = None
    if audio is not None:
        audio = audio.mean(axis=1)
        if sr != TARGET_SR:
            from math import gcd

            from scipy.signal import resample_poly

            g = gcd(int(sr), TARGET_SR)
            audio = resample_poly(audio, TARGET_SR // g, int(sr) // g)
        if not len(audio):
            raise ValueError("audio vide")
        return audio.astype("float32")[: MAX_SECONDS * TARGET_SR]
    try:
        import av  # WebM/Opus, MP3… (optionnel : l'API CreDo envoie toujours du WAV)
    except ImportError:
        raise ValueError("format audio non pris en charge (WAV attendu)") from None

    chunks = []
    with av.open(io.BytesIO(data)) as container:
        resampler = av.AudioResampler(format="flt", layout="mono", rate=TARGET_SR)
        for frame in container.decode(audio=0):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    if not chunks:
        raise ValueError("audio vide ou illisible")
    return np.concatenate(chunks).astype("float32")[: MAX_SECONDS * TARGET_SR]


def build_response(text: str, avg_logprob: float | None, duration: float, fmt: str, language: str):
    """Corps de réponse au format OpenAI. -> (content-type, octets)."""
    if fmt == "text":
        return "text/plain; charset=utf-8", text.encode("utf-8")
    if fmt == "verbose_json":
        seg = {"id": 0, "seek": 0, "start": 0.0, "end": round(duration, 2), "text": text,
               "avg_logprob": avg_logprob if avg_logprob is not None else 0.0,
               "no_speech_prob": 0.0, "temperature": 0.0}
        body = {"task": "transcribe", "language": language, "duration": round(duration, 2), "text": text,
                "segments": [seg] if text else []}
    else:
        body = {"text": text}
    return "application/json", json.dumps(body, ensure_ascii=False).encode("utf-8")


# --------------------------------------------------------------------------- modèle

def load_transcriber(model_dir: str | None, base: str | None, adapter: str | None, device: str,
                     language: str, num_beams: int) -> Transcriber:
    import torch
    from transformers import WhisperForConditionalGeneration, WhisperProcessor

    use_cuda = device == "cuda" or (device == "auto" and torch.cuda.is_available())
    dev = "cuda" if use_cuda else "cpu"
    dtype = torch.float16 if use_cuda else torch.float32
    if model_dir:
        processor = WhisperProcessor.from_pretrained(model_dir)
        model = WhisperForConditionalGeneration.from_pretrained(model_dir, dtype=dtype)
    else:
        from peft import PeftModel

        processor = WhisperProcessor.from_pretrained(base)
        model = WhisperForConditionalGeneration.from_pretrained(base, dtype=dtype)
        if adapter:
            model = PeftModel.from_pretrained(model, adapter).merge_and_unload()
    model.to(dev).eval()
    lock = threading.Lock()  # un seul passage GPU à la fois

    def transcribe(audio) -> tuple[str, float | None]:
        feats = processor.feature_extractor(audio, sampling_rate=TARGET_SR, return_tensors="pt").input_features
        with lock, torch.inference_mode():
            out = model.generate(feats.to(dev, dtype), language=language, task="transcribe",
                                 num_beams=num_beams, max_new_tokens=220,
                                 return_dict_in_generate=True, output_scores=True)
            scores = model.compute_transition_scores(out.sequences, out.scores,
                                                     getattr(out, "beam_indices", None), normalize_logits=True)
        lp = [float(x) for x in scores[0] if math.isfinite(float(x))]
        text = processor.batch_decode(out.sequences, skip_special_tokens=True)[0].strip()
        return text, (sum(lp) / len(lp) if lp else None)

    return transcribe


# transcription inverse : texte -> (audio float32 mono, fréquence)
Synthesizer = Callable[[str], tuple["object", int]]
MAX_TTS_CHARS = 1000


def load_synthesizer(model_id: str, device: str) -> Synthesizer:
    """Voix locale VITS (ex. facebook/mms-tts-ara, safetensors). Rapide sur GPU (~0,3 s par phrase)."""
    import torch
    from transformers import AutoTokenizer, VitsModel

    dev = "cuda" if device == "cuda" or (device == "auto" and torch.cuda.is_available()) else "cpu"
    tok = AutoTokenizer.from_pretrained(model_id)
    model = VitsModel.from_pretrained(model_id, use_safetensors=True).eval().to(dev)
    sr = int(model.config.sampling_rate)
    lock = threading.Lock()

    def synthesize(text: str):
        ids = tok(text, return_tensors="pt").to(dev)
        if ids.input_ids.shape[1] == 0:
            raise ValueError("aucun caractère prononçable (le modèle lit l'écriture arabe)")
        with lock, torch.inference_mode():
            wav = model(**ids).waveform[0].float().cpu().numpy()
        return wav, sr

    return synthesize


def wav_bytes(audio, sr: int) -> bytes:
    import numpy as np
    import soundfile as sf

    buf = io.BytesIO()
    sf.write(buf, np.clip(audio, -1, 1), sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


# --------------------------------------------------------------------------- HTTP

def make_handler(transcribe: Transcriber | None, model_name: str, language: str, api_key: str | None,
                 synthesize: Synthesizer | None = None):
    class Handler(BaseHTTPRequestHandler):
        server_version = "credo-voice-local/1"

        def _send(self, status: int, ctype: str, body: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _error(self, status: int, message: str) -> None:
            self._send(status, "application/json", json.dumps({"error": {"message": message}}).encode())

        def _authorized(self) -> bool:
            if not api_key:
                return True
            got = self.headers.get("Authorization", "")
            return hmac.compare_digest(got.encode(), f"Bearer {api_key}".encode())

        def do_GET(self) -> None:
            if self.path in ("/health", "/v1/health"):
                return self._send(200, "application/json", b'{"status":"ok"}')
            if self.path == "/v1/models":
                body = {"object": "list", "data": [{"id": model_name, "object": "model", "owned_by": "credo"}]}
                return self._send(200, "application/json", json.dumps(body).encode())
            self._error(404, "introuvable")

        def do_POST(self) -> None:
            path = self.path.rstrip("/")
            if path in ("/v1/audio/speech", "/audio/speech"):
                return self._speech()
            if path not in ("/v1/audio/transcriptions", "/audio/transcriptions") or transcribe is None:
                return self._error(404, "introuvable")
            if not self._authorized():
                return self._error(401, "clé invalide")
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY_BYTES:
                return self._error(413 if length else 400, "taille de requête invalide")
            try:
                fields = parse_multipart(self.headers.get("Content-Type", ""), self.rfile.read(length))
                if not fields.get("file"):
                    return self._error(400, "champ « file » manquant")
                fmt = (fields.get("response_format") or b"json").decode() or "json"
                if fmt not in ("json", "verbose_json", "text"):
                    return self._error(400, f"response_format non pris en charge : {fmt}")
                audio = decode_audio(fields["file"])
            except ValueError as e:
                return self._error(400, str(e))
            except Exception:
                return self._error(400, "audio illisible")
            # Le champ « prompt » (vocabulaire) est ignoré : le modèle n'a pas été entraîné avec.
            t0 = time.perf_counter()
            try:
                text, avg_lp = transcribe(audio)
            except Exception as e:  # noqa: BLE001
                self.log_message("échec transcription : %s", e)
                return self._error(500, "échec de la transcription")
            self.log_message("transcrit %.1f s d'audio en %.2f s", len(audio) / TARGET_SR, time.perf_counter() - t0)
            self._send(200, *build_response(text, avg_lp, len(audio) / TARGET_SR, fmt, language))

        def _speech(self) -> None:
            """Format OpenAI /v1/audio/speech : {"input": "...", "model": ..., "voice": ...} -> audio/wav."""
            if synthesize is None:
                return self._error(404, "synthèse vocale non activée (--tts)")
            if not self._authorized():
                return self._error(401, "clé invalide")
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 64 * 1024:
                return self._error(413 if length else 400, "taille de requête invalide")
            try:
                text = str(json.loads(self.rfile.read(length)).get("input") or "").strip()
            except (ValueError, AttributeError):
                return self._error(400, "JSON invalide")
            if not text or len(text) > MAX_TTS_CHARS:
                return self._error(400, f"« input » vide ou plus long que {MAX_TTS_CHARS} caractères")
            t0 = time.perf_counter()
            try:
                audio, sr = synthesize(text)
            except ValueError as e:
                return self._error(400, str(e))
            except Exception as e:  # noqa: BLE001
                self.log_message("échec synthèse : %s", e)
                return self._error(500, "échec de la synthèse")
            self.log_message("synthèse de %.1f s d'audio en %.2f s", len(audio) / sr, time.perf_counter() - t0)
            self._send(200, "audio/wav", wav_bytes(audio, sr))

        def log_message(self, fmt: str, *args) -> None:  # jamais le texte transcrit dans les logs
            print(f"[stt] {self.address_string()} {fmt % args}", flush=True)

    return Handler


def main() -> None:
    ap = argparse.ArgumentParser(description="Serveur vocal local compatible OpenAI : STT derja (+ voix arabe optionnelle).")
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--model-dir", help="Modèle fusionné (ex. ml/checkpoints/whisper-derja-turbo/best_merged)")
    src.add_argument("--base", help="Modèle de base HF, à combiner avec --adapter")
    ap.add_argument("--adapter", help="Dossier d'adaptateur LoRA (checkpoint-N)")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--device", choices=["auto", "cuda", "cpu"], default="auto")
    ap.add_argument("--language", default="ar")
    ap.add_argument("--num-beams", type=int, default=1)
    ap.add_argument("--model-name", default="whisper-derja")
    ap.add_argument("--tts", metavar="MODELE_HF", default=None,
                    help="Active /v1/audio/speech avec une voix VITS (ex. facebook/mms-tts-ara)")
    ap.add_argument("--api-key", default=os.environ.get("STT_SERVER_KEY") or None,
                    help="Clé Bearer exigée (défaut : $STT_SERVER_KEY, sinon aucune)")
    args = ap.parse_args()

    t0 = time.perf_counter()
    transcribe = load_transcriber(args.model_dir, args.base, args.adapter, args.device, args.language, args.num_beams)
    print(f"[stt] modèle chargé en {time.perf_counter() - t0:.1f} s", flush=True)
    synthesize = None
    if args.tts:
        synthesize = load_synthesizer(args.tts, args.device)
        synthesize("باهي")  # préchauffage (la 1re inférence GPU est plus lente)
        print(f"[stt] voix locale « {args.tts} » prête", flush=True)
    server = ThreadingHTTPServer((args.host, args.port),
                                 make_handler(transcribe, args.model_name, args.language, args.api_key, synthesize))
    print(f"[stt] prêt sur http://{args.host}:{args.port}/v1  (modèle « {args.model_name} »)", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
