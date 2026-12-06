from django.urls import path

from payments import views

urlpatterns = [
    path("accounts", views.accounts),
    path("transactions", views.transactions),
    path("transactions/<uuid:transaction_id>", views.transaction_view),
    path("demo/topups", views.topup),
    path("transfers", views.transfer),
    path("payments", views.payment),
    path("billers", views.billers),
    path("bills", views.bill),
    path("merchants", views.merchants),
    path("recipients/lookup", views.lookup),
]
