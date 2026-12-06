from django.urls import path

from accounts import views

urlpatterns = [
    path("auth/nonce", views.nonce),
    path("auth/register", views.register),
    path("auth/login", views.login),
    path("auth/pair", views.pair),
    path("auth/pin-login", views.pin_login),
    path("auth/refresh", views.refresh),
    path("auth/logout", views.logout),
    path("auth/recovery", views.recovery),
    path("me", views.me),
    path("me/questionnaire", views.my_questionnaire),
    path("auth/password", views.password),
    path("sessions", views.sessions),
    path("sessions/revoke-others", views.revoke_others),
    path("sessions/<uuid:session_id>", views.session_detail),
    path("consents", views.consents),
    path("consents/<str:purpose>", views.consent_detail),
    path("consents/<str:purpose>/withdraw", views.consent_detail),
    path("reference", views.reference),
]
