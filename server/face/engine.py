"""Server-side face analysis with pretrained models. Images stay in memory and are never saved.

  detection      YuNet            (OpenCV Zoo, MIT)
  1:1 matching   SFace            (OpenCV Zoo, Apache-2.0)
  landmarks,     MediaPipe Face Landmarker (Apache-2.0). Its model card puts identity
  expressions      recognition out of scope, so it is never used to recognise anyone.
  anti-spoofing  MiniFAS ONNX     (facenox/face-antispoof-onnx, Apache-2.0)
"""
import atexit
import base64
import binascii
import io
import math
import threading
from dataclasses import dataclass, field

import cv2
import numpy as np
from django.conf import settings
from PIL import Image, ImageOps, UnidentifiedImageError

from common.errors import ApiError, invalid

MAX_BYTES = 1_500_000
MAX_SIDE = 960
REQUIRED = ["face_detection_yunet_2023mar.onnx", "face_recognition_sface_2021dec.onnx",
            "face_landmarker.task", "antispoof_minifas_128.onnx"]


@dataclass
class FaceFrame:
    faces: int
    yaw: float = 0.0
    pitch: float = 0.0
    roll: float = 0.0
    face_ratio: float = 0.0  # face width / image width
    brightness: float = 0.0
    blendshapes: dict = field(default_factory=dict)
    embedding: np.ndarray | None = None
    spoof_margin: float = 0.0  # real logit minus spoof logit; >= 0 means "looks real"
    landmarks: np.ndarray | None = None  # 478 x 2, normalised to the image (iris points included)


def decode_image(data_b64):
    """Base64 JPEG/PNG -> upright RGB array, bounded in size."""
    try:
        raw = base64.b64decode(data_b64.split(",", 1)[-1], validate=True)
    except (binascii.Error, ValueError, AttributeError):
        raise invalid("Image illisible.", "image")
    if not raw or len(raw) > MAX_BYTES:
        raise invalid("Image vide ou trop lourde.", "image")
    try:
        with Image.open(io.BytesIO(raw)) as picture:
            if picture.format not in ("JPEG", "PNG") or picture.width * picture.height > 16_000_000:
                raise invalid("Format d'image non pris en charge.", "image")
            upright = ImageOps.exif_transpose(picture).convert("RGB")
    except (UnidentifiedImageError, OSError):
        raise invalid("Image illisible.", "image")
    upright.thumbnail((MAX_SIDE, MAX_SIDE))
    return np.asarray(upright).copy()


def euler_degrees(matrix):
    """Yaw, pitch, roll from MediaPipe's 4x4 facial transformation matrix."""
    r = np.asarray(matrix)[:3, :3]
    r = r / np.linalg.norm(r, axis=0)  # remove the scale
    yaw = math.degrees(math.atan2(r[0, 2], r[2, 2]))
    pitch = math.degrees(math.asin(max(-1.0, min(1.0, -r[1, 2]))))
    roll = math.degrees(math.atan2(r[1, 0], r[1, 1]))
    return yaw, pitch, roll


def _square_crop(rgb, x, y, w, h, factor=1.5):
    """Same crop as the anti-spoof project: square, expanded, reflected at the edges."""
    side = int(max(w, h) * factor)
    left, top = int(x + w / 2 - side / 2), int(y + h / 2 - side / 2)
    height, width = rgb.shape[:2]
    part = rgb[max(0, top):min(height, top + side), max(0, left):min(width, left + side)]
    return cv2.copyMakeBorder(part, max(0, -top), max(0, top + side - height),
                              max(0, -left), max(0, left + side - width), cv2.BORDER_REFLECT_101)


class Engine:
    def __init__(self, folder):
        import mediapipe as mp
        import onnxruntime as ort

        missing = [name for name in REQUIRED if not (folder / name).exists()]
        if missing:
            raise ApiError("face_unavailable", "Modèles absents. Lancez : manage.py fetch_face_models.", 503)
        self.mp = mp
        self.detector = cv2.FaceDetectorYN.create(str(folder / REQUIRED[0]), "", (320, 320), score_threshold=0.8)
        self.recognizer = cv2.FaceRecognizerSF.create(str(folder / REQUIRED[1]), "")
        vision = mp.tasks.vision
        self.landmarker = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_buffer=(folder / REQUIRED[2]).read_bytes()),
            num_faces=2, output_face_blendshapes=True, output_facial_transformation_matrixes=True))
        self.spoof = ort.InferenceSession(str(folder / REQUIRED[3]), providers=["CPUExecutionProvider"])
        self.spoof_input = self.spoof.get_inputs()[0].name

    def detect(self, bgr):
        self.detector.setInputSize((bgr.shape[1], bgr.shape[0]))
        _, faces = self.detector.detect(bgr)
        return [] if faces is None else list(faces)

    def analyse(self, rgb, *, identity=True):
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        mesh = self.landmarker.detect(self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=rgb))
        faces = self.detect(bgr)
        count = max(len(faces), len(mesh.face_landmarks))
        if count != 1 or not faces or not mesh.face_landmarks:
            # "1 detector only" is reported as no usable face.
            return FaceFrame(faces=count if count != 1 else 0)
        face = faces[0]
        x, y, w, h = (float(v) for v in face[:4])
        yaw, pitch, roll = euler_degrees(mesh.facial_transformation_matrixes[0])
        frame = FaceFrame(
            faces=1, yaw=yaw, pitch=pitch, roll=roll, face_ratio=w / rgb.shape[1],
            brightness=float(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).mean()),
            blendshapes={c.category_name: round(float(c.score), 4) for c in mesh.face_blendshapes[0]},
            landmarks=np.array([[p.x, p.y] for p in mesh.face_landmarks[0]], dtype=np.float32))
        if identity:
            vector = self.recognizer.feature(self.recognizer.alignCrop(bgr, face)).flatten().astype(np.float32)
            frame.embedding = vector / np.linalg.norm(vector)
            crop = cv2.resize(_square_crop(rgb, x, y, w, h), (128, 128), interpolation=cv2.INTER_AREA)
            tensor = crop.transpose(2, 0, 1)[None].astype(np.float32) / 255.0
            real, fake = self.spoof.run(None, {self.spoof_input: tensor})[0][0]
            frame.spoof_margin = float(real - fake)
        return frame


_engine = None
_lock = threading.Lock()


def analyse(rgb, *, identity=True):
    global _engine
    with _lock:  # the native models are not assumed to be thread safe
        if _engine is None:
            _engine = Engine(settings.FACE_MODEL_DIR)
            atexit.register(_engine.landmarker.close)  # close while the interpreter is still intact
        return _engine.analyse(rgb, identity=identity)
