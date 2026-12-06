from django.urls import path

from voice import views

urlpatterns = [
    path("voice/session", views.session),
    path("internal/voice/repo", views.repo),
    path("internal/voice/v1/audio/transcriptions", views.transcriptions),
    path("internal/voice/v1/audio/speech", views.speech),
]
