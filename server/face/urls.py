from django.urls import path

from face import views

urlpatterns = [
    path("face", views.status),
    path("face/sessions", views.sessions),
    path("face/sessions/<uuid:session_id>/frames", views.frames),
    path("face/sessions/<uuid:session_id>/complete", views.complete),
    path("face/template", views.template),
    path("face/template/erase", views.template),
    path("face/settings", views.settings_view),
    path("face/expression", views.expression),
]
