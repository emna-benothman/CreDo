from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from common.fields import MillimesField, validated
from qr import services


def code_payload(code, text):
    return {"qr_id": code.pk, "code": text, "kind": code.kind, "amount_millimes": code.amount_millimes,
            "note": code.note, "expires_at": code.expires_at}


@api_view(["GET"])
def my_code(request):
    return Response(code_payload(*services.receive_code(request.user)))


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
    code = services.parse(validated(ResolveSerializer, request.data)["code"])
    # Validates state without requiring an amount for open codes.
    services.check_usable(request.user, code, code.amount_millimes or 1)
    return Response(services.description(request.user, code))
