from datetime import timedelta

from django.utils import timezone
from rest_framework import authentication, exceptions

from accounts.models import Session
from common.crypto import sha256_hex


class SessionTokenAuthentication(authentication.BaseAuthentication):
    def authenticate(self, request):
        header = request.headers.get("Authorization", "")
        if not header.startswith("Bearer "):
            return None
        session = (
            Session.objects.select_related("user", "device")
            .filter(access_hash=sha256_hex(header[7:].strip()), revoked_at__isnull=True)
            .first()
        )
        now = timezone.now()
        if (session is None or session.access_expires_at <= now or not session.user.is_active
                or session.device.status == "revoked"):
            raise exceptions.AuthenticationFailed()
        if now - session.last_seen_at > timedelta(minutes=1):
            Session.objects.filter(pk=session.pk).update(last_seen_at=now)
        return session.user, session

    def authenticate_header(self, request):
        return "Bearer"
