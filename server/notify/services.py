from notify.models import Notification


def send(user, kind, ref_type="", ref_id="", params=None):
    """The app writes the sentence from kind + params, so wording and language stay on the client."""
    Notification.objects.create(user=user, kind=kind, ref_type=ref_type, ref_id=str(ref_id), params=params or {})
