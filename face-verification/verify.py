"""Compare a saved profile photo and a selfie received through stdin."""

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


def compare(profile_bytes, selfie_bytes):
    profile = decode_photo(profile_bytes)
    if profile is None:
        return 'INVALID_PROFILE'
    selfie = decode_photo(selfie_bytes)
    if selfie is None:
        return 'INVALID_PHOTO'

    detector = cv2.FaceDetectorYN.create(str(RUNTIME / 'face_detection_yunet_2023mar.onnx'), '', (320, 320), 0.8)
    profile, profile_faces = find_faces(detector, profile)
    if len(profile_faces) != 1:
        return 'INVALID_PROFILE'
    selfie, selfie_faces = find_faces(detector, selfie)
    if len(selfie_faces) == 0:
        return 'FACE_NOT_FOUND'
    if len(selfie_faces) > 1:
        return 'MULTIPLE_FACES'

    recognizer = cv2.FaceRecognizerSF.create(str(RUNTIME / 'face_recognition_sface_2021dec.onnx'), '')
    profile_feature = recognizer.feature(recognizer.alignCrop(profile, profile_faces[0])).copy()
    selfie_feature = recognizer.feature(recognizer.alignCrop(selfie, selfie_faces[0]))
    similarity = recognizer.match(profile_feature, selfie_feature, cv2.FaceRecognizerSF_FR_COSINE)
    return 'MATCH' if similarity >= MATCH_THRESHOLD else 'FACE_MISMATCH'


if __name__ == '__main__':
    cv2.setNumThreads(1)
    profile_size = int(sys.argv[1])
    profile_data = sys.stdin.buffer.read(profile_size)
    print(compare(profile_data, sys.stdin.buffer.read()))
