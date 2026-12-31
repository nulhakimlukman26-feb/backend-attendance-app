"""Run with the verifier's Python environment after setup."""
import base64
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np

import verify
from verify import compare

SCRIPT = Path(__file__).resolve().parent / 'verify.py'
MODELS_PRESENT = all((verify.RUNTIME / name).exists() for name in (
    'face_detection_yunet_2023mar.onnx', 'face_recognition_sface_2021dec.onnx'))


def valid_template():
    return np.ones(128, dtype='<f4').tobytes()


class SinglePhotoTests(unittest.TestCase):
    def run_compare(self, template, *, faces=None, match_score=0.9, decoded=object()):
        if faces is None:
            faces = [Mock()]
        feature = np.arange(128, dtype='<f4').reshape(1, 128)
        detector = Mock()
        detector.detect.return_value = (None, faces)
        recognizer = Mock()
        recognizer.feature.return_value = feature
        recognizer.alignCrop.return_value = decoded
        recognizer.match.return_value = match_score
        with patch.object(verify.cv2.FaceDetectorYN, 'create', return_value=detector), \
                patch.object(verify.cv2.FaceRecognizerSF, 'create', return_value=recognizer), \
                patch.object(verify, 'decode_photo', return_value=decoded), \
                patch.object(verify, 'find_faces', return_value=(decoded, faces)):
            result = compare(template, b'selfie-bytes')
        return result, recognizer, feature

    def test_invalid_reference_never_triggers_enrollment(self):
        for invalid in [np.zeros(128, dtype='<f4'), np.full(128, np.nan, dtype='<f4')]:
            self.assertEqual(compare(invalid.tobytes(), b'selfie-bytes'), 'INVALID_ENROLLMENT')
        self.assertEqual(compare(b'too-short', b'selfie-bytes'), 'INVALID_ENROLLMENT')

    def test_enrollment_rejects_invalid_capture(self):
        result, _, _ = self.run_compare(b'', decoded=None)
        self.assertEqual(result, 'INVALID_PHOTO')

    def test_enroll_yields_template_for_single_photo(self):
        result, recognizer, feature = self.run_compare(b'')
        self.assertTrue(result.startswith('ENROLL '))
        encoded = base64.b64decode(result[len('ENROLL '):])
        self.assertEqual(len(encoded), 512)
        np.testing.assert_array_equal(np.frombuffer(encoded, dtype='<f4'), feature.ravel())
        recognizer.match.assert_not_called()

    def test_match_when_score_meets_threshold(self):
        result, recognizer, _ = self.run_compare(valid_template(), match_score=0.9)
        self.assertEqual(result, 'MATCH')
        recognizer.match.assert_called_once()

    def test_face_mismatch_when_score_below_threshold(self):
        result, _, _ = self.run_compare(valid_template(), match_score=0.1)
        self.assertEqual(result, 'FACE_MISMATCH')

    def test_face_not_found(self):
        result, _, _ = self.run_compare(valid_template(), faces=[])
        self.assertEqual(result, 'FACE_NOT_FOUND')

    def test_multiple_faces(self):
        result, _, _ = self.run_compare(valid_template(), faces=[Mock(), Mock()])
        self.assertEqual(result, 'MULTIPLE_FACES')

    # Locks the JS<->PY contract in attendanceFaceVerification.js: argv is
    # [templateSize, selfieSize] and stdin is template bytes followed by the
    # single selfie. An undecodable selfie must yield INVALID_PHOTO without
    # needing model inference to succeed (models are only loaded, as in a
    # real setup.py install; nothing is downloaded).
    @unittest.skipUnless(MODELS_PRESENT, 'face models not installed in .runtime (run setup.py)')
    def test_worker_subprocess_argv_stdin_contract(self):
        selfie = b'invalid-selfie-bytes'
        for template in (b'', valid_template()):
            result = subprocess.run(
                [sys.executable, '-B', str(SCRIPT), str(len(template)), str(len(selfie))],
                input=template + selfie,
                capture_output=True,
                timeout=30,
            )
            self.assertEqual(result.returncode, 0, result.stderr.decode('utf-8', 'replace'))
            self.assertEqual(result.stdout.decode('utf-8', 'replace').strip(), 'INVALID_PHOTO')


if __name__ == '__main__':
    unittest.main()
