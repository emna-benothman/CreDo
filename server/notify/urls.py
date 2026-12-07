from django.urls import path

from notify import views

urlpatterns = [
    path("session-greeting/claim", views.greeting_claim),
    path("session-greeting/audio", views.greeting_audio),
    path("notifications", views.notifications),
    path("notifications/read-all", views.read_all),
    path("notifications/<uuid:notification_id>/read", views.read),
]
