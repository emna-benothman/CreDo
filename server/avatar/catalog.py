"""The only appearance values the app may choose. No free colours or URLs from the client."""

BASES = [{"id": "mpfb_f1", "label": "Modèle féminin", "file": "mpfb_f1.glb", "lite": "mpfb_f1_lite.glb", "body": "F"}]

# Tints multiply the model's own textures, so they can only darken them.
SKINS = [("s1", "#FFFFFF"), ("s2", "#F3DCC8"), ("s3", "#E0BC9B"), ("s4", "#C29670"),
         ("s5", "#9C6F50"), ("s6", "#74503A")]
HAIR = [("h_natural", "#FFFFFF"), ("h_dark", "#5A4A42"), ("h_black", "#25201E"), ("h_auburn", "#C0603E"),
        ("h_blue", "#4A6FB0"), ("h_grey", "#B9BEC6")]
EYES = [("e_natural", "#FFFFFF"), ("e_deep", "#8A6B58"), ("e_green", "#8FD08A"), ("e_blue", "#86B8FF"),
        ("e_grey", "#C5CCD6")]
OUTFITS = [("o_natural", "#FFFFFF"), ("o_navy", "#31578A"), ("o_teal", "#4FD1C5"), ("o_saffron", "#F2A93B"),
           ("o_coral", "#E58A83"), ("o_charcoal", "#555B66")]
GLASSES = ["none", "round", "square"]

DEFAULT = {"base": "mpfb_f1", "skin": "s2", "hair": "h_natural", "eyes": "e_natural",
           "outfit": "o_navy", "glasses": "none"}

ALLOWED = {
    "base": [b["id"] for b in BASES], "skin": [i for i, _ in SKINS], "hair": [i for i, _ in HAIR],
    "eyes": [i for i, _ in EYES], "outfit": [i for i, _ in OUTFITS], "glasses": GLASSES,
}


def catalog():
    def colours(pairs):
        return [{"id": i, "color": c} for i, c in pairs]

    return {"bases": BASES, "skin": colours(SKINS), "hair": colours(HAIR), "eyes": colours(EYES),
            "outfit": colours(OUTFITS), "glasses": GLASSES, "default": DEFAULT}
