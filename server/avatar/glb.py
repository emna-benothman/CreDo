"""Minimal GLB reading and texture shrinking (our own code, Pillow only)."""
import io
import json
import struct

from PIL import Image

ARKIT_SAMPLE = {"jawOpen", "eyeBlinkLeft", "eyeBlinkRight", "mouthSmileLeft", "mouthSmileRight", "browInnerUp"}
VISEMES = {f"viseme_{v}" for v in ["PP", "FF", "TH", "DD", "kk", "CH", "SS", "nn", "RR", "aa", "E", "I", "O", "U"]}


def read(data):
    magic, version, length = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF" or version != 2 or length != len(data):
        raise ValueError("not a complete GLB 2.0 file")
    json_length, kind = struct.unpack_from("<I4s", data, 12)
    if kind != b"JSON":
        raise ValueError("missing JSON chunk")
    document = json.loads(data[20:20 + json_length])
    offset = 20 + json_length
    binary_length, kind = struct.unpack_from("<I4s", data, offset)
    if kind != b"BIN\x00":
        raise ValueError("missing binary chunk")
    return document, data[offset + 8:offset + 8 + binary_length]


def write(document, binary):
    text = json.dumps(document, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    binary += b"\x00" * (-len(binary) % 4)
    total = 12 + 8 + len(text) + 8 + len(binary)
    return b"".join([struct.pack("<4sII", b"glTF", 2, total), struct.pack("<I4s", len(text), b"JSON"), text,
                     struct.pack("<I4s", len(binary), b"BIN\x00"), binary])


def inspect(data):
    document, _ = read(data)
    morphs = set()
    for mesh in document.get("meshes", []):
        morphs |= set((mesh.get("extras") or {}).get("targetNames") or [])
    return {"bytes": len(data), "meshes": [m.get("name") for m in document.get("meshes", [])],
            "arkit_ok": ARKIT_SAMPLE <= morphs, "visemes": len(VISEMES & morphs),
            "rigged": bool(document.get("skins"))}


def shrink_textures(data, max_side=1024, quality=88):
    """Resize embedded textures; opaque ones become JPEG, transparent ones stay PNG."""
    document, binary = read(data)
    views = document["bufferViews"]
    replaced = {}
    for image in document.get("images", []):
        index = image.get("bufferView")
        if index is None:
            continue
        view = views[index]
        start = view.get("byteOffset", 0)
        picture = Image.open(io.BytesIO(binary[start:start + view["byteLength"]]))
        picture.load()
        picture.thumbnail((max_side, max_side), Image.LANCZOS)
        out = io.BytesIO()
        transparent = "A" in picture.mode and picture.getchannel("A").getextrema()[0] < 250
        if transparent or picture.mode == "P":
            picture.convert("RGBA").save(out, "PNG", optimize=True)
            image["mimeType"] = "image/png"
        else:
            picture.convert("RGB").save(out, "JPEG", quality=quality, optimize=True)
            image["mimeType"] = "image/jpeg"
        replaced[index] = out.getvalue()

    pieces, offset = [], 0
    for index, view in enumerate(views):
        start = view.get("byteOffset", 0)
        chunk = replaced.get(index, binary[start:start + view["byteLength"]])
        padding = -offset % 4
        pieces.append(b"\x00" * padding)
        offset += padding
        view["byteOffset"], view["byteLength"] = offset, len(chunk)
        pieces.append(chunk)
        offset += len(chunk)
    packed = b"".join(pieces)
    document["buffers"] = [{"byteLength": len(packed)}]
    return write(document, packed)


def drop_morph_normals(data):
    """Remove the per-expression normal deltas, keeping every expression itself.

    Shading on a deformed face becomes very slightly less exact; the file shrinks a lot.
    """
    document, binary = read(data)
    accessors, views = document["accessors"], document["bufferViews"]
    for mesh in document.get("meshes", []):
        for primitive in mesh["primitives"]:
            for target in primitive.get("targets", []):
                target.pop("NORMAL", None)
                target.pop("TANGENT", None)

    def holders_of(accessor):
        found = [accessor] if "bufferView" in accessor else []
        if "sparse" in accessor:
            found += [accessor["sparse"]["indices"], accessor["sparse"]["values"]]
        return found

    # Keep only the accessors something still refers to, then only their buffer views.
    references = []  # (container, key) pairs holding an accessor index
    for mesh in document.get("meshes", []):
        for primitive in mesh["primitives"]:
            references += [(primitive["attributes"], k) for k in primitive["attributes"]]
            if "indices" in primitive:
                references.append((primitive, "indices"))
            for target in primitive.get("targets", []):
                references += [(target, k) for k in target]
    for skin in document.get("skins", []):
        if "inverseBindMatrices" in skin:
            references.append((skin, "inverseBindMatrices"))
    for animation in document.get("animations", []):
        for sampler in animation["samplers"]:
            references += [(sampler, "input"), (sampler, "output")]
    kept_accessors = sorted({container[key] for container, key in references})
    new_index = {old: new for new, old in enumerate(kept_accessors)}
    for container, key in references:
        container[key] = new_index[container[key]]
    document["accessors"] = accessors = [accessors[i] for i in kept_accessors]

    holders = [h for a in accessors for h in holders_of(a)]
    holders += [i for i in document.get("images", []) if "bufferView" in i]
    used = sorted({h["bufferView"] for h in holders})
    renumber = {old: new for new, old in enumerate(used)}
    for holder in holders:
        holder["bufferView"] = renumber[holder["bufferView"]]
    pieces, offset, kept = [], 0, []
    for old in used:
        view = views[old]
        start = view.get("byteOffset", 0)
        chunk = binary[start:start + view["byteLength"]]
        padding = -offset % 4
        pieces.append(bytes(padding))
        offset += padding
        view["byteOffset"] = offset
        pieces.append(chunk)
        offset += len(chunk)
        kept.append(view)
    packed = b"".join(pieces)
    document["bufferViews"], document["buffers"] = kept, [{"byteLength": len(packed)}]
    return write(document, packed)
