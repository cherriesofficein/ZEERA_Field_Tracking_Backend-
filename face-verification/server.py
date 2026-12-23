import hashlib
import hmac
import io
import logging
import os
import re
import threading

import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError
from flask import Flask, jsonify, request
DeepFace = None
from waitress import serve

MAX_IMAGE_BYTES = 15 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 12_000_000
KEY = os.environ.get("FACE_SERVICE_KEY", "")
if len(KEY) < 32:
    raise RuntimeError("FACE_SERVICE_KEY must be configured")
MODEL = "Facenet512"
DETECTOR = "opencv"
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 2 * MAX_IMAGE_BYTES + 65536
inference_lock = threading.Lock()
model_ready = threading.Event()
model_failed = threading.Event()


def load_models():
    global DeepFace
    print("Loading face verification models...", flush=True)
    try:
        from deepface import DeepFace as engine
        engine.build_model(MODEL)
        engine.build_model(DETECTOR, task="face_detector")
        engine.build_model("Fasnet", task="spoofing")
        DeepFace = engine
        model_ready.set()
        print("Face verification models ready", flush=True)
    except Exception as error:
        model_failed.set()
        print("Face model startup failed: " + type(error).__name__, flush=True)
logging.getLogger("waitress").setLevel(logging.WARNING)


def decode_image(upload):
    if upload is None:
        raise ValueError("Missing image")
    raw = upload.stream.read(MAX_IMAGE_BYTES + 1)
    if not raw or len(raw) > MAX_IMAGE_BYTES:
        raise ValueError("Image size invalid")
    with Image.open(io.BytesIO(raw)) as image:
        if image.format not in ("JPEG", "PNG") or image.width * image.height > Image.MAX_IMAGE_PIXELS:
            raise ValueError("Image format or dimensions invalid")
        image = ImageOps.exif_transpose(image).convert("RGB")
        if min(image.size) < 320:
            raise ValueError("Image resolution too small")
        pixels = np.array(image)
    fingerprint = hashlib.sha256(pixels.tobytes()).hexdigest()
    return pixels[:, :, ::-1].copy(), fingerprint


def reject():
    return jsonify(verified=False, code="FACE_VERIFICATION_FAILED"), 200


@app.get("/health")
def health():
    if model_ready.is_set():
        return jsonify(status="ok")
    return jsonify(status="failed" if model_failed.is_set() else "starting")


@app.get("/ready")
def ready():
    if not hmac.compare_digest(request.headers.get("Authorization", ""), "Bearer " + KEY):
        return jsonify(code="UNAUTHORIZED"), 401
    if not model_ready.is_set():
        return jsonify(status="failed" if model_failed.is_set() else "starting"), 503
    return jsonify(status="ok")


@app.post("/verify")
def verify():
    supplied = request.headers.get("Authorization", "")
    if not hmac.compare_digest(supplied, "Bearer " + KEY):
        return jsonify(code="UNAUTHORIZED"), 401
    if not model_ready.is_set():
        return jsonify(code="VERIFICATION_UNAVAILABLE"), 503
    request_id = request.headers.get("X-Request-ID", "")
    if not re.fullmatch(r"[a-f0-9-]{36}", request_id):
        request_id = "unknown"
    if not inference_lock.acquire(blocking=False):
        print("Face verification busy request_id=" + request_id, flush=True)
        return jsonify(code="VERIFICATION_BUSY"), 503
    try:
        try:
            print("Face verification decoding request_id=" + request_id, flush=True)
            reference, reference_hash = decode_image(request.files.get("reference"))
            capture, capture_hash = decode_image(request.files.get("selfie"))
        except (ValueError, OSError, UnidentifiedImageError, Image.DecompressionBombError):
            return reject()
        if reference_hash == capture_hash:
            return reject()
        try:
            print("Face verification detecting request_id=" + request_id, flush=True)
            reference_faces = DeepFace.extract_faces(
                reference, detector_backend=DETECTOR, enforce_detection=True
            )
            live_faces = DeepFace.extract_faces(
                capture, detector_backend=DETECTOR, enforce_detection=True,
                anti_spoofing=True
            )
        except ValueError:
            return reject()
        if len(reference_faces) != 1 or len(live_faces) != 1:
            return reject()
        face = live_faces[0]
        area = face.get("facial_area", {})
        if face.get("is_real") != True or min(area.get("w", 0), area.get("h", 0)) < 100:
            return reject()
        print("Face verification matching request_id=" + request_id, flush=True)
        result = DeepFace.verify(
            img1_path=reference, img2_path=capture, model_name=MODEL,
            detector_backend=DETECTOR, distance_metric="cosine",
            enforce_detection=True
        )
        if result.get("verified") != True:
            return reject()
        print("Face verification completed request_id=" + request_id, flush=True)
        return jsonify(verified=True, capture_digest=capture_hash)
    except Exception as error:
        app.logger.error("Verification failed: request_id=%s type=%s", request_id, type(error).__name__)
        return jsonify(code="VERIFICATION_UNAVAILABLE"), 503
    finally:
        inference_lock.release()


if __name__ == "__main__":
    # Bind the HTTP port while weights initialize; readiness is checked separately.
    threading.Thread(target=load_models, daemon=True).start()
    serve(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8000")), threads=2)


