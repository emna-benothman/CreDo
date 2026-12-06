from django.urls import path

from assistant import views

urlpatterns = [
    path("assistant/status", views.status),
    path("assistant/messages", views.messages),
    path("assistant/history", views.history),
    path("assistant/actions/<uuid:action_id>/confirm", views.confirm),
    path("assistant/actions/<uuid:action_id>/revise", views.revise),
    path("assistant/actions/<uuid:action_id>/cancel", views.cancel),
    path("feedback", views.feedback),
]
