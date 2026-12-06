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


# --- choosing the avatar, and the selfie suggestion ---------------------------------------------------

def test_three_styles_and_none_is_preselected_as_female():
    assert [b["label"] for b in catalog.BASES] == ["Féminin", "Masculin", "Neutre"]
    assert catalog.DEFAULT["base"] == "mpfb_n1"  # what is shown before a choice; never saved without one
    assert Phone().client.get("/api/v1/avatar/catalog").status_code in (200, 401)


def test_a_new_account_has_no_avatar_until_the_person_chooses(parent):
    me = parent.get("/avatar").json()
    assert me["saved"] is False and me["base"] == "mpfb_n1"
    saved = parent.put("/avatar", {**CHOICE, "base": "mpfb_m1", "method": "selfie"}).json()
    assert saved["base"] == "mpfb_m1" and saved["saved"] is True
    from avatar.models import AvatarProfile
    assert AvatarProfile.objects.get().method == "selfie"
    assert parent.put("/avatar", {**CHOICE, "method": "magic"}).status_code == 400


def test_the_catalogue_offers_swatches_as_they_look_on_the_avatar():
    skins = {s["id"]: s for s in catalog.catalog()["skin"]}
    assert skins["s0"]["gain"] > 1 and "gain" not in skins["s2"]
    lightness = [sum(int(skins[i]["swatch"][k:k + 2], 16) for k in (1, 3, 5)) for i in ("s0", "s1", "s3", "s6")]
    assert lightness == sorted(lightness, reverse=True)


def test_hair_colours_are_read_by_lightness_and_tint():
    from avatar import traits
    assert traits.hair_class((20, 18, 18)) == "h_black"
    assert traits.hair_class((70, 55, 45)) == "h_dark"
    assert traits.hair_class((150, 100, 60)) == "h_natural"
    assert traits.hair_class((170, 80, 45)) == "h_auburn"
    assert traits.hair_class((200, 200, 205)) == "h_grey"


def test_skin_is_matched_to_the_closest_rendered_tone():
    from avatar import traits
    for ident, colour in catalog.SKINS:
        shown = traits.tinted(catalog.SKIN_TEXTURE, colour, catalog.SKIN_GAIN.get(ident, 1.0))
        assert traits.nearest(shown, traits.SKIN_BASE, catalog.SKINS)[0] == ident


def test_selfie_needs_an_adult_and_the_face_consent(parent, teen):
    photo = "data:image/jpeg;base64,/9j/4AAQ"
    assert teen.post("/avatar/from-selfie", {"image": photo, "base": "mpfb_f1"}).status_code == 403
    refused = parent.post("/avatar/from-selfie", {"image": photo, "base": "mpfb_f1"})
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "consent_required"
    assert parent.post("/avatar/from-selfie", {"image": photo, "base": "elf"}).status_code == 400
