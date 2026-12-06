from django.db import connection
from django.http import JsonResponse

from common.errors import body


def health(request):
    with connection.cursor() as cursor:
        cursor.execute("select 1")
    return JsonResponse({"status": "ok", "demo": True})


def not_found(request, exception=None):
    return JsonResponse(body("not_found", "Introuvable.", request), status=404)


def server_error(request):
    return JsonResponse(body("server_error", "Erreur interne.", request), status=500)
