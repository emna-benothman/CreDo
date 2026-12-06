"""The 3D stage shown in the app's WebView. It receives appearance and animation only:
no token, balance or personal data ever reaches this page."""
import json
import mimetypes
from pathlib import Path

from django.conf import settings
from django.http import FileResponse, Http404, HttpResponse
from django.utils._os import safe_join
from django.views.decorators.clickjacking import xframe_options_exempt
from django.views.static import serve

from avatar import catalog

mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("model/gltf-binary", ".glb")

TEMPLATE = Path(__file__).with_name("stage.html")


@xframe_options_exempt
def stage(request):
    html = TEMPLATE.read_text(encoding="utf-8").replace("/*CATALOG*/null", json.dumps(catalog.catalog()))
    response = HttpResponse(html)
    response["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; "
        "img-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:")
    return response


@xframe_options_exempt
def vendor(request, path):
    """Pinned third-party files fetched by manage.py fetch_avatar_assets."""
    if not settings.AVATAR_VENDOR_DIR.exists():
        raise Http404("Run manage.py fetch_avatar_assets")
    wants_gzip = "gzip" in request.headers.get("Accept-Encoding", "")
    compressed = safe_join(settings.AVATAR_VENDOR_DIR, path + ".gz")
    if wants_gzip and Path(compressed).is_file():
        # filename= is the uncompressed name: Django would otherwise announce "x.js.gz" in Content-Disposition,
        # and iOS WebKit then types the script as application/x-gzip and refuses to run it.
        response = FileResponse(open(compressed, "rb"), filename=Path(path).name,
                                content_type=mimetypes.guess_type(path)[0] or "application/octet-stream")
        response["Content-Encoding"] = "gzip"
        response["Vary"] = "Accept-Encoding"
    else:
        response = serve(request, path, document_root=str(settings.AVATAR_VENDOR_DIR))
    response["Cache-Control"] = "public, max-age=86400"
    response["Access-Control-Allow-Origin"] = "*"
    return response
