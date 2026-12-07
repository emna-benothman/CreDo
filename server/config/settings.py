"""CreDo backend settings. Every secret comes from server/.env (see .env.example)."""
import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env(name, default=None):
    value = os.environ.get(name, default)
    if value is None:
        raise ImproperlyConfigured(f"{name} is not set. Run: python scripts/db.py setup")
    return value


SECRET_KEY = env("DJANGO_SECRET_KEY")
DEBUG = env("DJANGO_DEBUG", "false").lower() == "true"
ALLOWED_HOSTS = [h.strip() for h in env("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")]
# Only the web build used for testing needs CORS; phones do not.
CORS_ORIGINS = [o.strip() for o in env("DJANGO_CORS_ORIGINS", "").split(",") if o.strip()]

INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "rest_framework",
    "accounts",
    "devices",
    "audit",
    "notify",
    "ledger",
    "family",
    "payments",
    "qr",
    "insights",
    "avatar",
    "face",
    "planning",
    "assistant",
    "voice",
    "voiceid",
]

MIDDLEWARE = [
    "common.middleware.RequestIdMiddleware",
    "common.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
APPEND_SLASH = False
TEMPLATES = []

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": env("DB_NAME", "credo"),
        "USER": env("DB_USER", "credo"),
        "PASSWORD": env("DB_PASSWORD"),
        "HOST": env("DB_HOST", "127.0.0.1"),
        "PORT": env("DB_PORT", "54329"),
        "CONN_MAX_AGE": 60,
    }
}

AUTH_USER_MODEL = "accounts.User"
PASSWORD_HASHERS = ["django.contrib.auth.hashers.Argon2PasswordHasher"]
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "fr"
TIME_ZONE = "Africa/Tunis"
USE_I18N = False
USE_TZ = True
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
DATA_UPLOAD_MAX_MEMORY_SIZE = 3 * 1024 * 1024

CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["accounts.authentication.SessionTokenAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["accounts.permissions.FullSession"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "EXCEPTION_HANDLER": "common.errors.exception_handler",
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_THROTTLE_RATES": {
        "anon_auth": "60/min",
        "lookup": "20/min",
        "face": "60/min",
        "assistant": "30/min",
        "voice": "30/min",
        "greeting": "30/min",
        "voiceid": "60/min",
        "diagnostics": "120/min",
        "till": "120/min",
    },
}

# --- CreDo -----------------------------------------------------------------
ACCESS_TOKEN_SECONDS = 15 * 60
REFRESH_TOKEN_SECONDS = 7 * 24 * 3600
STEPUP_SECONDS = 90
# The demonstration till page prints the shops' till keys: switch it off outside a demonstration.
DEMO_TILL = env("DEMO_TILL", "true").lower() == "true"
# Real deployments: 24 hours. Shortened for the demonstration and labelled as such in the app.
RECOVERY_COOLDOWN_SECONDS = int(env("RECOVERY_COOLDOWN_SECONDS", "600"))
BILL_SETTLE_SECONDS = int(env("BILL_SETTLE_SECONDS", "15"))

FACE_TEMPLATE_KEY = env("FACE_TEMPLATE_KEY")
FACE_MODEL_DIR = BASE_DIR / "face" / "models"
# OpenCV's recommended cosine threshold for SFace. Not calibrated on our users.
FACE_MATCH_THRESHOLD = float(env("FACE_MATCH_THRESHOLD", "0.363"))
# Anti-spoof "real minus fake" score a frontal photo must reach. 0 = the model's own midpoint.
FACE_SPOOF_MIN_MARGIN = float(env("FACE_SPOOF_MIN_MARGIN", "0"))
FACE_CHECK_VALID_SECONDS = 120
# From this amount (200 DT) a sensitive action asks for a face check whenever a face is registered,
# even if the owner did not turn the requirement on.
FACE_ALWAYS_ABOVE_MILLIMES = int(env("FACE_ALWAYS_ABOVE_MILLIMES", "200000"))
# +1 or -1: sign of the head yaw when the user turns to their own left. Verify on each phone model.
FACE_YAW_LEFT_SIGN = int(env("FACE_YAW_LEFT_SIGN", "1"))

