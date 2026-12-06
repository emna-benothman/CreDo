from django.urls import path

from qr import views

urlpatterns = [
    path("qr/me", views.my_code),
    path("qr/requests", views.payment_request),
    path("qr/resolve", views.resolve),
]
