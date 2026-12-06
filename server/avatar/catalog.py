"""The only appearance values the app may choose. No free colours or URLs from the client."""
from avatar.colour import hex_of, tinted

# Three styles share one rigged model: they differ by the hair they show (ponytail, a short crop, a softer short cut). A different body mesh needs a
# Blender/MPFB export, which this build does not have. Nothing is preselected: the person chooses, and a
# face is never used to guess which one (see avatar.traits).
BASES = [
    {"id": "mpfb_f1", "label": "Féminin", "file": "mpfb_f1.glb", "lite": "mpfb_f1_lite.glb", "body": "F",
     "hairstyle": "ponytail"},
    {"id": "mpfb_m1", "label": "Masculin", "file": "mpfb_f1.glb", "lite": "mpfb_f1_lite.glb", "body": "M",
     "hairstyle": "short", "cut": "crop"},
    {"id": "mpfb_n1", "label": "Neutre", "file": "mpfb_f1.glb", "lite": "mpfb_f1_lite.glb", "body": "F",
     "hairstyle": "short", "cut": "soft"},
]

# Tints multiply the model's own textures; "s0" also brightens them, so fair skin can be shown.
SKINS = [("s0", "#FFFFFF"), ("s1", "#FFFFFF"), ("s2", "#F3DCC8"), ("s3", "#E0BC9B"), ("s4", "#C29670"),
         ("s5", "#9C6F50"), ("s6", "#74503A")]
SKIN_GAIN = {"s0": 1.25}
HAIR = [("h_natural", "#FFFFFF"), ("h_dark", "#5A4A42"), ("h_black", "#25201E"), ("h_auburn", "#C0603E"),
        ("h_blue", "#4A6FB0"), ("h_grey", "#B9BEC6")]
EYES = [("e_natural", "#FFFFFF"), ("e_deep", "#8A6B58"), ("e_green", "#8FD08A"), ("e_blue", "#86B8FF"),
        ("e_grey", "#C5CCD6")]
OUTFITS = [("o_natural", "#FFFFFF"), ("o_navy", "#31578A"), ("o_teal", "#4FD1C5"), ("o_saffron", "#F2A93B"),
           ("o_coral", "#E58A83"), ("o_charcoal", "#555B66")]
GLASSES = ["none", "round", "square"]

# What a person who has not chosen yet is shown. It is never saved without an explicit choice.
DEFAULT = {"base": "mpfb_n1", "skin": "s2", "hair": "h_natural", "eyes": "e_natural",
           "outfit": "o_navy", "glasses": "none"}

# Average colour of the model's own textures, to show swatches as they will look on the avatar.
SKIN_TEXTURE, HAIR_TEXTURE = (204, 153, 126), (84, 55, 39)

ALLOWED = {
    "base": [b["id"] for b in BASES], "skin": [i for i, _ in SKINS], "hair": [i for i, _ in HAIR],
    "eyes": [i for i, _ in EYES], "outfit": [i for i, _ in OUTFITS], "glasses": GLASSES,
}


def catalog():
    def colours(pairs, texture=None, gains=None):
        rows = []
        for ident, colour in pairs:
            row = {"id": ident, "color": colour}
            if (gains or {}).get(ident):
                row["gain"] = gains[ident]
            if texture:
                row["swatch"] = hex_of(tinted(texture, colour, (gains or {}).get(ident, 1.0)))
            rows.append(row)
        return rows

    return {"bases": BASES, "skin": colours(SKINS, SKIN_TEXTURE, SKIN_GAIN), "hair": colours(HAIR, HAIR_TEXTURE),
            "eyes": colours(EYES), "outfit": colours(OUTFITS), "glasses": GLASSES, "default": DEFAULT}
