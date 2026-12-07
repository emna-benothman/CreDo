from django.urls import include, path

import avatar.pages
import common.views
import qr.pages

api = [
    path("health", common.views.health),
    path("", include("accounts.urls")),
    path("", include("devices.urls")),
    path("", include("family.urls")),
    path("", include("payments.urls")),
    path("", include("qr.urls")),
    path("", include("insights.urls")),
    path("", include("notify.urls")),
    path("", include("audit.urls")),
    path("", include("avatar.urls")),
    path("", include("face.urls")),
    path("", include("planning.urls")),
    path("", include("assistant.urls")),
    path("", include("voice.urls")),
    path("", include("voiceid.urls")),
]

urlpatterns = [
    path("api/v1/", include(api)),
    path("avatar/stage", avatar.pages.stage),
    path("avatar/vendor/<path:path>", avatar.pages.vendor),
    path("demo/till", qr.pages.demo_till),
    path("demo/merchants", qr.pages.demo_till),  # the old address of the shop codes
]

handler404 = "common.views.not_found"
handler500 = "common.views.server_error"
