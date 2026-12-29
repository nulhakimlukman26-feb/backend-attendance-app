"""Run with the verifier's Python environment after setup."""
import unittest
from unittest.mock import Mock

import cv2
import numpy as np

from verify import RUNTIME, compare, follows_prompt, live_majority, live_score, nose_offset


class LivenessTests(unittest.TestCase):
    def test_turn_order_in_raw_camera_frames(self):
        offsets = [0.01, 0.27, -0.24]
        self.assertTrue(follows_prompt(offsets, 'LEFT'))
        self.assertFalse(follows_prompt(offsets, 'RIGHT'))
        self.assertTrue(follows_prompt([0, -0.21, 0.25], 'RIGHT'))
        for invalid in ([0, 0, 0], [0.2, 0.4, -0.2], [0.1, 0.19, -0.3], [0, np.nan, -0.4]):
            self.assertFalse(follows_prompt(invalid, 'LEFT'))

    def test_flat_photo_tilt_scale_and_translation(self):
        points = np.array([[0, 0], [60, 0], [30, 40]])
        for angle in [-30, 0, 30]:
            transform = cv2.getRotationMatrix2D((0, 0), angle, 1.5)
            moved = points @ transform[:, :2].T + [120, 100]
            self.assertAlmostEqual(nose_offset(np.r_[np.zeros(4), moved.ravel()]), 0)
        self.assertTrue(np.isnan(nose_offset(np.zeros(10))))

    def test_model_input_and_class(self):
        net = Mock()
        image = np.full((120, 160, 3), [80, 40, 200], dtype=np.uint8)
        net.forward.return_value = np.array([[0, 5, -1]])
        self.assertGreater(live_score(net, image, [0, 10, 80, 90]), 0.95)
        blob = net.setInput.call_args.args[0]
        self.assertEqual(blob.shape, (1, 3, 80, 80))
        np.testing.assert_array_equal(blob[0, :, 0, 0], [80, 40, 200])

    def test_passive_gate(self):
        self.assertTrue(live_majority([0.9, 0.2, 0.8]))
        self.assertFalse(live_majority([0.3, 0.9, 0.4]))
        self.assertFalse(live_majority([0.9, 0.9, np.nan]))

    def test_invalid_reference_never_triggers_enrollment(self):
        for invalid in [np.zeros(128, dtype='<f4'), np.full(128, np.nan, dtype='<f4')]:
            self.assertEqual(compare(invalid.tobytes(), [], 'LEFT'), 'INVALID_ENROLLMENT')

    def test_enrollment_rejects_invalid_capture(self):
        self.assertEqual(compare(b'', [b'invalid'] * 3, 'LEFT'), 'INVALID_PHOTO')

    def test_installed_model_inference(self):
        net = cv2.dnn.readNetFromONNX(str(RUNTIME / 'minifasnet_v2.onnx'))
        score = live_score(net, np.zeros((240, 320, 3), dtype=np.uint8), [80, 60, 100, 120])
        self.assertLess(score, 0.5)


if __name__ == '__main__':
    unittest.main()
