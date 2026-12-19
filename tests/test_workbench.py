import json
import os
import tempfile
import unittest

os.environ["PIPER_MOCK"] = "1"
os.environ["PIPER_DATA"] = tempfile.mkdtemp()
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

from backend.main import DATA, app, arms, robot, settings
from backend.robot import pose, transform


class WorkbenchTest(unittest.TestCase):
    def test_rigid_tcp_conversion(self):
        p = [310, -40, 200, 31, -42, 117]
        t = transform(p)
        offset = np.array([12, -20, 142.5])
        tcp = t.copy()
        tcp[:3, 3] += t[:3, :3] @ offset
        recovered = tcp.copy()
        recovered[:3, 3] -= tcp[:3, :3] @ offset
        np.testing.assert_allclose(recovered, t, atol=1e-10)
        np.testing.assert_allclose(transform(pose(t)), t, atol=1e-10)

    def test_mock_workflow(self):
        with TestClient(app) as c:
            self.assertEqual(len(c.get("/api/cameras").json()), 3)
            self.assertEqual(c.get("/api/camera/0/stream").status_code, 404)
            self.assertIn(
                "mock_can_right", [p["name"] for p in c.get("/api/ports").json()]
            )
            self.assertEqual(
                c.post("/api/connect", json={"port": "mock-can1"}).status_code, 200
            )
            self.assertEqual(c.post("/api/action/home").status_code, 200)
            self.assertEqual(c.post("/api/action/home").status_code, 400)
            for _ in range(100):
                robot.read(settings["tcp_offset"])
            self.assertEqual(robot.home.status, "succeeded")
            self.assertEqual(c.post("/api/action/enable").status_code, 200)
            before = robot.read(settings["tcp_offset"])["pose"]
            target = before.copy()
            target[0] += 10
            with c.websocket_connect("/ws") as ws:
                ws.send_json({"type": "target", "pose": target})
                for _ in range(65):
                    s = ws.receive_json()
                self.assertLess(abs(s["pose"][0] - target[0]), 0.3)
                ws.send_json({"type": "gripper", "value": 25})
                for _ in range(3):
                    s = ws.receive_json()
                self.assertEqual(s["gripper"], 25)
            p = c.post("/api/presets", json={"name": "test"}).json()
            self.assertEqual(
                c.patch(
                    "/api/presets/" + p["id"],
                    json={"name": "renamed", "overwrite": True},
                ).status_code,
                200,
            )
            self.assertEqual(
                c.put("/api/settings", json={"tcp_offset": [10, 0, 150]}).status_code,
                200,
            )
            self.assertEqual(
                json.loads((DATA / "settings.json").read_text())["tcp_offset"],
                [10, 0, 150],
            )
            with c.websocket_connect("/ws") as ws:
                ws.send_json({"type": "preset", "id": p["id"]})
                for _ in range(5):
                    ws.receive_json()
            c.post("/api/action/disable")
            self.assertFalse(robot.enabled)
            c.post("/api/action/enable")
            c.post("/api/action/estop")
            self.assertTrue(robot.stopped)
            self.assertIsNone(robot.target)
            with self.assertRaises(ValueError):
                robot.move(target, settings["tcp_offset"])
            self.assertEqual(c.delete("/api/presets/" + p["id"]).status_code, 200)
            c.post("/api/action/disconnect")
            self.assertFalse(robot.connected)

    def test_dual_independent_commands_and_presets(self):
        with TestClient(app) as c:
            for side in ["left", "right"]:
                if arms[side].connected:
                    c.post("/api/action/disconnect?arm=" + side)
                self.assertEqual(
                    c.post(
                        "/api/connect", json={"port": "mock_can_" + side, "arm": side}
                    ).status_code,
                    200,
                )
            self.assertEqual(
                c.post(
                    "/api/connect", json={"port": "mock_can_left", "arm": "right"}
                ).status_code,
                400,
            )
            self.assertEqual(c.post("/api/action/enable?arm=both").status_code, 200)
            right_before = arms["right"].q.copy()
            left = arms["left"].read(settings["arms"]["left"]["tcp_offset"])["pose"]
            left[0] += 12
            with c.websocket_connect("/ws") as ws:
                ws.send_json({"type": "target", "arm": "left", "pose": left})
                for _ in range(40):
                    s = ws.receive_json()
                self.assertIn("left", s["arms"])
                self.assertIn("right", s["arms"])
                self.assertEqual(s["pose"], s["arms"]["right"]["pose"])
                np.testing.assert_allclose(arms["right"].q, right_before)
                self.assertLess(abs(s["arms"]["left"]["pose"][0] - left[0]), 0.5)
                ws.send_json({"type": "gripper", "arm": "left", "value": 31})
                for _ in range(3):
                    s = ws.receive_json()
                self.assertEqual(s["arms"]["left"]["gripper"], 31)
            p = c.post(
                "/api/presets", json={"name": "Dual home", "type": "dual"}
            ).json()
            self.assertEqual(set(p["arms"]), {"left", "right"})
            single = c.post(
                "/api/presets", json={"name": "Left home", "type": "left"}
            ).json()
            self.assertEqual(single["type"], "left")
            self.assertTrue(
                all(p["type"] == "left" for p in c.get("/api/presets?type=left").json())
            )
            with c.websocket_connect("/ws") as ws:
                ws.send_json({"type": "preset", "id": p["id"]})
                for _ in range(5):
                    s = ws.receive_json()
                    self.assertEqual(s["type"], "state", str(s))
            self.assertTrue(all(a.target is not None for a in arms.values()))
            self.assertEqual(
                json.loads((DATA / "presets.json").read_text())[-2]["id"], p["id"]
            )
            import subprocess
            import sys

            env = {**os.environ, "PIPER_DATA": str(DATA), "PIPER_MOCK": "1"}
            code = "from backend.main import arms,execute_preset; import sys; [a.connect('mock_can_'+s) or a.action('enable') for s,a in arms.items()]; execute_preset(sys.argv[1]); assert all(a.target is not None for a in arms.values()); print('restarted recall passed')"
            subprocess.run(
                [sys.executable, "-c", code, p["id"]],
                env=env,
                capture_output=True,
                text=True,
                check=True,
            )
            old_right = settings["arms"]["right"]["tcp_offset"].copy()
            c.put("/api/settings", json={"arm": "left", "tcp_offset": [1, 2, 140]})
            self.assertEqual(settings["arms"]["right"]["tcp_offset"], old_right)
            c.post("/api/action/estop")
            self.assertTrue(
                all(
                    a.stopped and not a.enabled and a.target is None
                    for a in arms.values()
                )
            )
            for side in ["left", "right"]:
                c.post("/api/action/disconnect?arm=" + side)

    def test_camera_slots_mock_frames_and_migration(self):
        import asyncio
        import subprocess
        import sys

        from backend import camera

        with TestClient(app) as c:
            sources = c.get("/api/cameras").json()
            self.assertEqual(len(sources), 3)
            for slot in ["left_wrist", "head", "right_wrist"]:
                self.assertEqual(
                    c.put(
                        "/api/camera/slots/" + slot, json={"source_id": "mock:" + slot}
                    ).status_code,
                    200,
                )

                async def frame():
                    response = await camera.slot_stream(slot)
                    iterator = response.body_iterator
                    first = await anext(iterator)
                    await iterator.aclose()
                    return first

                chunk = asyncio.run(frame())
                self.assertIn(b"Content-Type: image/jpeg", chunk)
                self.assertIn(b"\xff\xd8", chunk)

                async def depth_frame():
                    response = await camera.channel_stream(slot, "depth")
                    iterator = response.body_iterator
                    first = await anext(iterator)
                    await iterator.aclose()
                    return first

                depth_chunk = asyncio.run(depth_frame())
                self.assertIn(b"\xff\xd8", depth_chunk)
                self.assertNotEqual(chunk, depth_chunk)
            bindings = c.get("/api/camera/bindings").json()
            self.assertEqual(
                bindings["head"], {"rgb": "mock:head", "depth": "mock:head"}
            )
            self.assertEqual(
                c.put(
                    "/api/camera/slots/head",
                    json={"source_id": None, "channel": "depth"},
                ).status_code,
                200,
            )
            self.assertEqual(
                c.get("/api/camera/slot/head/depth/stream").status_code, 404
            )
            self.assertEqual(
                c.get("/api/camera/bindings").json()["head"]["rgb"], "mock:head"
            )
            self.assertEqual(
                json.loads((DATA / "camera_depth_slots.json").read_text())["head"], None
            )
            self.assertEqual(
                c.put(
                    "/api/camera/slots/head", json={"source_id": "missing"}
                ).status_code,
                400,
            )
            self.assertEqual(
                c.put("/api/camera/slots/head", json={"source_id": None}).status_code,
                200,
            )
            self.assertEqual(c.get("/api/camera/slot/head/stream").status_code, 404)
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "settings.json").write_text(
                json.dumps({"tcp_offset": [4, 5, 150]})
            )
            Path(folder, "presets.json").write_text(
                json.dumps(
                    [{"id": "v1", "name": "old", "pose": [0] * 6, "gripper": 50}]
                )
            )
            env = {**os.environ, "PIPER_DATA": folder, "PIPER_MOCK": "1"}
            code = "from backend.main import settings,presets; import json; print(json.dumps([settings,presets]))"
            result = subprocess.run(
                [sys.executable, "-c", code],
                env=env,
                capture_output=True,
                text=True,
                check=True,
            )
            cfg, points = json.loads(result.stdout)
            self.assertEqual(cfg["arms"]["right"]["tcp_offset"], [4, 5, 150])
            self.assertEqual(points[0]["type"], "right")

    def test_depth_colorize_invalid_and_range(self):
        from backend.depth import colorize

        image = colorize(np.array([[0, 10, 100], [1000, 2000, 3000]], dtype=np.uint16))
        self.assertEqual(image.shape, (2, 3, 3))
        self.assertTrue((image[0, 0] == 0).all())
        self.assertFalse((image[0, 1] == image[1, 2]).all())

    def test_camera_reader_shared_and_released(self):
        from types import SimpleNamespace
        from unittest.mock import patch

        from backend import camera

        released = []

        class Capture:
            def __init__(self, *args):
                pass

            def isOpened(self):
                return True

            def read(self):
                return True, np.zeros((2, 2, 3), dtype=np.uint8)

            def release(self):
                released.append(True)

        fake = SimpleNamespace(
            VideoCapture=Capture,
            IMWRITE_JPEG_QUALITY=1,
            imencode=lambda *a: (True, np.array([255, 216, 255, 217], dtype=np.uint8)),
        )
        with patch.dict("sys.modules", {"cv2": fake}):
            first = camera.acquire("/dev/test-video")
            second = camera.acquire("/dev/test-video")
            self.assertIs(first, second)
            self.assertEqual(first.refs, 2)
            first.release()
            self.assertFalse(first.stop.is_set())
            second.release()
            first.thread.join(timeout=2)
            self.assertTrue(released)
            self.assertNotIn("/dev/test-video", camera.pool)


if __name__ == "__main__":
    unittest.main()
