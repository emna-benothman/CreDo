"""Colour arithmetic shared by the catalogue and the selfie reading. Pure numpy."""
import numpy as np


def linear(c):
    c = np.asarray(c, dtype=np.float64) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb(c):
    c = np.clip(c, 0, 1)
    return 255.0 * np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def tinted(base, tint_hex, gain=1.0):
    """The colour a tint gives on the model's own texture: the renderer multiplies in linear light."""
    tint = [int(tint_hex[i:i + 2], 16) for i in (1, 3, 5)]
    return srgb(linear(base) * linear(tint) * gain)


def hex_of(rgb):
    r, g, b = (int(round(float(v))) for v in np.clip(rgb, 0, 255))
    return f"#{r:02X}{g:02X}{b:02X}"
