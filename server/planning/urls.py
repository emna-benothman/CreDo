from django.urls import path

from planning import views

urlpatterns = [
    path("family/children/<uuid:teen_id>/allowance", views.allowance),
    path("savings/goals", views.goals),
    path("savings/goals/<uuid:goal_id>", views.close),
    path("savings/goals/<uuid:goal_id>/close", views.close),
    path("savings/goals/<uuid:goal_id>/<str:direction>", views.move),
    path("budgets", views.budgets),
    path("upcoming-bills", views.bills),
    path("upcoming-bills/<uuid:bill_id>", views.bill_cancel),
    path("upcoming-bills/<uuid:bill_id>/cancel", views.bill_cancel),
    path("upcoming-bills/<uuid:bill_id>/pay", views.bill_pay),
]
