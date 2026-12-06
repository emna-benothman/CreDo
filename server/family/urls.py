from django.urls import path

from family import views

urlpatterns = [
    path("family", views.family),
    path("family/children", views.children),
    path("family/children/<uuid:teen_id>", views.child),
    path("family/children/<uuid:teen_id>/remove", views.child),
    path("family/children/<uuid:teen_id>/pairing-code", views.pairing_code),
    path("family/children/<uuid:teen_id>/rules", views.rules),
    path("family/children/<uuid:teen_id>/freeze", views.freeze),
    path("family/children/<uuid:teen_id>/unfreeze", views.unfreeze),
    path("approvals", views.approvals),
    path("approvals/<uuid:approval_id>/approve", views.approve),
    path("approvals/<uuid:approval_id>/reject", views.reject),
    path("approvals/<uuid:approval_id>/cancel", views.cancel),
]
