from django.urls import path

from insights import views

urlpatterns = [
    path("insights/spending", views.spending_view),
    path("insights/report", views.report_view),
    path("insights/alerts", views.alerts_view),
    path("insights/tips", views.tips_view),
    path("transactions/<uuid:transaction_id>/category", views.category_view),
]