AVATAR_VENDOR_DIR = BASE_DIR / "avatar" / "vendor"

# --- assistant and voice. Every provider is optional; the rules parser always works. ------
CREDO_HOME = Path(os.environ.get("CREDO_HOME") or Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "CreDo")
MODEL_DIR = Path(os.environ.get("CREDO_MODEL_DIR") or CREDO_HOME / "models")
AVATAR_LOG = CREDO_HOME / "avatar-diagnostics.log"
ASSISTANT_PROVIDER = env("ASSISTANT_PROVIDER", "auto")  # auto | groq | local | rules
ASSISTANT_LLM_URL = env("ASSISTANT_LLM_URL", "")  # an OpenAI-compatible server, e.g. http://127.0.0.1:8081/v1
ASSISTANT_LLM_MODEL = env("ASSISTANT_LLM_MODEL", "qwen3.5-4b")
ASSISTANT_LLM_TIMEOUT = float(env("ASSISTANT_LLM_TIMEOUT", "25"))
GROQ_API_KEY = env("GROQ_API_KEY", "")
GROQ_MODEL = env("GROQ_MODEL", "openai/gpt-oss-20b")
STT_ENGINE = env("STT_ENGINE", "auto")  # auto | local | groq | none
STT_THREADS = int(env("STT_THREADS", "4"))
VOICE_TIMEOUT = float(env("VOICE_TIMEOUT", "45"))  # seconds before a speech engine is restarted
# The voice service (api/): speech in, language model and tools, speech out. It shares this
# secret with the backend (32+ characters, in server/.env and api/.env). Empty = voice disabled.
VOICE_SERVICE_SECRET = env("VOICE_SERVICE_SECRET", "")
VOICE_SERVICE_PORT = int(env("VOICE_SERVICE_PORT", "3000"))
VOICE_SERVICE_HOST = env("VOICE_SERVICE_HOST", "127.0.0.1")  # where the backend checks that the service is up
VOICE_SERVICE_PUBLIC_URL = env("VOICE_SERVICE_PUBLIC_URL", "")  # e.g. wss://voice.example.tn/voice behind a proxy
TTS_ENGINE = env("TTS_ENGINE", "auto")  # auto | piper | azure | none
AZURE_SPEECH_KEY = env("AZURE_SPEECH_KEY", "")
AZURE_SPEECH_REGION = env("AZURE_SPEECH_REGION", "")

# --- speaker verification (voiceid): the assistant answers only the account's own voice ----------
# Fernet key of the stored voice profiles. Empty: derived from FACE_TEMPLATE_KEY (see voiceid/services.py).
VOICEID_KEY = env("VOICEID_KEY", "")
VOICEID_MODEL = Path(os.environ.get("VOICEID_MODEL") or MODEL_DIR / "speaker" / "wespeaker_resnet34_LM.onnx")
# Cosine similarity between a new recording and the enrolled voice. WeSpeaker ResNet34 on 10 real speakers
# (scripts/e2e/voiceid_calibrate.py): same speaker 0.67-0.97, different speakers 0.39 at most. Keep it conservative.
VOICEID_THRESHOLD = float(env("VOICEID_THRESHOLD", "0.55"))
VOICEID_UNCERTAIN_MARGIN = float(env("VOICEID_UNCERTAIN_MARGIN", "0.08"))  # below threshold but this close: "try again"
VOICEID_ENROLL_CONSISTENCY = float(env("VOICEID_ENROLL_CONSISTENCY", "0.50"))  # every sentence vs the others
VOICEID_SENTENCES = 4
VOICEID_MAX_FAILURES = int(env("VOICEID_MAX_FAILURES", "8"))  # refused checks in the window before a pause
VOICEID_LOCK_MINUTES = int(env("VOICEID_LOCK_MINUTES", "10"))

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "loggers": {"django.request": {"handlers": ["console"], "level": "ERROR"}},
}
