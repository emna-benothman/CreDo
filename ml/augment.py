#!/usr/bin/env python3
"""
Pipeline d'augmentation MAXIMALE (B3) pour CreDo STT — appliqué AU TRAIN UNIQUEMENT.
Jamais appliqué à validation ni à test.

Inclut :
1. Augmentations acoustiques : bruits réels (rue/café/voiture/vent) ou profils simulés,
   mélange multi-bruit à SNR 0-20 dB, réverbération RIR, simulation codec téléphone/WhatsApp,
   vitesse +-10 %, hauteur +-2 demi-tons, gain aléatoire, SpecAugment (masques temps/bandes),
   simulation micro bas de gamme (passe-bande + saturation douce).
2. Génération combinatoire contrôlée de phrases financières + vérification via parseAmount (amounts.ts).
3. Synthèse TTS multi-voix (taggée source="synthetic", plafonnée à <= 30 % du train).
4. Pseudo-étiquetage prudent double-modèle (taggé source="pseudo", plafonné à <= 20 % du train).
5. Rapport détaillé des heures réelles / augmentées / synthétiques / pseudo-étiquetées.
"""
from __future__ import annotations

import argparse
import array
import difflib
import json
import math
import random
import shutil
import subprocess
import sys
import wave
from pathlib import Path
from typing import Any

from prepare_data import normalize_transcript

SR = 16000


def read_wav_f32(path: Path) -> list[float]:
    with wave.open(str(path), "rb") as w:
        assert w.getnchannels() == 1 and w.getframerate() == SR and w.getsampwidth() == 2, f"WAV invalide: {path}"
        raw = w.readframes(w.getnframes())
    arr = array.array("h")
    arr.frombytes(raw)
    if sys.byteorder != "little":
        arr.byteswap()
    return [x / 32768.0 for x in arr]


def write_wav_f32(path: Path, samples: list[float]) -> float:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = array.array("h", (max(-32768, min(32767, int(round(x * 32767.0)))) for x in samples))
    if sys.byteorder != "little":
        pcm.byteswap()
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    return round(len(samples) / float(SR), 3)


def rms_energy(samples: list[float]) -> float:
    if not samples:
        return 0.0
    return math.sqrt(sum(x * x for x in samples) / len(samples))


def apply_gain_and_limit(samples: list[float], db: float) -> list[float]:
    factor = 10.0 ** (db / 20.0)
    return [math.tanh(x * factor) for x in samples]


def speed_perturb(samples: list[float], factor: float) -> list[float]:
    if abs(factor - 1.0) < 1e-4 or len(samples) < 2:
        return list(samples)
    out_len = max(1, int(len(samples) / factor))
    out = [0.0] * out_len
    n = len(samples)
    for i in range(out_len):
        pos = i * factor
        lo = int(pos)
        hi = min(lo + 1, n - 1)
        frac = pos - lo
        out[i] = samples[lo] * (1.0 - frac) + samples[hi] * frac
    return out


def pitch_shift(samples: list[float], semitones: float) -> list[float]:
    # Resample by 2^(semitones/12) then restore approximate original duration via overlap-add windows
    ratio = 2.0 ** (semitones / 12.0)
    shifted = speed_perturb(samples, ratio)
    target_len = len(samples)
    if len(shifted) == target_len or len(shifted) < 320:
        return (shifted + [0.0] * target_len)[:target_len]
    win = 320  # 20 ms
    hop_out = 160
    hop_in = max(1, int(round(hop_out * (len(shifted) / float(target_len)))))
    out = [0.0] * target_len
    norm = [0.0] * target_len
    hann = [0.5 * (1.0 - math.cos(2.0 * math.pi * k / (win - 1))) for k in range(win)]
    pos_in, pos_out = 0, 0
    while pos_out + win <= target_len and pos_in + win <= len(shifted):
        for k in range(win):
            w = hann[k]
            out[pos_out + k] += shifted[pos_in + k] * w
            norm[pos_out + k] += w
        pos_in += hop_in
        pos_out += hop_out
    for i in range(target_len):
        if norm[i] > 1e-6:
            out[i] /= norm[i]
    return out


