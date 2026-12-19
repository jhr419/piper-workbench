"""Real depth rendering and optional RealSense discovery (never infer depth from RGB)."""

import time
from pathlib import Path

_cache = (0, [])


def usb_parent(path):
    p = Path(path).resolve()
    for item in [p, *p.parents]:
        if (item / "idVendor").exists():
            return str(item)
    return None


def devices():
    global _cache
    if time.monotonic() - _cache[0] < 5:
        return _cache[1]
    result = []
    try:
        import pyrealsense2 as rs

        for device in rs.context().query_devices():
            serial = device.get_info(rs.camera_info.serial_number)
            port = usb_parent(device.get_info(rs.camera_info.physical_port))
            nodes = [
                p.name
                for p in Path("/sys/class/video4linux").glob("video*")
                if port and usb_parent(p / "device") == port
            ]
            result.append(
                {
                    "id": "realsense:" + serial,
                    "source": "realsense:" + serial,
                    "name": device.get_info(rs.camera_info.name)
                    + " · "
                    + serial
                    + " (RGB+Depth)",
                    "depth": True,
                    "nodes": nodes,
                }
            )
    except ImportError:
        pass
    except Exception:
        pass
    _cache = (time.monotonic(), result)
    return result


def colorize(frame):
    import cv2
    import numpy as np

    if frame.ndim == 3:
        if frame.shape[2] == 2 and frame.dtype == np.uint8:
            frame = frame.copy().view(np.uint16).reshape(frame.shape[:2])
        else:
            return frame  # Explicitly selected upstream pseudo-color depth stream.
    valid = np.isfinite(frame) & (frame > 0)
    if not valid.any():
        return np.zeros((*frame.shape[:2], 3), dtype=np.uint8)
    lo, hi = np.percentile(frame[valid], [2, 98])
    hi = max(hi, lo + 1)
    normalized = np.clip(
        (frame.astype(np.float32) - lo) * 255 / (hi - lo), 0, 255
    ).astype(np.uint8)
    colored = cv2.applyColorMap(normalized, cv2.COLORMAP_TURBO)
    colored[~valid] = 0
    return colored
