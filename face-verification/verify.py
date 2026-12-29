"""Verify identity, requested head turns and presentation in memory."""

import base64
from pathlib import Path
import sys

import cv2
import numpy as np


RUNTIME = Path(__file__).resolve().parent / '.runtime'
# OpenCV's SFace cosine threshold for the full-precision model.
MATCH_THRESHOLD = 0.363
MAX_DETECTION_DIMENSION = 640


def decode_photo(encoded):
    if not encoded:
        return None
    try:
        return cv2.imdecode(np.frombuffer(encoded, dtype=np.uint8), cv2.IMREAD_COLOR)
    except cv2.error:
        return None


def find_faces(detector, photo):
    height, width = photo.shape[:2]
    if max(height, width) > MAX_DETECTION_DIMENSION:
        scale = MAX_DETECTION_DIMENSION / max(height, width)
        photo = cv2.resize(photo, (max(1, round(width * scale)), max(1, round(height * scale))),
                           interpolation=cv2.INTER_AREA)
    detector.setInputSize((photo.shape[1], photo.shape[0]))
    _, faces = detector.detect(photo)
    return photo, faces if faces is not None else []


def nose_offset(face):
    # Project onto the eye line so tilting or translating a photo isn't a turn.
    eye_a, eye_b, nose = face[4:10].reshape(3, 2)
    axis = eye_b - eye_a
    span_sq = axis @ axis
    if span_sq < 25 ** 2:
        return float('nan')
    return float((nose - (eye_a + eye_b) / 2) @ axis / span_sq)


def follows_prompt(offsets, first_turn):
    center, first, second = offsets
    # Raw camera frames are unmirrored. The user's left is image right.
    if first_turn == 'RIGHT':
        first, second = second, first
    elif first_turn != 'LEFT':
        return False
    return (np.isfinite(offsets).all() and abs(center) <= 0.16
            and first >= 0.18 and first - center >= 0.15
            and second <= -0.18 and center - second >= 0.15)


def live_score(net, image, face):
    # MiniFASNet-V2 2.7_80x80: keep the context around the face inside the image.
    height, width = image.shape[:2]
    x, y, w, h = map(float, face[:4])
    scale = min(2.7, (width - 1) / w, (height - 1) / h)
    left = np.clip(x + w * (1 - scale) / 2, 0, width - 1 - w * scale)
    top = np.clip(y + h * (1 - scale) / 2, 0, height - 1 - h * scale)
    patch = image[int(top):int(top + h * scale) + 1, int(left):int(left + w * scale) + 1]
    # Upstream Silent-Face-Anti-Spoofing uses unscaled BGR floats and live class 1.
    patch = cv2.resize(patch, (80, 80))
    net.setInput(cv2.dnn.blobFromImage(patch))
    logits = net.forward().reshape(3)
    weights = np.exp(logits - logits.max())
    return float(weights[1] / weights.sum())


def live_majority(scores):
    # Allow one poor view during a turn.
    return len(scores) == 3 and np.isfinite(scores).all() and np.median(scores) >= 0.5


def compare(template, captures, first_turn):
    # An empty template is allowed only for a server-authorized first enrollment.
    reference = None
    if template:
        reference = np.frombuffer(template, dtype='<f4').reshape(1, 128)
        if not np.isfinite(reference).all() or not np.linalg.norm(reference):
            return 'INVALID_ENROLLMENT'
    detector = cv2.FaceDetectorYN.create(str(RUNTIME / 'face_detection_yunet_2023mar.onnx'), '', (320, 320), 0.8)
    recognizer = cv2.FaceRecognizerSF.create(str(RUNTIME / 'face_recognition_sface_2021dec.onnx'), '')
    frames = []
    for encoded in captures:
        image = decode_photo(encoded)
        if image is None:
            return 'INVALID_PHOTO'
        image, faces = find_faces(detector, image)
        if len(faces) == 0:
            return 'FACE_NOT_FOUND'
        if len(faces) > 1:
            return 'MULTIPLE_FACES'
        feature = recognizer.feature(recognizer.alignCrop(image, faces[0]))
        if reference is None:
            # SFace reuses its output buffer. Freeze the frontal capture before the turns.
            reference = feature.copy()
        elif not recognizer.match(reference, feature, cv2.FaceRecognizerSF_FR_COSINE) >= MATCH_THRESHOLD:
            return 'FACE_MISMATCH'
        frames.append((image, faces[0]))

    if not follows_prompt([nose_offset(face) for _, face in frames], first_turn):
        return 'LIVENESS_MOTION'
    net = cv2.dnn.readNetFromONNX(str(RUNTIME / 'minifasnet_v2.onnx'))
    scores = [live_score(net, image, face) for image, face in frames]
    if not live_majority(scores):
        return 'LIVENESS_FAILED'
    if template:
        return 'MATCH'
    # Never enroll a suspect frontal capture, even when both side views pass.
    if scores[0] < 0.5:
        return 'LIVENESS_FAILED'
    return 'ENROLL ' + base64.b64encode(reference.astype('<f4').tobytes()).decode('ascii')


if __name__ == '__main__':
    cv2.setNumThreads(1)
    template, *captures = [sys.stdin.buffer.read(int(size)) for size in sys.argv[2:]]
    print(compare(template, captures, sys.argv[1]))
