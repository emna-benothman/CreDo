"""Whisper inference on ONNX Runtime, for clips of at most 30 seconds.

ONNX Runtime was chosen because it loads on locked-down Windows laptops where other
speech runtimes are refused by application control. Greedy decoding, one window, no
timestamps. Runs pretrained weights only.
"""
import io
import json
import zlib
from pathlib import Path

import numpy as np

SAMPLE_RATE = 16000
N_FFT, HOP, N_MELS, CHUNK = 400, 160, 80, 30 * SAMPLE_RATE
MAX_TOKENS = 200
SILENCE_RMS = 0.0002  # real but very quiet recordings sit just above this
TARGET_PEAK = 0.5
REPETITIVE = 2.4  # compression ratio above which the text is a loop, not speech


def level(samples):
    """Raise a quiet recording: Whisper's features depend on loudness."""
    peak = float(np.abs(samples).max())
    return samples if peak >= TARGET_PEAK or peak == 0 else samples * min(TARGET_PEAK / peak, 100.0)


def decode_audio(data):
    """Any common container (wav, m4a, webm, ogg) to mono 16 kHz float samples."""
    import av

    resampler = av.AudioResampler(format="s16", layout="mono", rate=SAMPLE_RATE)
    pieces, total = [], 0
    with av.open(io.BytesIO(data), mode="r") as container:
        stream = container.streams.audio[0]
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                pieces.append(out.to_ndarray().reshape(-1))
                total += pieces[-1].size
            if total > 2 * CHUNK:  # far beyond what is accepted: stop reading
                break
        for out in resampler.resample(None):
            pieces.append(out.to_ndarray().reshape(-1))
    if not pieces:
        raise ValueError("no audio")
    return np.concatenate(pieces).astype(np.float32) / 32768.0


def _hz_to_mel(hz):
    return np.where(hz >= 1000, 15 + np.log(np.maximum(hz, 1e-10) / 1000) / (np.log(6.4) / 27), hz * 3 / 200)


def _mel_to_hz(mel):
    return np.where(mel >= 15, 1000 * np.exp((np.log(6.4) / 27) * (mel - 15)), mel * 200 / 3)


