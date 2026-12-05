#!/usr/bin/env python3
"""
Mesure de latence bout-en-bout (P8) : fin de phrase audio/texte -> début de réponse.
Permet de vérifier l'objectif < 1,5 s sur le serveur réel (avec faster-whisper + Claude + TTS)
ou sur une maquette locale.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

JS_BENCH = r"""
import { createServer } from 'node:http';
import { buildApp } from './src/server.js';
import { MemoryRepo } from './src/domain/memoryRepo.js';
import { DevPinDeviceAuth, signToken } from './src/auth/token.js';
import { OpenAICompatibleStt } from './src/stt/provider.js';
import { Orchestrator } from './src/ai/orchestrator.js';

const runs = Number(process.argv[2] || 20);
const sttSrv = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ text: 'combien il me reste ?', segments: [{ avg_logprob: -0.1 }] }));
  });
});
await new Promise(r => sttSrv.listen(0, '127.0.0.1', r));
const sttPort = sttSrv.address().port;

const repo = new MemoryRepo();
repo.devCredit('u_bench', 100_000);
const secret = 's'.repeat(32);
const llm = {
  async create() { return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Il te reste 100 DT.' }] }; }
};
const app = await buildApp({
  repo, sessionSecret: secret, deviceAuth: new DevPinDeviceAuth('1234'),
  voice: {
    stt: [new OpenAICompatibleStt('mock-ct2', `http://127.0.0.1:${sttPort}/v1`, '', 'whisper-derja')],
    tts: null,
    orchestrator: new Orchestrator(llm, repo, { maxVoiceTransferMillimes: 500_000 }),
    sttMinConfidence: 0.5, maxAudioBytes: 320_000, maxUtterancesPerMin: 200,
  },
});
const addr = await app.listen({ port: 0, host: '127.0.0.1' });
const ws = new WebSocket(addr.replace(/^http/, 'ws') + '/voice');
await new Promise(r => ws.addEventListener('open', r));
const readyP = new Promise(r => ws.addEventListener('message', e => { if (JSON.parse(e.data).type === 'ready') r(); }));
ws.send(JSON.stringify({ type: 'auth', token: signToken('u_bench', secret) }));
await readyP;

const latencies = [];
const pcm = new Uint8Array(16_000);
for (let i = 0; i < runs; i++) {
  const t0 = performance.now();
  const replyP = new Promise(r => {
    const fn = e => {
      const m = JSON.parse(e.data);
      if (m.type === 'assistant_text') { ws.removeEventListener('message', fn); r(); }
    };
    ws.addEventListener('message', fn);
  });
  ws.send(pcm);
  await replyP;
  latencies.push(performance.now() - t0);
}
ws.close();
await app.close();
sttSrv.close();

latencies.sort((a, b) => a - b);
const p = q => latencies[Math.min(latencies.length - 1, Math.floor(q * (latencies.length - 1)))];
console.log(JSON.stringify({
  mode: 'local_transport_and_orchestrator_only',
  runs,
  p50_ms: Number(p(0.50).toFixed(2)),
  p95_ms: Number(p(0.95).toFixed(2)),
  max_ms: Number(latencies[latencies.length - 1].toFixed(2)),
  target_ms: 1500,
  note: 'Mesure l overhead réseau/Fastify/WS/orchestrateur avec STT/LLM locaux simulés ; la latence GPU faster-whisper + Claude + ElevenLabs doit être mesurée sur la cible réelle.'
}, null, 2));
"""


def main() -> None:
    ap = argparse.ArgumentParser(description="Benchmark de latence pipeline vocal CreDo (P8).")
    ap.add_argument("--api-dir", type=Path, default=Path(__file__).resolve().parent.parent / "api")
    ap.add_argument("--runs", type=int, default=20)
    args = ap.parse_args()

    with tempfile.NamedTemporaryFile("w", suffix=".mjs", delete=False, encoding="utf-8", dir=str(args.api_dir)) as tf:
        tf.write(JS_BENCH)
        tmp_path = Path(tf.name)
    try:
        proc = subprocess.run(["npx", "tsx", str(tmp_path), str(args.runs)], cwd=str(args.api_dir), capture_output=True, text=True, shell=(sys.platform == "win32"))
        if proc.returncode != 0:
            print(proc.stderr, file=sys.stderr)
            raise SystemExit(proc.returncode)
        print(proc.stdout.strip())
    finally:
        tmp_path.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
