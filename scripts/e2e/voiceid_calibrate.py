"""Same-speaker and different-speaker scores of the speaker model, to choose VOICEID_THRESHOLD.

    python scripts/e2e/voiceid_calibrate.py <model.onnx> server/tests/_assets/voices
"""
import glob
import os
import sys
import wave
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "server"))
from voiceid import embedding as E
m = E.SpeakerModel(sys.argv[1])
corp = {}
for d in sorted(glob.glob(sys.argv[2] + "/*")):
    spk = os.path.basename(d); items = []
    for f in sorted(glob.glob(d + "/*.wav")):
        w = wave.open(f); x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
        a = E.analyse(x); items.append((m.embed(x[a["start"]:a["end"]]), a))
    corp[spk] = items
g, i = [], []
for s, items in corp.items():
    # enrol on first 4, test on the rest (genuine) ; impostors = other speakers' utterances vs this centroid
    c = np.mean([e for e, _ in items[:4]], axis=0); c /= np.linalg.norm(c)
    g += [E.similarity(c, e) for e, _ in items[4:]]
    for t, others in corp.items():
        if t != s: i += [E.similarity(c, e) for e, _ in others]
g, i = np.array(g), np.array(i)
print("genuine n=%d mean %.3f min %.3f p5 %.3f" % (len(g), g.mean(), g.min(), np.percentile(g, 5)))
print("impostor n=%d mean %.3f max %.3f p95 %.3f p99 %.3f" % (len(i), i.mean(), i.max(), np.percentile(i, 95), np.percentile(i, 99)))
for t in (0.3, 0.4, 0.5, 0.55, 0.6, 0.7):
    print("thr %.2f  FRR %.1f%%  FAR %.2f%%" % (t, 100 * np.mean(g < t), 100 * np.mean(i >= t)))
print("quality sample", {k: round(v, 2) for k, v in list(corp.values())[0][0][1].items()})
