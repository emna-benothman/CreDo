"""Download the pretrained face models, pinned and checksum-verified. Nothing is trained here."""
import hashlib
import urllib.request

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

ZOO = "https://github.com/opencv/opencv_zoo/raw/48b10fa505aeb51fbd127fc60a5c660040e823b7/models"
SPOOF = "https://raw.githubusercontent.com/facenox/face-antispoof-onnx/2f8dd93dd0fd9d120f08e83d9020719f67ffdb68"
MODELS = {
    # file: (url, sha256, licence)
    "face_detection_yunet_2023mar.onnx": (
        f"{ZOO}/face_detection_yunet/face_detection_yunet_2023mar.onnx",
        "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4", "MIT"),
    "face_recognition_sface_2021dec.onnx": (
        f"{ZOO}/face_recognition_sface/face_recognition_sface_2021dec.onnx",
        "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79", "Apache-2.0"),
    "face_landmarker.task": (
        "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
        "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff", "Apache-2.0 (model card)"),
    "antispoof_minifas_128.onnx": (
        f"{SPOOF}/models/best_model_quantized.onnx",
        "fde20585635cae62ed1d41796f76b6f8bc4b92cd91ec1cf0f1bc6485d2d587a9",
        "Apache-2.0; trained on CelebA-Spoof (research dataset): prototype use only"),
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class Command(BaseCommand):
    help = "Download and verify the face models."

    def handle(self, *args, **options):
        folder = settings.FACE_MODEL_DIR
        folder.mkdir(parents=True, exist_ok=True)
        for name, (url, expected, licence) in MODELS.items():
            path = folder / name
            if not path.exists() or digest(path) != expected:
                self.stdout.write(f"Downloading {name}...")
                urllib.request.urlretrieve(url, path)
            if digest(path) != expected:
                path.unlink()
                raise CommandError(f"Checksum mismatch for {name}. File removed.")
            self.stdout.write(f"  ok  {name}  [{licence}]")
