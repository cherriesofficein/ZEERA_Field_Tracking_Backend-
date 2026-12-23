"""CPU-only face detection, matching and passive presentation-attack checks."""
import hashlib
import os
from pathlib import Path
import urllib.request

import cv2
import numpy as np
import onnxruntime as ort

# Public model artifacts. Each download is verified against its expected SHA-256.
MODELS = {
    "yunet.onnx": (
        "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
        "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    ),
    "sface.onnx": (
        "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx",
        "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79",
    ),
    "minifas_v2.onnx": (
        "https://github.com/yakhyo/face-anti-spoofing/releases/download/weights/MiniFASNetV2.onnx",
        "b32929adc2d9c34b9486f8c4c7bc97c1b69bc0ea9befefc380e4faae4e463907",
    ),
    "minifas_v1se.onnx": (
        "https://github.com/yakhyo/face-anti-spoofing/releases/download/weights/MiniFASNetV1SE.onnx",
        "ebab7f90c7833fbccd46d3a555410e78d969db5438e169b6524be444862b3676",
    ),
}
MODEL_DIR = Path(os.environ.get("FACE_MODEL_DIR", str(Path.home() / ".zeera-face-models")))
MATCH_THRESHOLD = 0.50
SPOOF_THRESHOLD = 0.90


def sha256_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def model_path(name):
    url, expected = MODELS[name]
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    path = MODEL_DIR / name
    if path.is_file() and sha256_file(path) == expected:
        return str(path)
    temporary = path.with_suffix(".download")
    try:
        total = 0
        with urllib.request.urlopen(url, timeout=60) as source, temporary.open("wb") as dest:
            while chunk := source.read(65536):
                total += len(chunk)
                if total > 60 * 1024 * 1024:
                    raise RuntimeError("Model exceeds expected size limit")
                dest.write(chunk)
        if sha256_file(temporary) != expected:
            raise RuntimeError("Model integrity verification failed")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)
    return str(path)


class FaceEngine:
    def __init__(self):
        cv2.setNumThreads(1)
        self.detector = cv2.FaceDetectorYN.create(
            model_path("yunet.onnx"), "", (320, 320), 0.85, 0.3, 100
        )
        self.recognizer = cv2.FaceRecognizerSF.create(model_path("sface.onnx"), "")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        options.enable_cpu_mem_arena = False
        self.spoof_models = [
            (ort.InferenceSession(model_path(name), sess_options=options,
                                  providers=["CPUExecutionProvider"]), scale)
            for name, scale in (("minifas_v2.onnx", 2.7), ("minifas_v1se.onnx", 4.0))
        ]

    def detect_one(self, image):
        height, width = image.shape[:2]
        self.detector.setInputSize((width, height))
        _, faces = self.detector.detect(image)
        if faces is None or len(faces) != 1:
            return None
        face = faces[0]
        if not np.isfinite(face).all() or min(face[2:4]) < 100:
            return None
        return face

    @staticmethod
    def spoof_crop(image, face, scale):
        height, width = image.shape[:2]
        x, y, w, h = (float(v) for v in face[:4])
        if w <= 0 or h <= 0:
            raise ValueError("Invalid face box")
        scale = min(scale, (width - 1) / w, (height - 1) / h)
        crop_w = max(1, min(width, int(round(w * scale))))
        crop_h = max(1, min(height, int(round(h * scale))))
        left = max(0, min(width - crop_w, int(round(x + w / 2 - crop_w / 2))))
        top = max(0, min(height - crop_h, int(round(y + h / 2 - crop_h / 2))))
        crop = image[top:top + crop_h, left:left + crop_w]
        resized = cv2.resize(crop, (80, 80), interpolation=cv2.INTER_LINEAR)
        # The selected ONNX exports expect raw BGR float32 values in [0,255].
        return np.ascontiguousarray(resized.transpose(2, 0, 1)[None], dtype=np.float32)

    def is_live(self, image, face):
        for model, scale in self.spoof_models:
            tensor = self.spoof_crop(image, face, scale)
            logits = np.asarray(model.run(None, {model.get_inputs()[0].name: tensor})[0]).reshape(-1)
            if logits.shape != (3,) or not np.isfinite(logits).all():
                raise RuntimeError("Unexpected anti-spoofing output")
            probabilities = np.exp(logits - logits.max())
            probabilities /= probabilities.sum()
            # Original MiniFASNet labels: class 1 is real, classes 0 and 2 are spoof.
            if int(np.argmax(probabilities)) != 1 or float(probabilities[1]) < SPOOF_THRESHOLD:
                return False
        return True

    def matches(self, reference, reference_face, selfie, selfie_face):
        first = self.recognizer.feature(self.recognizer.alignCrop(reference, reference_face))
        second = self.recognizer.feature(self.recognizer.alignCrop(selfie, selfie_face))
        similarity = float(self.recognizer.match(first, second, cv2.FaceRecognizerSF_FR_COSINE))
        return bool(np.isfinite(similarity) and similarity >= MATCH_THRESHOLD)
