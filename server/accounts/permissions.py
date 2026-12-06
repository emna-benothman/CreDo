"""Role and trust checks. FullSession is the default for every endpoint."""
from rest_framework import permissions

from accounts.models import Session, User
from common.errors import ApiError


class AnySession(permissions.BasePermission):
    """Signed in, trusted device or not."""

    def has_permission(self, request, view):
        return request.auth is not None


class FullSession(permissions.BasePermission):
    def has_permission(self, request, view):
        if request.auth is None:
            return False
        if request.auth.trust != Session.FULL:
            raise ApiError("device_quarantined", "Appareil non reconnu.", 403)
        return True


class Parent(FullSession):
    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        if request.user.role != User.PARENT:
            raise ApiError("forbidden", "Réservé au parent.", 403)
        return True


class Teen(FullSession):
    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        if request.user.role != User.TEEN:
            raise ApiError("forbidden", "Réservé à l'adolescent.", 403)
        return True
