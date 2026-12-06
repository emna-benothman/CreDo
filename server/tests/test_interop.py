"""The server must accept signatures made by the app's key code (apps/mobile/src/security/keys.ts)."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from common.crypto import verify_signature

APP = Path(__file__).resolve().parents[2] / "apps" / "mobile"
pytestmark = pytest.mark.skipif(not shutil.which("node") or not (APP / "node_modules").exists(),
                                reason="Node or the app packages are not installed")


def test_app_signatures_verify_on_the_server():
    messages = [f"credo.v1|auth|nonce-{i}" for i in range(25)] + ["credo.v1|accents|é à ç ﷼"]
    output = subprocess.run(["node", "--no-warnings", "--experimental-strip-types", "tests/sign.mjs", json.dumps(messages)],
                            cwd=APP, capture_output=True, text=True, encoding="utf-8", check=True).stdout
    result = json.loads(output)
    for message, signature in zip(messages, result["signatures"]):
        assert verify_signature(result["public_key"], message, signature), message
        assert not verify_signature(result["public_key"], message + "x", signature)
