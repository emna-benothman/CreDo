"""Tests du serveur STT sans modèle : un faux transcripteur derrière le vrai serveur HTTP."""
import io
import json
import threading
import unittest
import urllib.error
import urllib.request
import uuid
import wave
from http.server import ThreadingHTTPServer

import numpy as np

import stt_server


def wav_bytes(seconds=1.0, sr=16000, channels=1) -> bytes:
    t = np.arange(int(seconds * sr)) / sr
    pcm = (np.sin(2 * np.pi * 440 * t) * 8000).astype("<i2")
    if channels == 2:
        pcm = np.stack([pcm, pcm], axis=1).reshape(-1)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm.tobytes())
    return buf.getvalue()


def multipart(fields: dict) -> tuple[str, bytes]:
    b = uuid.uuid4().hex
    out = b""
    for k, v in fields.items():
        if isinstance(v, bytes):
            out += f'--{b}\r\nContent-Disposition: form-data; name="{k}"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n'.encode() + v + b"\r\n"
        else:
            out += f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
    return f"multipart/form-data; boundary={b}", out + f"--{b}--\r\n".encode()


class SttServerTest(unittest.TestCase):
    def setUp(self):
        self.seen = []

        def fake(audio):
            self.seen.append(audio)
            return "ab3ath 20 dinar l Sarra", -0.2

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), stt_server.make_handler(fake, "whisper-derja", "ar", "secret"))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"

    def tearDown(self):
        self.server.shutdown(); self.server.server_close()

    def post(self, fields, key="secret"):
        ctype, body = multipart(fields)
        headers = {"Content-Type": ctype}
        if key:
            headers["Authorization"] = f"Bearer {key}"
        req = urllib.request.Request(self.url + "/v1/audio/transcriptions", data=body, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def test_verbose_json_has_segments_with_logprob(self):
        status, body = self.post({"file": wav_bytes(1.5), "model": "whisper-derja", "response_format": "verbose_json", "prompt": "CreDo"})
        self.assertEqual(status, 200)
        j = json.loads(body)
        self.assertEqual(j["text"], "ab3ath 20 dinar l Sarra")
        self.assertAlmostEqual(j["segments"][0]["avg_logprob"], -0.2)
        self.assertAlmostEqual(j["duration"], 1.5)
        self.assertEqual(self.seen[0].dtype, np.float32)
        self.assertEqual(len(self.seen[0]), 24000)

    def test_resamples_stereo_44k_to_mono_16k(self):
        status, _ = self.post({"file": wav_bytes(1.0, sr=44100, channels=2)})
        self.assertEqual(status, 200)
        self.assertAlmostEqual(len(self.seen[0]), 16000, delta=200)

    def test_json_and_text_formats(self):
        self.assertEqual(json.loads(self.post({"file": wav_bytes()})[1]), {"text": "ab3ath 20 dinar l Sarra"})
        self.assertEqual(self.post({"file": wav_bytes(), "response_format": "text"})[1].decode(), "ab3ath 20 dinar l Sarra")

    def test_rejects_bad_key_missing_file_and_garbage(self):
        self.assertEqual(self.post({"file": wav_bytes()}, key="wrong")[0], 401)
        self.assertEqual(self.post({"file": wav_bytes()}, key=None)[0], 401)
        self.assertEqual(self.post({"model": "x"})[0], 400)
        self.assertEqual(self.post({"file": b"pas de l'audio"})[0], 400)
        self.assertEqual(self.seen, [])

    def test_models_and_health(self):
        with urllib.request.urlopen(self.url + "/v1/models") as r:
            self.assertEqual(json.loads(r.read())["data"][0]["id"], "whisper-derja")
        with urllib.request.urlopen(self.url + "/health") as r:
            self.assertEqual(r.status, 200)


class SpeechTest(unittest.TestCase):
    def setUp(self):
        self.texts = []

        def fake_tts(text):
            if text == "abc":
                raise ValueError("aucun caractère prononçable")
            self.texts.append(text)
            return np.zeros(1600, dtype="float32"), 16000

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), stt_server.make_handler(None, "m", "ar", None, fake_tts))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"

    def tearDown(self):
        self.server.shutdown(); self.server.server_close()

    def post(self, body: bytes, path="/v1/audio/speech"):
        req = urllib.request.Request(self.url + path, data=body, headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, r.headers.get("Content-Type"), r.read()
        except urllib.error.HTTPError as e:
            return e.code, None, e.read()

    def test_returns_wav(self):
        status, ctype, body = self.post(json.dumps({"model": "x", "input": "باهي", "voice": "v"}).encode())
        self.assertEqual((status, ctype), (200, "audio/wav"))
        with wave.open(io.BytesIO(body)) as w:
            self.assertEqual((w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()), (16000, 1, 2, 1600))
        self.assertEqual(self.texts, ["باهي"])

    def test_rejects_bad_input(self):
        self.assertEqual(self.post(b"pas du json")[0], 400)
        self.assertEqual(self.post(json.dumps({"input": ""}).encode())[0], 400)
        self.assertEqual(self.post(json.dumps({"input": "x" * 1001}).encode())[0], 400)
        self.assertEqual(self.post(json.dumps({"input": "abc"}).encode())[0], 400)
        self.assertEqual(self.post(b"{}", path="/v1/audio/transcriptions")[0], 404)  # STT non chargé ici


if __name__ == "__main__":
    unittest.main()
