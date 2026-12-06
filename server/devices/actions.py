"""The sensitive actions and what each signature covers.

A builder takes the requester and the request parameters, checks ownership, and
returns the payload shown to the user and hashed into the challenge. The same
builder runs again at execution time, so a changed parameter changes the hash.
"""
from rest_framework import serializers

from common.errors import invalid, not_found
from common.fields import MillimesField, validated


def _params(fields, data):
    return validated(type("Params", (serializers.Serializer,), fields), data)


def approval_approve(user, data):
    from family.services import approval_for_parent

    p = _params({"approval_id": serializers.UUIDField()}, data)
    approval = approval_for_parent(user, p["approval_id"])
    return {"approval_id": str(approval.pk), "amount_millimes": approval.amount_millimes,
            "label": approval.label, "teen": approval.teen.display_name}


def transfer_send(user, data):
    from payments.services import recipient_for

    p = _params({"to_user_id": serializers.UUIDField(), "amount_millimes": MillimesField()}, data)
    return {"to_user_id": str(p["to_user_id"]), "to": recipient_for(user, p["to_user_id"]).display_name,
            "amount_millimes": p["amount_millimes"]}


def topup_demo(user, data):
    p = _params({"amount_millimes": MillimesField()}, data)
    return {"amount_millimes": p["amount_millimes"], "source": "Recharge simulée"}


def payment_parent(user, data):
    from qr.services import payable

    p = _params({"qr_id": serializers.UUIDField(),
                 "amount_millimes": MillimesField(required=False, allow_null=True)}, data)
    target = payable(user, p["qr_id"], p.get("amount_millimes"))
    return {"qr_id": str(p["qr_id"]), "to": target.label, "amount_millimes": target.amount}


def bill_parent(user, data):
    from payments.services import biller_for

    p = _params({"biller_id": serializers.IntegerField(), "reference": serializers.CharField(max_length=20),
                 "amount_millimes": MillimesField()}, data)
    return {"biller_id": p["biller_id"], "to": biller_for(p["biller_id"], p["reference"]).name,
            "reference": p["reference"], "amount_millimes": p["amount_millimes"]}


def rules_update(user, data):
    from family.services import RESTRICTABLE, teen_of_parent

    p = _params({"teen_id": serializers.UUIDField(),
                 "per_payment_max_millimes": MillimesField(allow_zero=True),
                 "daily_max_millimes": MillimesField(allow_zero=True),
                 "version": serializers.IntegerField(),
                 "blocked_categories": serializers.ListField(child=serializers.ChoiceField(RESTRICTABLE),
                                                             required=False)}, data)
    teen = teen_of_parent(user, p["teen_id"])
    payload = {"teen_id": str(teen.pk), "teen": teen.display_name,
               "per_payment_max_millimes": p["per_payment_max_millimes"],
               "daily_max_millimes": p["daily_max_millimes"], "version": p["version"]}
    if "blocked_categories" in p:
        payload["blocked_categories"] = sorted(set(p["blocked_categories"]))
    return payload


def allowance_set(user, data):
    from family.services import teen_of_parent

    p = _params({"teen_id": serializers.UUIDField(), "amount_millimes": MillimesField(maximum=500_000),
                 "frequency": serializers.ChoiceField(["daily", "weekly", "monthly"]),
                 "first_date": serializers.DateField()}, data)
    teen = teen_of_parent(user, p["teen_id"])
    return {"teen_id": str(teen.pk), "teen": teen.display_name, "amount_millimes": p["amount_millimes"],
            "frequency": p["frequency"], "first_date": p["first_date"].isoformat()}


def child_remove(user, data):
    from family.services import teen_of_parent

    teen = teen_of_parent(user, _params({"teen_id": serializers.UUIDField()}, data)["teen_id"])
    return {"teen_id": str(teen.pk), "teen": teen.display_name}


def password_change(user, data):
    return {"account": str(user.pk)}


def rules_unfreeze(user, data):
    from family.services import teen_of_parent

    teen = teen_of_parent(user, _params({"teen_id": serializers.UUIDField()}, data)["teen_id"])
    return {"teen_id": str(teen.pk), "teen": teen.display_name}


def child_add(user, data):
    p = _params({"display_name": serializers.CharField(min_length=2, max_length=60),
                 "birth_year": serializers.IntegerField()}, data)
    return {"display_name": p["display_name"], "birth_year": p["birth_year"]}


def device_approve(user, data):
    from devices.services import pending_request

    request = pending_request(user, _params({"request_id": serializers.UUIDField()}, data)["request_id"])
    return {"request_id": str(request.pk), "device": request.device.name, "platform": request.device.platform}


def device_revoke(user, data):
    from devices.services import manageable_device

    device = manageable_device(user, _params({"device_id": serializers.UUIDField()}, data)["device_id"])
    return {"device_id": str(device.pk), "device": device.name}


def recovery_regenerate(user, data):
    return {"codes": 8}


def face_settings(user, data):
    p = _params({"required": serializers.BooleanField()}, data)
    return {"required": p["required"]}


# action -> (builder, needs a face check when the user turned that on)
ACTIONS = {
    "approval.approve": (approval_approve, True),
    "transfer.send": (transfer_send, True),
    "topup.demo": (topup_demo, True),
    "payment.parent": (payment_parent, True),
    "bill.parent": (bill_parent, True),
    "rules.update": (rules_update, True),
    "rules.unfreeze": (rules_unfreeze, True),
    "child.add": (child_add, False),
    "child.remove": (child_remove, True),
    "allowance.set": (allowance_set, True),
    "password.change": (password_change, True),
    "device.approve": (device_approve, True),
    "device.revoke": (device_revoke, False),
    "recovery.regenerate": (recovery_regenerate, True),
    # Turning the face requirement off must stay possible if the camera check fails.
    "face.settings": (face_settings, False),
}
BLOCKED_DURING_COOLDOWN = {"device.approve", "device.revoke", "recovery.regenerate", "face.settings",
                           "child.remove", "password.change"}
COOLDOWN_AMOUNT_LIMIT = 50_000


def build(user, action, data):
    if action not in ACTIONS:
        raise invalid("Action inconnue.", "action")
    if user.role != "parent":
        raise not_found()
    return ACTIONS[action][0](user, data)
