"""One error shape for the whole API: {"error": {code, message, field, request_id, ...}}."""
from django.core.exceptions import ObjectDoesNotExist, PermissionDenied
from django.core.exceptions import ValidationError as DjangoValidationError
from django.http import Http404


class ApiError(Exception):
    # Set to a callable when something must be recorded even though the transaction rolls back.
    after_rollback = None

    def __init__(self, code, message, status=400, field=None, **extra):
        super().__init__(message)
        self.code, self.message, self.status, self.field, self.extra = code, message, status, field, extra


def not_found(message="Introuvable."):
    return ApiError("not_found", message, 404)


def forbidden(message="Action non autorisée.", code="forbidden"):
    return ApiError(code, message, 403)


def invalid(message, field=None):
    return ApiError("validation_error", message, 400, field)


def conflict(code, message):
    return ApiError(code, message, 409)


def body(code, message, request, field=None, **extra):
    return {"error": {"code": code, "message": message, "field": field,
                      "request_id": getattr(request, "request_id", None), **extra}}


def _first_error(detail, field=None):
    if isinstance(detail, dict):
        key, value = next(iter(detail.items()))
        return _first_error(value, None if key == "non_field_errors" else key)
    if isinstance(detail, list):
        return _first_error(detail[0], field) if detail else ("Valeur invalide.", field)
    return str(detail), field


def exception_handler(exc, context):
    # Imported here: DRF loads permission classes, which import this module.
    from rest_framework import exceptions
    from rest_framework.response import Response
    from rest_framework.views import set_rollback

    request = context.get("request")
    headers = {}
    if isinstance(exc, ApiError):
        status, payload = exc.status, body(exc.code, exc.message, request, exc.field, **exc.extra)
    elif isinstance(exc, (Http404, ObjectDoesNotExist)):
        status, payload = 404, body("not_found", "Introuvable.", request)
    elif isinstance(exc, PermissionDenied):
        status, payload = 403, body("forbidden", "Action non autorisée.", request)
    elif isinstance(exc, DjangoValidationError):
        status, payload = 400, body("validation_error", " ".join(exc.messages), request)
    elif isinstance(exc, exceptions.ValidationError):
        message, field = _first_error(exc.detail)
        status, payload = 400, body("validation_error", message, request, field)
    elif isinstance(exc, (exceptions.NotAuthenticated, exceptions.AuthenticationFailed)):
        status, payload = 401, body("not_authenticated", "Connectez-vous pour continuer.", request)
        headers["WWW-Authenticate"] = "Bearer"
    elif isinstance(exc, exceptions.Throttled):
        status, payload = 429, body("rate_limited", "Trop de tentatives. Patientez un instant.", request)
    elif isinstance(exc, exceptions.APIException):
        code = getattr(exc, "default_code", "error")
        detail, _ = _first_error(exc.detail)
        if isinstance(exc, exceptions.PermissionDenied):
            code = getattr(exc.detail, "code", "forbidden")
        status, payload = exc.status_code, body(code, detail, request)
    else:
        return None
    set_rollback()
    return Response(payload, status=status, headers=headers)
