"""The questions asked when an account is created.

They are multiple choice, they only ask what the app can use, and each answer says what it changes:
  goals       what the home screen puts first, and which first steps are suggested
  household   whether the first steps include adding a child
  language    the assistant's language (stored on the profile)
  region      the governorate (stored on the profile)
  protection  "strong" leads straight to registering the face, which then guards sensitive actions
  assistant   how the assistant is opened
  avatar      selfie or by hand (adults only: a teenager's face is never analysed)
Nothing here is mandatory for the API; the app asks all of them.
"""
from rest_framework import serializers

from common.fields import validated

GOALS = ["pocket_money", "pay_shops", "send_family", "budget", "bills"]
HOUSEHOLD = ["alone", "one_child", "two_children", "three_plus"]
PROTECTION = ["standard", "strong"]
ASSISTANT = ["voice", "text", "both"]
AVATAR = ["selfie", "manual"]
LANGUAGES = ["fr", "aeb", "en"]

QUESTIONS = [
    {"id": "goals", "kind": "multi", "choices": GOALS, "max": 5},
    {"id": "household", "kind": "single", "choices": HOUSEHOLD},
    {"id": "language", "kind": "single", "choices": LANGUAGES},
    {"id": "region", "kind": "region"},
    {"id": "protection", "kind": "single", "choices": PROTECTION},
    {"id": "assistant", "kind": "single", "choices": ASSISTANT},
    {"id": "avatar", "kind": "single", "choices": AVATAR},
]


def serializer_class(governorates):
    return type("QuestionnaireSerializer", (serializers.Serializer,), {
        "goals": serializers.ListField(child=serializers.ChoiceField(GOALS), min_length=1, max_length=5),
        "household": serializers.ChoiceField(HOUSEHOLD),
        "language": serializers.ChoiceField(LANGUAGES),
        "region": serializers.ChoiceField(governorates),
        "protection": serializers.ChoiceField(PROTECTION),
        "assistant": serializers.ChoiceField(ASSISTANT),
        "avatar": serializers.ChoiceField(AVATAR),
    })


def clean(data, governorates):
    answers = validated(serializer_class(governorates), data)
    answers["goals"] = sorted(set(answers["goals"]))
    return dict(answers)


def apply(user, answers):
    """Store the answers, and copy the two that are profile fields."""
    user.onboarding = answers
    user.language, user.governorate = answers["language"], answers["region"]
    user.save(update_fields=["onboarding", "language", "governorate"])


def next_steps(user):
    """What to suggest after sign-up, in order, from the answers."""
    answers = user.onboarding or {}
    steps = ["recovery_codes", "avatar"]
    if answers.get("protection") == "strong":
        steps.append("face")
    if answers.get("household", "alone") != "alone":
        steps.append("add_child")
    return steps
