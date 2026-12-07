"""Real recordings of different people, for the speaker-verification tests (server/tests/test_voiceid.py).

    py -3.12 scripts/e2e/fetch_voice_corpus.py server/tests/_assets/voices

Downloads 8 read sentences from each of 10 speakers of LibriSpeech validation.clean (CC BY 4.0,
V. Panayotov et al.) as 16 kHz wav files, about 23 MB. They are test inputs only: never committed
(tests/_assets is ignored) and never shipped.
"""
import json, sys, urllib.request, urllib.parse, io, wave, collections
import numpy as np, av
OUT = sys.argv[1]
BASE = "https://datasets-server.huggingface.co/rows?dataset=openslr%2Flibrispeech_asr&config=clean&split=validation&offset={}&length=100"
per = collections.defaultdict(list)
for off in (0, 300, 700, 1100, 1500, 1900, 2300):
    data = json.load(urllib.request.urlopen(BASE.format(off), timeout=60))
    for r in data["rows"]:
        row = r["row"]; spk = row["speaker_id"]
        if len(per[spk]) < 8 and len(row["text"].split()) >= 12:
            per[spk].append((row["id"], row["audio"][0]["src"]))
    print("offset", off, "speakers", len(per), flush=True)
import os
speakers = sorted(per)[:10]
for spk in speakers:
    os.makedirs(f"{OUT}/{spk}", exist_ok=True)
    for uid, src in per[spk]:
        raw = urllib.request.urlopen(src, timeout=60).read()
        c = av.open(io.BytesIO(raw)); rs = av.AudioResampler(format="s16", layout="mono", rate=16000)
        parts = []
        for f in c.decode(audio=0):
            for g in rs.resample(f): parts.append(g.to_ndarray().reshape(-1))
        pcm = np.concatenate(parts).astype(np.int16)
        with wave.open(f"{OUT}/{spk}/{uid}.wav", "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(pcm.tobytes())
    print(spk, len(per[spk]), flush=True)
