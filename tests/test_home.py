import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from backend.home import REFERENCE, HomeJob
from backend.robot import Robot

geometry = json.loads(
    (Path(__file__).resolve().parent.parent / "config/robot.json").read_text()
)


class HomeTest(unittest.TestCase):
    def test_mock_home_restores_saved_joints_and_gripper(self):
        r = Robot(True, geometry)
        r.connect("mock-can1")
        r.action("home")
        self.assertTrue(r.home.running)
        with self.assertRaises(ValueError):
            r.move([0] * 6, [0, 0, 142.5])
        with self.assertRaises(ValueError):
            r.grip(10)
        with self.assertRaises(ValueError):
            r.action("home")
        for _ in range(100):
            s = r.read([0, 0, 142.5])
        self.assertEqual(s["home"]["status"], "succeeded")
        np.testing.assert_allclose(r.q, REFERENCE["joints"], atol=0.005)
        self.assertEqual(r.gripper, REFERENCE["gripper_mm"])

    def test_mock_emergency_cancels_home(self):
        r = Robot(True, geometry)
        r.connect("mock-can1")
        r.action("home")
        r.action("estop")
        self.assertEqual(r.home.status, "cancelled")
        self.assertFalse(r.enabled)
        self.assertTrue(r.stopped)
        self.assertIsNone(r.target)

    def test_real_runner_uses_only_right_branch_and_reports_exit(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "scripts").mkdir()
            script = root / "scripts/return_shared_home.sh"
            script.write_text('#!/bin/bash\nprintf "%s\\n" "$@"\n')
            with (
                patch("backend.home.PROJECT", root),
                patch.dict("os.environ", {"PIPER_DATA": tmp}),
            ):
                job = HomeJob()
                with self.assertRaises(ValueError):
                    job.start("can0", False)
                job.start("can1", False)
                job.process.wait(timeout=3)
                job.poll()
                self.assertEqual(job.status, "succeeded")
                self.assertEqual(
                    job.path.read_text().splitlines(),
                    ["--right", "--right-can", "can1"],
                )
                script.write_text('#!/bin/bash\necho "test failure"\nexit 7\n')
                job.start("can1", False)
                job.process.wait(timeout=3)
                job.poll()
                self.assertEqual(job.status, "failed")
                self.assertIn("test failure", job.message)

    def test_unconfigured_hardware_home_fails_without_launch(self):
        with patch("backend.home.PROJECT", None):
            job = HomeJob("left")
            with self.assertRaisesRegex(ValueError, "PIPER_HOME_PROJECT"):
                job.start("can0", False)
            self.assertIsNone(job.process)
            self.assertFalse(job.running)

    def test_left_runner_selects_only_left_interface(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "scripts").mkdir()
            (root / "scripts/return_shared_home.sh").write_text(
                '#!/bin/bash\nprintf "%s\\n" "$@"\n'
            )
            with (
                patch("backend.home.PROJECT", root),
                patch.dict("os.environ", {"PIPER_DATA": tmp}),
            ):
                job = HomeJob("left")
                with self.assertRaises(ValueError):
                    job.start("can1", False)
                job.start("can0", False)
                job.process.wait(timeout=3)
                job.poll()
                self.assertEqual(job.status, "succeeded")
                self.assertEqual(
                    job.path.read_text().splitlines(), ["--left-can", "can0"]
                )

    def test_running_process_can_be_cancelled(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "scripts").mkdir()
            (root / "scripts/return_shared_home.sh").write_text(
                "#!/bin/bash\nsleep 30\n"
            )
            with (
                patch("backend.home.PROJECT", root),
                patch.dict("os.environ", {"PIPER_DATA": tmp}),
            ):
                job = HomeJob()
                job.start("can1", False)
                proc = job.process
                job.cancel()
                self.assertIsNotNone(proc.poll())
                self.assertEqual(job.status, "cancelled")


if __name__ == "__main__":
    unittest.main()
