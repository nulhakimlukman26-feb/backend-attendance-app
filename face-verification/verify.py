"""Compare one selfie photo against an enrolled face template in memory."""

import base64
from pathlib import Path
import sys

import cv2
import numpy as np


RUNTIME = Path(__file__).resolve().parent / '.runtime'
# OpenCV's SFace cosine threshold for the full-precision model.
MATCH_THRESHOLD = 0.363
MAX_DETECTION_DIMENSION = 640
TEMPLATE_BYTES = 128 * 4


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


def compare(template, selfie):
    # An empty template means first enrollment from the single selfie.
    reference = None
    if template:
        if len(template) != TEMPLATE_BYTES:
            return 'INVALID_ENROLLMENT'
        reference = np.frombuffer(template, dtype='<f4').reshape(1, 128)
        if not np.isfinite(reference).all() or not np.linalg.norm(reference):
            return 'INVALID_ENROLLMENT'
    detector = cv2.FaceDetectorYN.create(str(RUNTIME / 'face_detection_yunet_2023mar.onnx'), '', (320, 320), 0.8)
    recognizer = cv2.FaceRecognizerSF.create(str(RUNTIME / 'face_recognition_sface_2021dec.onnx'), '')
    image = decode_photo(selfie)
    if image is None:
        return 'INVALID_PHOTO'
    image, faces = find_faces(detector, image)
    if len(faces) == 0:
        return 'FACE_NOT_FOUND'
    if len(faces) > 1:
        return 'MULTIPLE_FACES'
    feature = recognizer.feature(recognizer.alignCrop(image, faces[0]))
    if reference is None:
        return 'ENROLL ' + base64.b64encode(np.array(feature, dtype='<f4').tobytes()).decode('ascii')
    if recognizer.match(reference, feature, cv2.FaceRecognizerSF_FR_COSINE) < MATCH_THRESHOLD:
        return 'FACE_MISMATCH'
    return 'MATCH'


if __name__ == '__main__':
    cv2.setNumThreads(1)
    template, selfie = [sys.stdin.buffer.read(int(size)) for size in sys.argv[1:3]]
    print(compare(template, selfie))
