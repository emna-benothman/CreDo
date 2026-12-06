from django.db import transaction
from rest_framework import serializers
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from assistant import proposals, services
from assistant.models import AssistantAction, Feedback
from assistant.templates import LANGUAGES
from common.fields import MillimesField, validated
from payments.idempotency import idempotent


class AssistantThrottle(UserRateThrottle):
    scope = "assistant"


class MessageSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=500)
    language = serializers.ChoiceField(LANGUAGES, default="fr")
    source = serializers.ChoiceField(["text", "voice"], default="text")
    transcription_id = serializers.UUIDField(required=False, allow_null=True, default=None)


@api_view(["POST"])
@throttle_classes([AssistantThrottle])
def messages(request):
    data = validated(MessageSerializer, request.data)
    return Response(services.respond(request.user, data["text"], data["language"], data["source"],
                                     data["transcription_id"]))


@api_view(["GET", "DELETE"])
def history(request):
    if request.method == "DELETE":
        services.clear_history(request.user)
        return Response(status=204)
    return Response({"results": services.history(request.user), "retention_days": services.HISTORY_DAYS})


@api_view(["GET"])
def status(request):
    from voice.services import capabilities

    return Response({"assistant": services.engine_status(request.user), "voice": capabilities()})


@api_view(["POST"])
def confirm(request, action_id):
    """The only way a prepared action is carried out: a tap, then the usual signature."""

    def operation():
        language = (AssistantAction.objects.filter(pk=action_id, user=request.user)
                    .values_list("language", flat=True).first() or "fr")
        code, body, key, values = proposals.execute(request, action_id)
        return code, {**body, "message": services.announce(request.user, key, values, language)}

    return idempotent(request, operation)


class ReviseSerializer(serializers.Serializer):
    amount_millimes = MillimesField()


@api_view(["POST"])
def revise(request, action_id):
    data = validated(ReviseSerializer, request.data)
    with transaction.atomic():
        action, shown = proposals.revise(request.user, action_id, data["amount_millimes"])
    return Response(proposals.payload(action, shown), status=201)


@api_view(["POST"])
def cancel(request, action_id):
    services.cancel(request.user, action_id)
    return Response(status=204)


class FeedbackSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(Feedback.KINDS)
    helpful = serializers.BooleanField(default=False)
    language = serializers.ChoiceField(LANGUAGES, default="fr")
    message_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    said = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    expected = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


@api_view(["GET", "POST", "DELETE"])
def feedback(request):
    if request.method == "POST":
        data = validated(FeedbackSerializer, request.data)
        item = services.add_feedback(request.user, data["kind"], data["helpful"], data["language"],
                                     data["message_id"], data["expected"], data["said"])
        return Response({"id": item.pk}, status=201)
    if request.method == "DELETE":
        Feedback.objects.filter(user=request.user).delete()
        return Response(status=204)
    rows = Feedback.objects.filter(user=request.user).order_by("-created_at")[:50]
    return Response({"retention_days": services.FEEDBACK_DAYS, "results": [
        {"id": f.pk, "kind": f.kind, "helpful": f.helpful, "said": f.said, "expected": f.expected,
         "at": f.created_at} for f in rows]})
