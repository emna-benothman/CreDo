from django.urls import path

from audit import views

urlpatterns = [path("security/events", views.security_events)]
