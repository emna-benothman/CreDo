from django.urls import path

from avatar import views

urlpatterns = [
    path("avatar", views.avatar),
    path("avatar/snapshot", views.snapshot),
    path("avatar/from-selfie", views.from_selfie),
    path("avatar/diagnostics", views.diagnostics),
    path("avatar/catalog", views.options),
]