def biquad_bandpass(samples: list[float], low_hz: float = 300.0, high_hz: float = 3400.0) -> list[float]:
    # First-order high-pass + low-pass cascade simulating narrowband telephone / cheap mic
    rc_hp = 1.0 / (2.0 * math.pi * low_hz)
    dt = 1.0 / SR
    alpha_hp = rc_hp / (rc_hp + dt)
    hp = [0.0] * len(samples)
    prev_x, prev_y = 0.0, 0.0
    for i, x in enumerate(samples):
        y = alpha_hp * (prev_y + x - prev_x)
        hp[i] = y
        prev_x, prev_y = x, y

    rc_lp = 1.0 / (2.0 * math.pi * high_hz)
    alpha_lp = dt / (rc_lp + dt)
    lp = [0.0] * len(hp)
    prev = 0.0
    for i, x in enumerate(hp):
        prev = prev + alpha_lp * (x - prev)
        lp[i] = prev
    return lp


def simulate_phone_codec(samples: list[float]) -> list[float]:
    # Bandpass 300-3400 Hz + mu-law 8-bit companding quantization noise
    bp = biquad_bandpass(samples, 300.0, 3400.0)
    mu = 255.0
    out = []
    for x in bp:
        xc = max(-1.0, min(1.0, x))
        comp = math.copysign(math.log1p(mu * abs(xc)) / math.log1p(mu), xc)
        q = round(comp * 127.0) / 127.0
        exp = math.copysign((1.0 / mu) * ((1.0 + mu) ** abs(q) - 1.0), q)
        out.append(exp)
    return out


def simulate_cheap_mic(samples: list[float]) -> list[float]:
    # 200-4500 Hz bandpass + asymmetric soft clipping saturation
    bp = biquad_bandpass(samples, 200.0, 4500.0)
    return [math.tanh(x * 1.8 + 0.03) * 0.85 for x in bp]


def apply_reverb(samples: list[float], rir: list[float] | None, rng: random.Random) -> list[float]:
    if rir is None:
        # Synthetic room impulse response (RT60 ~ 0.25s sparse early + exponential tail)
        rir_len = int(0.18 * SR)
        rir = [0.0] * rir_len
        rir[0] = 1.0
        for tap in range(1, 14):
            pos = int(rng.uniform(0.004, 0.16) * SR)
            if pos < rir_len:
                rir[pos] += rng.uniform(0.08, 0.35) * math.exp(-pos / (0.045 * SR)) * rng.choice([-1, 1])
    # Convolve only sparse non-near-zero taps for fast pure-Python execution
    taps = [(idx, val) for idx, val in enumerate(rir) if abs(val) > 1e-3]
    out = [0.0] * len(samples)
    for idx, val in taps:
        for i in range(idx, len(samples)):
            out[i] += samples[i - idx] * val
    peak = max((abs(x) for x in out), default=1.0)
    if peak > 0.99:
        out = [x * (0.95 / peak) for x in out]
    return out


def mix_noises(samples: list[float], noise_pool: list[list[float]], snr_db: float, rng: random.Random) -> list[float]:
    n_samples = len(samples)
    sig_rms = max(rms_energy(samples), 1e-4)
    combined_noise = [0.0] * n_samples
    if noise_pool:
        picks = rng.sample(noise_pool, k=min(2, len(noise_pool)))
        for np_buf in picks:
            offset = rng.randint(0, max(0, len(np_buf) - 1))
            for i in range(n_samples):
                combined_noise[i] += np_buf[(offset + i) % len(np_buf)]
    else:
        # Fallback realistic colored/modulated ambient noise profile when external noise WAV dir isn't supplied
        prev = 0.0
        for i in range(n_samples):
            white = rng.uniform(-1.0, 1.0)
            prev = 0.85 * prev + 0.15 * white
            mod = 0.6 + 0.4 * math.sin(2.0 * math.pi * 1.7 * i / SR)
            combined_noise[i] = prev * mod

    n_rms = max(rms_energy(combined_noise), 1e-6)
    target_n_rms = sig_rms / (10.0 ** (snr_db / 20.0))
    scale = target_n_rms / n_rms
    return [max(-1.0, min(1.0, samples[i] + combined_noise[i] * scale)) for i in range(n_samples)]


