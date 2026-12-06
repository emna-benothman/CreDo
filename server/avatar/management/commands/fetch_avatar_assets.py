"""Download the pinned 3D libraries and the CC0 sample avatar, then shrink its textures.

Everything is served by our own backend: the phone never loads code from a CDN.
"""
import base64
import gzip
import hashlib
import io
import json
import tarfile
import urllib.request
from pathlib import PurePosixPath

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from avatar import glb

NPM = [  # name, version, folders to keep
    ("three", "0.186.1", ("build/", "examples/jsm/")),
    ("@met4citizen/talkinghead", "1.8.2", ("modules/",)),
    # Only its audio-to-viseme model and code are used; our own avatar stays on screen.
    ("@interviewflowai/talking-avatar", "0.3.0", ("dist/TalkingAvatar-", "dist/viseme-model.bin")),
]
# The package does not export its lip sync internals, so the pinned, checksum-verified
# bundle gets one export line. Minified name -> the name we use. Verified for 0.3.0 only.
LIPSYNC_EXPORTS = {"ke": "parseVisemeModel", "I": "VisemeDetector", "X": "buildSegments", "q": "mouthAt"}
AVATAR_URL = ("https://raw.githubusercontent.com/met4citizen/TalkingHead/"
              "1563de184c19b310de4b636664d5835e2c74dbba/avatars/mpfb.glb")


def fetch(url):
    with urllib.request.urlopen(url, timeout=180) as response:
        return response.read()


class Command(BaseCommand):
    help = "Fetch three.js, TalkingHead and the sample avatar."

    def expose_lipsync(self, vendor):
        folder = vendor / "talking-avatar" / "dist"
        bundle = next(folder.glob("TalkingAvatar-*.js"))
        code = bundle.read_text(encoding="utf-8")
        expected = ["function ke(", "class I {", "function X(", "function q(", "new DataView(", "this.onViseme"]
        missing = [piece for piece in expected if piece not in code]
        if missing:
            raise CommandError(f"The lip sync bundle is not the one this was written for: {missing}")
        line = ", ".join(f"{short} as {name}" for short, name in LIPSYNC_EXPORTS.items())
        (folder / "lipsync.js").write_text(f"{code}\nexport {{ {line} }};\n", encoding="utf-8", newline="\n")

    def precompress(self, vendor):
        """Write .gz siblings once, so the phone downloads less over Wi-Fi or the tunnel."""
        for path in vendor.rglob("*"):
            if path.suffix in (".glb", ".js", ".mjs", ".bin"):
                packed = path.with_name(path.name + ".gz")
                if not packed.exists() or packed.stat().st_mtime < path.stat().st_mtime:
                    packed.write_bytes(gzip.compress(path.read_bytes(), 6))

    def handle(self, *args, **options):
        vendor = settings.AVATAR_VENDOR_DIR
        for name, version, keep in NPM:
            target = vendor / name.split("/")[-1]
            marker = target / f".version-{version}"
            if marker.exists():
                self.stdout.write(f"  ok  {name} {version}")
                continue
            meta = json.loads(fetch(f"https://registry.npmjs.org/{name.replace('/', '%2F')}/{version}"))
            archive = fetch(meta["dist"]["tarball"])
            expected = meta["dist"]["integrity"].removeprefix("sha512-")
            if base64.b64encode(hashlib.sha512(archive).digest()).decode() != expected:
                raise CommandError(f"Integrity check failed for {name}")
            with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
                for member in tar.getmembers():
                    path = PurePosixPath(member.name)
                    relative = str(PurePosixPath(*path.parts[1:]))
                    if (member.isfile() and ".." not in path.parts
                            and (relative.startswith(keep) or relative.lower().startswith("license"))):
                        output = target / relative
                        output.parent.mkdir(parents=True, exist_ok=True)
                        output.write_bytes(tar.extractfile(member).read())
            marker.write_text("")
            self.stdout.write(f"  got {name} {version}")

        folder = vendor / "avatars"
        folder.mkdir(parents=True, exist_ok=True)
        final = folder / "mpfb_f1.glb"
        if not final.exists():
            self.stdout.write("Downloading the sample avatar (about 37 MB)...")
            original = fetch(AVATAR_URL)
            textured = glb.shrink_textures(original)
            smaller = glb.drop_morph_normals(textured)
            final.write_bytes(smaller)
            self.stdout.write(f"  model: {len(original) / 1e6:.1f} MB -> textures {len(textured) / 1e6:.1f} MB"
                              f" -> without expression normals {len(smaller) / 1e6:.1f} MB")
        lite = folder / "mpfb_f1_lite.glb"
        if not lite.exists():
            lite.write_bytes(glb.shrink_textures(final.read_bytes(), 512, 82))
            self.stdout.write(f"  phone model: {lite.stat().st_size / 1e6:.1f} MB")
        self.expose_lipsync(vendor)
        self.precompress(vendor)
        report = glb.inspect(final.read_bytes())
        self.stdout.write(f"  avatar: {report['bytes'] / 1e6:.1f} MB, rigged={report['rigged']}, "
                          f"arkit={report['arkit_ok']}, visemes={report['visemes']}/14")
