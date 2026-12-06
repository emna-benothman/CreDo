from django.urls import path

from devices import views

urlpatterns = [
    path("devices", views.devices),
    path("devices/<uuid:device_id>", views.device_detail),
    path("devices/<uuid:device_id>/revoke", views.device_detail),
    path("devices/enrollment-requests", views.enrollment_requests),
    path("devices/enrollment-requests/mine", views.my_enrollment),
    path("devices/enrollment-requests/<uuid:request_id>/approve", views.approve_enrollment),
    path("devices/enrollment-requests/<uuid:request_id>/reject", views.reject_enrollment),
    path("stepup/challenges", views.challenge),
    path("recovery-codes", views.recovery_codes),
]
