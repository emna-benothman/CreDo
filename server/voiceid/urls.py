from django.urls import path

from voiceid import views

urlpatterns = [
    path("voice/id", views.status),
    path("voice/id/enrollments", views.enrollments),
    path("voice/id/enrollments/<uuid:enrollment_id>/samples", views.samples),
    path("voice/id/enrollments/<uuid:enrollment_id>/complete", views.complete),
    path("internal/voice/id/verify", views.verify),
]