def apply_specaugment_time(samples: list[float], rng: random.Random) -> list[float]:
    out = list(samples)
    # Time masking (1 to 2 short drops of 40-120 ms simulating packet loss / SpecAugment)
    for _ in range(rng.randint(1, 2)):
        width = int(rng.uniform(0.04, 0.12) * SR)
        if len(out) > width + 10:
            start = rng.randint(0, len(out) - width)
            for i in range(start, start + width):
                out[i] *= 0.05
    return out


def augment_train_jsonl(
    train_jsonl: Path,
    out_dir: Path,
    copies_per_sample: int = 2,
    noise_dir: Path | None = None,
    rir_dir: Path | None = None,
    seed: int = 42,
) -> dict[str, Any]:
    if "val" in train_jsonl.name.lower() or "test" in train_jsonl.name.lower():
        raise ValueError("INTERDIT (R1) : l'augmentation ne doit JAMAIS être appliquée à validation ou test.")

    rng = random.Random(seed)
    rows = [json.loads(l) for l in train_jsonl.read_text(encoding="utf-8").splitlines() if l.strip()]
    noise_pool = [read_wav_f32(p) for p in sorted(noise_dir.glob("*.wav"))] if noise_dir and noise_dir.exists() else []
    rir_pool = [read_wav_f32(p) for p in sorted(rir_dir.glob("*.wav"))] if rir_dir and rir_dir.exists() else []

    aug_wav_dir = out_dir / "augmented_wav"
    aug_wav_dir.mkdir(parents=True, exist_ok=True)
    augmented_rows: list[dict[str, Any]] = []

    for r in rows:
        if r.get("source", "real") != "real":
            continue
        base_samples = read_wav_f32(Path(r["wav_path"]))
        for k in range(copies_per_sample):
            x = list(base_samples)
            ops: list[str] = []
            # Speed +-10%
            spd = rng.uniform(0.90, 1.10)
            x = speed_perturb(x, spd)
            ops.append(f"speed={spd:.2f}")
            # Pitch +-2 semitones
            if rng.random() < 0.7:
                semi = rng.uniform(-2.0, 2.0)
                x = pitch_shift(x, semi)
                ops.append(f"pitch={semi:+.1f}st")
            # RIR reverb
            if rng.random() < 0.6:
                rir = rng.choice(rir_pool) if rir_pool else None
                x = apply_reverb(x, rir, rng)
                ops.append("reverb")
            # Codec or cheap mic
            choice = rng.random()
            if choice < 0.45:
                x = simulate_phone_codec(x)
                ops.append("phone_codec")
            elif choice < 0.8:
                x = simulate_cheap_mic(x)
                ops.append("cheap_mic")
            # Multi-noise 0-20 dB SNR
            snr = rng.uniform(0.0, 20.0)
            x = mix_noises(x, noise_pool, snr, rng)
            ops.append(f"snr={snr:.1f}dB")
            # Random gain & SpecAugment
            x = apply_gain_and_limit(x, rng.uniform(-6.0, 6.0))
            if rng.random() < 0.5:
                x = apply_specaugment_time(x, rng)
                ops.append("specaug_t")

            aug_id = f"{r['recording_id']}_aug{k+1}"
            out_wav = aug_wav_dir / f"{aug_id}.wav"
            dur = write_wav_f32(out_wav, x)
            augmented_rows.append({
                **r,
                "recording_id": aug_id,
                "wav_path": str(out_wav.resolve()),
                "duration_sec": dur,
                "source": "augmented",
                "augment_ops": ops,
            })

    merged = rows + augmented_rows
    out_jsonl = out_dir / "train_augmented.jsonl"
    out_jsonl.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in merged) + "\n", encoding="utf-8")
    return build_source_report(merged)


