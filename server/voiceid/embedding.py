"""Speaker embeddings: WHO is speaking (the speech recogniser decides WHAT was said).

A pretrained WeSpeaker ResNet34 (VoxCeleb, ONNX) maps a few seconds of speech to 256 numbers.
Two recordings of the same person give embeddings with a high cosine similarity. Nothing is
trained here. This module has no Django and no network: it runs inside the speech worker
process (voice/worker.py), so a native crash or a stall cannot take the wallet down.

The model has no liveness detection: a recording of the person played to the microphone, or
a good voice clone, can resemble them. See docs/VOICE_ID.md.
"""
import numpy as np

SAMPLE_RATE = 16000
FRAME, SHIFT, FFT, MELS = 400, 160, 512, 80
LOW_HZ, HIGH_HZ = 20.0, 8000.0
EMBEDDING_SIZE = 256
MAX_SECONDS = 20.0  # longer recordings are cut, not refused: the model does not need more

_EPSILON = float(np.finfo(np.float32).eps)


def _mel(hz):
    return 1127.0 * np.log(1.0 + hz / 700.0)


def _filters():
    """Kaldi's triangular mel filter bank (what WeSpeaker was trained with), 80 x 256."""
    edges = np.linspace(_mel(LOW_HZ), _mel(HIGH_HZ), MELS + 2)
    bin_mel = _mel(np.arange(FFT // 2) * SAMPLE_RATE / FFT)
    left, centre, right = edges[:-2, None], edges[1:-1, None], edges[2:, None]
    up = (bin_mel[None, :] - left) / (centre - left)
    down = (right - bin_mel[None, :]) / (right - centre)
    return np.maximum(0.0, np.minimum(up, down)).astype(np.float32)


_FILTERS = _filters()
_WINDOW = ((0.5 - 0.5 * np.cos(2 * np.pi * np.arange(FRAME) / (FRAME - 1))) ** 0.85).astype(np.float32)


def fbank(samples):
    """Log mel filter bank of float samples in [-1, 1]: (frames, 80), mean-normalised as the model expects."""
    wave = np.asarray(samples, dtype=np.float32) * 32768.0
    count = 1 + (len(wave) - FRAME) // SHIFT
    if count < 1:
        raise ValueError("too short")
    index = np.arange(FRAME)[None, :] + SHIFT * np.arange(count)[:, None]
    frames = wave[index]
    frames = frames - frames.mean(axis=1, keepdims=True)
    previous = np.concatenate([frames[:, :1], frames[:, :-1]], axis=1)
    frames = (frames - 0.97 * previous) * _WINDOW
    power = np.abs(np.fft.rfft(frames, n=FFT, axis=1)[:, : FFT // 2]) ** 2
    logmel = np.log(np.maximum(power @ _FILTERS.T, _EPSILON))
    return (logmel - logmel.mean(axis=0, keepdims=True)).astype(np.float32)


def analyse(samples):
    """What a person would hear as 'poor quality': length of speech, level, clipping, signal to noise.
    Also where the speech starts and ends, so that silence around it is not embedded."""
    x = np.asarray(samples, dtype=np.float32)
    count = 1 + (len(x) - FRAME) // SHIFT if len(x) >= FRAME else 0
    if count < 10:
        return {"seconds": len(x) / SAMPLE_RATE, "speech_seconds": 0.0, "level_db": -120.0, "clipping": 0.0,
                "snr_db": 0.0, "start": 0, "end": len(x)}
    index = np.arange(FRAME)[None, :] + SHIFT * np.arange(count)[:, None]
    energy_db = 10 * np.log10(np.mean(x[index] ** 2, axis=1) + 1e-10)
    floor = float(np.percentile(energy_db, 10))
    loud = energy_db > max(floor + 6.0, -55.0)
    speech = np.flatnonzero(loud)
    if speech.size == 0:
        return {"seconds": len(x) / SAMPLE_RATE, "speech_seconds": 0.0, "level_db": float(energy_db.max()),
                "clipping": 0.0, "snr_db": 0.0, "start": 0, "end": len(x)}
    pad = 20  # frames of margin (0.2 s)
    start = max(0, int(speech[0]) - pad) * SHIFT
    end = min(len(x), (int(speech[-1]) + pad) * SHIFT + FRAME)
    return {"seconds": len(x) / SAMPLE_RATE, "speech_seconds": float(speech.size) * SHIFT / SAMPLE_RATE,
            "level_db": float(energy_db[loud].mean()), "clipping": float(np.mean(np.abs(x) >= 0.99)),
            "snr_db": float(energy_db[loud].mean() - floor), "start": start, "end": end}


class SpeakerModel:
    def __init__(self, path, threads=2):
        import onnxruntime as ort

        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        options.log_severity_level = 3
        self.session = ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])

    def embed(self, samples):
        """A unit-length vector of 256 numbers."""
        samples = np.asarray(samples, dtype=np.float32)[: int(MAX_SECONDS * SAMPLE_RATE)]
        vector = self.session.run(None, {"feats": fbank(samples)[None]})[0][0].astype(np.float32)
        norm = float(np.linalg.norm(vector))
        if not np.isfinite(norm) or norm == 0:
            raise ValueError("no embedding")
        return vector / norm


def similarity(a, b):
    """Cosine similarity of two unit vectors."""
    return float(np.dot(a, b))
