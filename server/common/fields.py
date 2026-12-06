"""Input fields shared by serializers."""
from rest_framework import serializers

MAX_AMOUNT_MILLIMES = 5_000_000  # 5 000 DT per operation in the demonstration


class MillimesField(serializers.Field):
    """A strictly positive integer amount in millimes. Floats and strings are refused."""

    def __init__(self, *, maximum=MAX_AMOUNT_MILLIMES, allow_zero=False, **kwargs):
        super().__init__(**kwargs)
        self.maximum, self.minimum = maximum, 0 if allow_zero else 1

    def to_internal_value(self, data):
        if isinstance(data, bool) or not isinstance(data, int):
            raise serializers.ValidationError("Le montant doit être un nombre entier de millimes.")
        if data < self.minimum:
            raise serializers.ValidationError("Le montant doit être supérieur à zéro.")
        if data > self.maximum:
            raise serializers.ValidationError("Montant trop élevé.")
        return data

    def to_representation(self, value):
        return int(value)


def validated(serializer_class, data):
    serializer = serializer_class(data=data)
    serializer.is_valid(raise_exception=True)
    return serializer.validated_data
