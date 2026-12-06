from django.urls import path

from notify import views

urlpatterns = [
    path("notifications", views.notifications),
    path("notifications/read-all", views.read_all),
    path("notifications/<uuid:notification_id>/read", views.read),
]
