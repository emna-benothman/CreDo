# Browser journeys

Drives the **web build** of the app in headless Microsoft Edge against a real backend. It checks screens, the assistant, the avatar's mouth during and after speech, interruption, voice input (a synthesised recording fed as the microphone), parent and teenager flows and the stolen-password case.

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
