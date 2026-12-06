from django.urls import path

from voice import views

urlpatterns = [path("voice/transcriptions", views.transcriptions), path("voice/speech", views.speech)]
