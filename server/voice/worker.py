"""The speech engines, in a process of their own: `python -m voice.worker`.

On the development PC a synthesis call sometimes stalled for minutes inside the web
server. A separate process can be timed out and restarted, and a crash in a native
library cannot take the wallet down with it. The web server talks to it over its
standard input and output: for each message a JSON header and a block of bytes, each
preceded by its length. Nothing here touches the database or the network.
"""
import io
import json
import os
import struct
import sys
import time
import wave


def read_message(stream):
    """(header, body), or None when the other side has gone."""
    parts = []
    for _ in range(2):
        size = stream.read(4)
        if len(size) < 4:
            return None
        length = struct.unpack("<I", size)[0]
        data = stream.read(length)
        if len(data) < length:
            return None
        parts.append(data)
    return json.loads(parts[0]), parts[1]


def write_message(stream, header, body=b""):
    head = json.dumps(header).encode()
    stream.write(struct.pack("<I", len(head)) + head + struct.pack("<I", len(body)) + body)
    stream.flush()


def session(path, threads, arena=False):
    """Worker threads that do not busy-wait (spinning threads stall badly on a busy laptop), and
    no memory arena: with sentences of every length it grew to 1.5 GB on the demo machine."""
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = threads
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    options.log_severity_level = 3
    options.enable_cpu_mem_arena = arena
    options.enable_mem_pattern = arena
    return ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])


class Engines:
    def __init__(self):
        self.voices, self.recogniser, self.speakers = {}, {}, {}

    def speak(self, head, _body):
        from piper_tts import PiperVoice

        path = head["model"]
        if path not in self.voices:
            voice = PiperVoice.load(path)
            voice.session = session(path, head.get("threads", 4), head.get("arena", False))
            self.voices[path] = voice
        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as out:
            self.voices[path].synthesize_wav(head["text"], out)
        return {}, buffer.getvalue()

    def decode(self, _head, body):
        from voice.whisper_onnx import decode_audio

        try:
            return {}, decode_audio(body).tobytes()
        except Exception:  # PyAV raises many types for unreadable input
            return {"unreadable": True}, b""

    def recognise(self, head, body):
        import numpy as np

        from voice.whisper_onnx import Whisper

        folder = head["folder"]
        if folder not in self.recogniser:
            self.recogniser.clear()  # one model in memory: each takes about 2 GB
            self.recogniser[folder] = Whisper(folder, head.get("threads", 4))
        samples = np.frombuffer(body, dtype=np.float32)
        text, logprob, silence = self.recogniser[folder].transcribe(samples, head["language"])
        return {"text": text, "avg_logprob": logprob, "no_speech_prob": silence}, b""

    def speaker(self, head, body):
        """Who is speaking: quality figures of the recording and its 256-number voice embedding.
        The embedding is only computed when there is enough speech to embed."""
        from voice.whisper_onnx import decode_audio
        from voiceid import embedding

        try:
            samples = decode_audio(body)
        except Exception:  # PyAV raises many types for unreadable input
            return {"unreadable": True}, b""
        quality = embedding.analyse(samples)
        if quality["speech_seconds"] < head.get("min_speech", 0.5) or quality["seconds"] > head.get("max_seconds", 30.0):
            return {"quality": quality, "embedded": False}, b""
        model = head["model"]
        if model not in self.speakers:
            self.speakers.clear()
            self.speakers[model] = embedding.SpeakerModel(model, head.get("threads", 2))
        vector = self.speakers[model].embed(samples[quality["start"]:quality["end"]])
        return {"quality": quality, "embedded": True}, vector.tobytes()

    # Used by the tests to prove that a stalled or crashed engine is survived.
    def test_stall(self, head, _body):
        time.sleep(head["seconds"])
        return {}, b""

    def test_crash(self, _head, _body):
        os._exit(13)

    def test_ping(self, _head, _body):
        return {"pid": os.getpid()}, b""


def main():
    # Keep the real standard output for the protocol; anything a library prints goes to stderr.
    replies = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    requests, engines = sys.stdin.buffer, Engines()
    while (message := read_message(requests)) is not None:
        head, body = message
        try:
            handler = getattr(engines, head["op"])
            answer, data = handler(head, body)
            write_message(replies, {"ok": True, **answer}, data)
        except Exception as error:  # report it and stay alive
            print(f"speech worker: {type(error).__name__}: {error}", file=sys.stderr, flush=True)
            write_message(replies, {"ok": False, "error": type(error).__name__})


if __name__ == "__main__":
    main()
