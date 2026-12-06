import json

from avatar import catalog, glb
from tests.helpers import Phone

CHOICE = {"base": "mpfb_f1", "skin": "s4", "hair": "h_black", "eyes": "e_green", "outfit": "o_teal",
          "glasses": "round"}


def test_avatar_is_saved_and_shared_within_the_family(parent, teen):
    assert parent.get("/avatar").json()["saved"] is False
    assert parent.put("/avatar", CHOICE).json()["skin"] == "s4"
    assert parent.get("/me").json()["avatar"]["glasses"] == "round"
    mother = next(m for m in teen.get("/family").json()["members"] if m["role"] == "parent")
    assert mother["avatar"]["outfit"] == "o_teal"


def test_only_catalogue_values_are_accepted(parent):
    assert parent.put("/avatar", {**CHOICE, "skin": "#ff0000"}).status_code == 400
    assert parent.put("/avatar", {**CHOICE, "base": "https://example.com/x.glb"}).status_code == 400
    assert parent.put("/avatar", {"skin": "s2"}).status_code == 400


def test_stage_page_is_self_contained(db):
    page = Phone().client.get("/avatar/stage")
    assert page.status_code == 200
    assert "default-src 'self'" in page["Content-Security-Policy"]
    html = page.content.decode()
    assert "https://" not in html and "/*CATALOG*/null" not in html
    assert json.dumps(catalog.DEFAULT) in html


def test_vendor_files_cannot_escape_their_folder(db):
    assert Phone().client.get("/avatar/vendor/../../.env").status_code in (400, 404)


def test_a_gzipped_script_is_never_named_after_its_gz_file(db, tmp_path, settings):
    """iOS WebKit types a script as application/x-gzip when Content-Disposition says filename="x.js.gz"."""
    import gzip
    (tmp_path / "a.js.gz").write_bytes(gzip.compress(b"export default 1"))
    settings.AVATAR_VENDOR_DIR = tmp_path
    reply = Phone().client.get("/avatar/vendor/a.js", HTTP_ACCEPT_ENCODING="gzip, deflate")
    assert reply["Content-Type"].startswith("text/javascript") and reply["Content-Encoding"] == "gzip"
    assert ".gz" not in reply.get("Content-Disposition", "")


def test_texture_shrinking_keeps_a_readable_model():
    document = {"asset": {"version": "2.0"}, "bufferViews": [], "buffers": [{"byteLength": 0}], "images": []}
    data = glb.write(document, b"")
    assert glb.read(glb.shrink_textures(data))[0]["asset"]["version"] == "2.0"
