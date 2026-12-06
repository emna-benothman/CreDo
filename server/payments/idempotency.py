"""One Idempotency-Key, one effect."""
import json
import re

from django.db import IntegrityError
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response

from common.crypto import canonical_json, sha256_hex
from common.errors import conflict, invalid
from devices.services import sensitive
from payments.models import IdempotencyRecord

KEY_FORMAT = re.compile(r"^[A-Za-z0-9_-]{16,64}$")


def _digest(request):
    data = {k: v for k, v in request.data.items() if k != "stepup"}  # a retry carries a new signature
    return sha256_hex(canonical_json([request.method, request.path, data]))


def _replay(record, digest):
    if record.request_sha256 != digest:
        raise conflict("idempotency_conflict", "Cette clé a déjà servi pour une autre opération.")
    return Response(record.response_body, status=record.response_status, headers={"Idempotent-Replay": "true"})


def idempotent(request, operation):
    """operation() -> (status, body). Runs once, inside one database transaction."""
    key = request.headers.get("Idempotency-Key", "")
    if not KEY_FORMAT.match(key):
        raise invalid("En-tête Idempotency-Key manquant ou invalide.")
    digest = _digest(request)
    existing = IdempotencyRecord.objects.filter(user=request.user, key=key).first()
    if existing:
        return _replay(existing, digest)

    def run():
        # A concurrent duplicate blocks on this insert until the first one commits.
        record = IdempotencyRecord.objects.create(user=request.user, key=key, request_sha256=digest)
        status, body = operation()
        record.response_status = status
        record.response_body = json.loads(JSONRenderer().render(body))
        record.save(update_fields=["response_status", "response_body"])
        return record

    try:
        record = sensitive(run, request)
    except IntegrityError:
        existing = IdempotencyRecord.objects.filter(user=request.user, key=key).first()
        if existing is None:
            raise
        return _replay(existing, digest)
    return Response(record.response_body, status=record.response_status)
