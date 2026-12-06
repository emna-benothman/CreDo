from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from common.errors import not_found
from common.fields import MillimesField, validated
from qr import services
from qr.models import QrCode


def code_payload(code, text):
    return {"qr_id": code.pk, "code": text, "kind": code.kind, "amount_millimes": code.amount_millimes,
            "note": code.note, "expires_at": code.expires_at, "state": services.state_of(code)}


@api_view(["GET"])
def my_code(request):
    return Response(code_payload(*services.receive_code(request.user)))


@api_view(["GET"])
def my_code_state(request, qr_id):
    """The owner of a code watches it: waiting, scanned, paid or expired."""
    code = QrCode.objects.filter(pk=qr_id, recipient=request.user).first()
    if code is None:
        raise not_found()
    return Response({"qr_id": code.pk, "state": services.state_of(code)})


class RequestSerializer(serializers.Serializer):
    amount_millimes = MillimesField()
    note = serializers.CharField(max_length=140, required=False, allow_blank=True, default="")


@api_view(["POST"])
def payment_request(request):
    data = validated(RequestSerializer, request.data)
    return Response(code_payload(*services.request_code(request.user, data["amount_millimes"], data["note"])),
                    status=201)


class ResolveSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=200)


@api_view(["POST"])
def resolve(request):
    """Scanning a code. The first scanner owns it; nobody else can scan it afterwards."""
    code = services.claim(request.user, validated(ResolveSerializer, request.data)["code"])
    return Response(services.description(request.user, code))