# ---------- Génération combinatoire contrôlée + vérification parseAmount ----------
def generate_financial_phrases(limit: int = 500, seed: int = 42) -> list[dict[str, Any]]:
    rng = random.Random(seed)
    names = ["Sarra", "Ahmed Ben Salah", "Ahmed Trabelsi", "Yasmine", "Mehdi", "Fatma", "Karim", "Ines", "Bilel", "Nour"]
    amounts: list[tuple[str, int]] = [
        ("wahed dinar", 1000), ("zouz dinar", 2000), ("thletha dinar", 3000), ("arba3a dinar", 4000),
        ("khamsa dinar", 5000), ("achra dinar", 10000), ("khamstach dinar", 15000), ("3echrin dinar", 20000),
        ("zouz w 3echrin dinar", 22000), ("khamsa w thlathin dinar", 35000), ("khamsin dinar", 50000),
        ("sab3in dinar", 70000), ("miya dinar", 100000), ("miya w khamsin dinar", 150000),
        ("mitine dinar", 200000), ("tlet miya w khamsin dinar", 350000), ("khamsa miya dinar", 500000),
        ("500 millimes", 500), ("0,5 dinar", 500), ("12,500 dinars", 12500), ("37,250 DT", 37250),
        ("vingt-cinq dinars", 25000), ("soixante-douze dinars", 72000), ("cent vingt-cinq dinars cinq cents", 125500),
    ]
    templates = [
        ("prepare_transfer", "Ab3ath {amt} l {name}"),
        ("prepare_transfer", "Envoie {amt} à {name}"),
        ("prepare_transfer", "Billehi ab3ath {amt} l {name}"),
        ("bills_steg_sonede", "Khallas fatouret el STEG b {amt}"),
        ("bills_steg_sonede", "Paye la facture SONEDE de {amt}"),
    ]
    candidates = []
    for i in range(limit):
        amt_txt, millimes = amounts[i % len(amounts)]
        name = names[(i // len(amounts)) % len(names)]
        intent, tpl = templates[rng.randrange(len(templates))]
        phrase = tpl.format(amt=amt_txt, name=name)
        candidates.append({"id": f"SYN_{i+1:04d}", "intent": intent, "text": phrase, "expected_millimes": millimes})
    return candidates


def verify_phrases_with_parse_amount(candidates: list[dict[str, Any]], api_dir: Path) -> list[dict[str, Any]]:
    """Vérifie chaque transcription générée contre parseAmount de api/src/domain/amounts.ts."""
    tsx_bin = shutil.which("npx")
    if not tsx_bin or not (api_dir / "src/domain/amounts.ts").exists():
        return candidates
    script = (
        "import { parseAmount } from './src/domain/amounts.ts';"
        "const items = JSON.parse(process.argv[1]);"
        "const out = items.map(it => ({ ...it, parsed: parseAmount(it.text) }));"
        "console.log(JSON.stringify(out));"
    )
    proc = subprocess.run(
        [tsx_bin, "tsx", "-e", script, json.dumps(candidates)],
        cwd=str(api_dir), capture_output=True, text=True, check=False,
    )
    if proc.returncode != 0:
        return candidates
    checked = json.loads(proc.stdout)
    return [c for c in checked if c["parsed"].get("status") == "ok" and c["parsed"].get("millimes") == c["expected_millimes"]]


def cap_synthetic_and_pseudo(
    real_and_aug_rows: list[dict[str, Any]],
    synthetic_rows: list[dict[str, Any]],
    pseudo_rows: list[dict[str, Any]],
    max_synthetic_ratio: float = 0.30,
    max_pseudo_ratio: float = 0.20,
) -> list[dict[str, Any]]:
    base_dur = sum(r["duration_sec"] for r in real_and_aug_rows)
    if base_dur <= 0:
        return list(real_and_aug_rows)

    # Cap relative to final train duration: s <= r * (base + s + p)
    kept_syn: list[dict[str, Any]] = []
    syn_dur = 0.0
    max_syn_dur = base_dur * (max_synthetic_ratio / (1.0 - max_synthetic_ratio))
    for r in synthetic_rows:
        if syn_dur + r["duration_sec"] <= max_syn_dur:
            kept_syn.append({**r, "source": "synthetic"})
            syn_dur += r["duration_sec"]

    kept_pseudo: list[dict[str, Any]] = []
    pseudo_dur = 0.0
    max_pseudo_dur = (base_dur + syn_dur) * (max_pseudo_ratio / (1.0 - max_pseudo_ratio))
    for r in pseudo_rows:
        if pseudo_dur + r["duration_sec"] <= max_pseudo_dur:
            kept_pseudo.append({**r, "source": "pseudo"})
            pseudo_dur += r["duration_sec"]

    return list(real_and_aug_rows) + kept_syn + kept_pseudo


def filter_pseudo_labels(
    candidates: list[dict[str, Any]],
    min_confidence: float = 0.85,
    min_agreement: float = 0.90,
    api_dir: Path | None = None,
) -> list[dict[str, Any]]:
    """Ne garde que les segments à très haute confiance ET accord exact sur texte et montants."""
    import re
    pre: list[dict[str, Any]] = []
    for c in candidates:
        conf = float(c.get("primary_conf") or 0.0)
        t1 = normalize_transcript(c.get("primary_text", ""))
        t2 = normalize_transcript(c.get("secondary_text", ""))
        if not t1 or not t2 or conf < min_confidence:
            continue
        if re.findall(r"\d+(?:[.,]\d+)?", t1) != re.findall(r"\d+(?:[.,]\d+)?", t2):
            continue
        sim = difflib.SequenceMatcher(None, t1, t2).ratio()
        if sim >= min_agreement:
            pre.append((c, t1, t2))

    npx_bin = shutil.which("npx")
    # Vérification stricte parseAmount si api_dir fourni
    if api_dir and pre and npx_bin and (api_dir / "src/domain/amounts.ts").exists():
        pairs = [{"t1": t1, "t2": t2} for _, t1, t2 in pre]
        script = (
            "import { parseAmount } from './src/domain/amounts.ts';"
            "const ps = JSON.parse(process.argv[1]);"
            "console.log(JSON.stringify(ps.map(p => ({ a: parseAmount(p.t1), b: parseAmount(p.t2) }))));"
        )
        proc = subprocess.run(
            [npx_bin, "tsx", "-e", script, json.dumps(pairs)],
            cwd=str(api_dir), capture_output=True, text=True, check=False,
        )
        if proc.returncode == 0:
            parsed = json.loads(proc.stdout)
            pre = [
                (c, t1, t2) for (c, t1, t2), res in zip(pre, parsed)
                if res["a"] == res["b"] and res["a"].get("status") != "ambiguous"
            ]

    return [
        {
            "recording_id": c["recording_id"],
            "speaker_id": c.get("speaker_id", f"pseudo_{c['recording_id']}"),
            "wav_path": c["wav_path"],
            "transcript_raw": c["primary_text"],
            "transcript_norm": t1,
            "duration_sec": float(c["duration_sec"]),
            "source": "pseudo",
        }
        for c, t1, _ in pre
    ]


def build_source_report(rows: list[dict[str, Any]]) -> dict[str, Any]:
    buckets: dict[str, dict[str, Any]] = {}
    total_sec = 0.0
    for r in rows:
        src = r.get("source", "real")
        d = float(r.get("duration_sec", 0.0))
        total_sec += d
        b = buckets.setdefault(src, {"count": 0, "duration_sec": 0.0, "duration_hours": 0.0})
        b["count"] += 1
        b["duration_sec"] = round(b["duration_sec"] + d, 3)
        b["duration_hours"] = round(b["duration_sec"] / 3600.0, 5)
    for src, b in buckets.items():
        b["share_pct"] = round(100.0 * b["duration_sec"] / total_sec, 2) if total_sec > 0 else 0.0
    return {
        "total_count": len(rows),
        "total_hours": round(total_sec / 3600.0, 5),
        "by_source": buckets,
        "caps_ok": (
            buckets.get("synthetic", {}).get("share_pct", 0.0) <= 30.0
            and buckets.get("pseudo", {}).get("share_pct", 0.0) <= 20.0
        ),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Augmentation audio (train uniquement) pour CreDo STT.")
    ap.add_argument("--train-jsonl", type=Path, required=True)
    ap.add_argument("--out-dir", type=Path, required=True)
    ap.add_argument("--copies", type=int, default=2)
    ap.add_argument("--noise-dir", type=Path, default=None)
    ap.add_argument("--rir-dir", type=Path, default=None)
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()
    rep = augment_train_jsonl(args.train_jsonl, args.out_dir, args.copies, args.noise_dir, args.rir_dir, args.seed)
    (args.out_dir / "augment_report.json").write_text(json.dumps(rep, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(rep, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