def mel_filters():
    """The Slaney-style filter bank Whisper was trained with."""
    points = _mel_to_hz(np.linspace(0, _hz_to_mel(np.array(SAMPLE_RATE / 2)), N_MELS + 2))
    freqs = np.linspace(0, SAMPLE_RATE / 2, N_FFT // 2 + 1)
    ramps = points[:, None] - freqs[None, :]
    width = np.diff(points)
    weights = np.maximum(0, np.minimum(-ramps[:-2] / width[:-1, None], ramps[2:] / width[1:, None]))
    return (weights * (2 / (points[2:] - points[:-2]))[:, None]).astype(np.float32)


FILTERS = mel_filters()


def log_mel(samples):
    audio = np.zeros(CHUNK, dtype=np.float32)
    audio[:min(len(samples), CHUNK)] = samples[:CHUNK]
    padded = np.pad(audio, N_FFT // 2, mode="reflect")
    frames = np.lib.stride_tricks.sliding_window_view(padded, N_FFT)[::HOP][:-1]
    window = np.hanning(N_FFT + 1)[:-1].astype(np.float32)
    power = np.abs(np.fft.rfft(frames * window, axis=1)) ** 2
    spectrum = np.log10(np.maximum(FILTERS @ power.T.astype(np.float32), 1e-10))
    spectrum = np.maximum(spectrum, spectrum.max() - 8.0)
    return ((spectrum + 4.0) / 4.0).astype(np.float32)[None]


def _log_softmax(logits):
    shifted = logits - logits.max()
    return shifted - np.log(np.exp(shifted).sum())


class Whisper:
    def __init__(self, folder, threads=4):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        folder = Path(folder)
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        options.log_severity_level = 3
        options.enable_cpu_mem_arena = False  # give memory back after each recording
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        load = lambda name: ort.InferenceSession(str(folder / name), options,  # noqa: E731
                                                 providers=["CPUExecutionProvider"])
        self.encoder, self.decoder = load("encoder_model.onnx"), load("decoder_model_merged.onnx")
        self.tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
        config = json.loads((folder / "generation_config.json").read_text(encoding="utf-8"))
        token = self.tokenizer.token_to_id
        self.sot, self.transcribe_token = token("<|startoftranscript|>"), token("<|transcribe|>")
        self.no_timestamps, self.eot = token("<|notimestamps|>"), token("<|endoftext|>")
        self.no_speech = token("<|nospeech|>") or token("<|nocaptions|>") or config.get("no_timestamps_token_id", 50363) - 1
        self.suppress = list(config.get("suppress_tokens") or [])
        self.begin_suppress = list(config.get("begin_suppress_tokens") or [])
        self.inputs = {i.name: i for i in self.decoder.get_inputs()}
        self.outputs = [o.name for o in self.decoder.get_outputs()]

    def _empty_past(self):
        past = {}
        for name, spec in self.inputs.items():
            if name.startswith("past_key_values"):
                _, heads, _, size = spec.shape
                heads = heads if isinstance(heads, int) else 12
                size = size if isinstance(size, int) else 64
                past[name] = np.zeros((1, heads, 0, size), dtype=np.float32)
        return past

    def _step(self, tokens, hidden, past, cached):
        feed = {"input_ids": np.array([tokens], dtype=np.int64), "encoder_hidden_states": hidden, **past,
                "use_cache_branch": np.array([cached])}
        if "cache_position" in self.inputs:
            offset = next(v.shape[2] for k, v in past.items() if ".decoder." in k)
            feed["cache_position"] = np.arange(offset, offset + len(tokens), dtype=np.int64)
        values = self.decoder.run(None, {k: v for k, v in feed.items() if k in self.inputs})
        result = dict(zip(self.outputs, values))
        for name, value in result.items():
            if name.startswith("present"):
                target = "past_key_values" + name[len("present"):]
                # The cached branch does not recompute the encoder keys: keep the first ones.
                if not (cached and ".encoder." in name):
                    past[target] = value
        return result["logits"][0]

    def transcribe(self, samples, language):
        """Returns (text, average log probability, probability of no speech)."""
        if len(samples) < SAMPLE_RATE // 5 or float(np.sqrt(np.mean(np.square(samples)))) < SILENCE_RMS:
            return "", -10.0, 1.0
        hidden = self.encoder.run(None, {self.encoder.get_inputs()[0].name: log_mel(level(samples))})[0]
        prompt = [self.sot, self.tokenizer.token_to_id(f"<|{language}|>"), self.transcribe_token, self.no_timestamps]
        past = self._empty_past()
        logits = self._step(prompt, hidden, past, False)
        no_speech = float(np.exp(_log_softmax(logits[0])[self.no_speech]))
        scores, produced, row = [], [], logits[-1]
        for index in range(MAX_TOKENS):
            row = row.astype(np.float64)
            row[self.suppress] = -np.inf
            row[self.no_timestamps:] = -np.inf  # no timestamp tokens
            if index == 0:
                row[self.begin_suppress] = -np.inf
            row[[self.sot, self.no_speech]] = -np.inf
            probabilities = _log_softmax(row)
            best = int(np.argmax(probabilities))
            scores.append(float(probabilities[best]))
            if best == self.eot:
                break
            produced.append(best)
            row = self._step([best], hidden, past, True)[-1]
        text = self.tokenizer.decode(produced, skip_special_tokens=True).strip()
        average = float(np.mean(scores)) if scores else -10.0
        raw = text.encode()
        if len(raw) > 40 and len(raw) / len(zlib.compress(raw)) > REPETITIVE:
            average = -10.0
        return text, average, no_speech
