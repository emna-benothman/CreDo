from audit.models import AuditEvent


def record(actor, action, category, obj=None, *, outcome="ok", meta=None, request=None):
    """Never put secrets, images, templates or message text in meta."""
    session = getattr(request, "auth", None) if request else None
    AuditEvent.objects.create(
        actor_id_value=getattr(actor, "pk", None),
        device_id_value=getattr(session, "device_id", None),
        category=category, action=action,
        object_type=type(obj).__name__ if obj is not None else "",
        object_id=str(getattr(obj, "pk", "")) if obj is not None else "",
        outcome=outcome, meta=meta or {},
        ip=request.META.get("REMOTE_ADDR") if request else None,
    )
