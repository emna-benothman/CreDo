from django.urls import path

from qr import till, views

urlpatterns = [
    path("qr/me", views.my_code),
    path("qr/<uuid:qr_id>/state", views.my_code_state),
    path("qr/requests", views.payment_request),
    path("qr/resolve", views.resolve),
    path("till/charges", till.charges),
    path("till/charges/<uuid:charge_id>", till.charge_state),
]
