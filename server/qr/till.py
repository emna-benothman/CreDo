"""The shop's till. It asks for one price and gets one code for it, so the customer never types an amount.

Authenticated by the till key of the shop (header X-Till-Key), not by a customer's session.
"""
import io

import qrcode
import qrcode.image.svg
from rest_framework import serializers
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from common.errors import not_found
from common.fields import MillimesField, validated
from qr import services
from qr.models import QrCode


class TillThrottle(AnonRateThrottle):
    scope = "till"


def till_view(method):
    def wrap(view):
        return api_view([method])(authentication_classes([])(permission_classes([])(
            throttle_classes([TillThrottle])(view))))
    return wrap


def svg_of(text):
    buffer = io.BytesIO()
    qrcode.make(text, image_factory=qrcode.image.svg.SvgPathImage, box_size=12, border=2).save(buffer)
    return buffer.getvalue().decode().split("?>", 1)[-1].strip()


class ChargeSerializer(serializers.Serializer):
    amount_millimes = MillimesField(maximum=1_000_000)
    note = serializers.CharField(max_length=140, required=False, allow_blank=True, default="")


def charge_payload(code, text=None):
    payload = {"charge_id": code.pk, "shop": code.merchant.name, "amount_millimes": code.amount_millimes,
               "note": code.note, "expires_at": code.expires_at, "state": services.state_of(code)}
    if text:
        payload.update(code=text, svg=svg_of(text))
    return payload


@till_view("POST")
def charges(request):
    merchant = services.merchant_for_key(request.headers.get("X-Till-Key"))
    data = validated(ChargeSerializer, request.data)
    code, text = services.merchant_charge(merchant, data["amount_millimes"], data["note"])
    return Response(charge_payload(code, text), status=201)


@till_view("GET")
def charge_state(request, charge_id):
    merchant = services.merchant_for_key(request.headers.get("X-Till-Key"))
    code = QrCode.objects.select_related("merchant").filter(pk=charge_id, merchant=merchant).first()
    if code is None:
        raise not_found()
    return Response(charge_payload(code))
