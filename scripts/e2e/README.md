# Browser journeys

Drives the **web build** of the app in headless Microsoft Edge against a real backend. It checks screens, the typed assistant (simplified mode, no voice service), proposals and their confirmation, parent and teenager flows and the stolen-password case. Speech is covered by the two voice scripts below.

`voice_bridge_check.mts` and `voice_journey.mjs` check the voice assistant: the first against a real backend over the WebSocket, the second in the browser. The language model is **scripted** (no key): they show the plumbing, the permissions and that nothing moves before confirmation, not the quality of Gemini's answers or voice. Start the backend with `VOICE_SERVICE_SECRET=<32+ chars> VOICE_SERVICE_PORT=3020`, then `cd api && BACKEND=… SECRET=… PARENT=<id> TEEN=<id> SERVE_PORT=3020 npx tsx ../scripts/e2e/voice_bridge_check.mts --serve`, build the web export and run `node voice_journey.mjs`.

`voiceid_check.mts` checks speaker verification end to end (real backend and speaker model, recordings of different people from `fetch_voice_corpus.py`, counting stand-ins for the recogniser and the language model): see its header for the command and [../../docs/VOICE_ID.md](../../docs/VOICE_ID.md).

It is a test harness only. It says nothing about an iPhone: no Face ID or passcode prompt, no iOS audio session or silent switch, no WebView, no camera.

Use a **separate database and ports** so a running demo is not touched.

```bash
# 1. backend on a test database (Git Bash, from server/, after copying the DB_* values of .env)
export DB_NAME=credo_e2e DJANGO_CORS_ORIGINS=http://localhost:8090 SEED_PASSWORD=<choose> BILL_SETTLE_SECONDS=4 ASSISTANT_PROVIDER=rules
createdb credo_e2e                      # once, with the portable PostgreSQL tools
python manage.py migrate && python manage.py seed_demo --reset
python -m waitress --listen=127.0.0.1:8010 config.wsgi:application

# 2. web build (from apps/mobile/)
EXPO_PUBLIC_API_URL=http://localhost:8010 npx expo export --platform web --output-dir <folder>
node ../../scripts/e2e/serve-web.mjs <folder> 8090

# 3. journeys (from scripts/e2e/)
npm install
PASSWORD=<same> MIC=<question.wav> SHOTS=<folder> node journeys.mjs
```

`seed_demo --reset` before each run: the journeys change the data.
