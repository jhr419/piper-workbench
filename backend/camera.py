"""Three persistent camera slots; one shared capture reader per physical source."""

import asyncio
import glob
import json
import threading
import time
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .depth import colorize, devices

router = APIRouter()
sources = []
mock = False
data = Path("data")
SLOTS = {"left_wrist": "LEFT WRIST", "head": "HEAD", "right_wrist": "RIGHT WRIST"}
depth_slots = {s: None for s in SLOTS}
slots = {s: None for s in SLOTS}
versions = {s: 0 for s in SLOTS}
pool = {}
pool_lock = threading.Lock()


def persist(name, value):
    data.mkdir(parents=True, exist_ok=True)
    p = data / (name + ".tmp")
    p.write_text(json.dumps(value, ensure_ascii=False, indent=2))
    p.replace(data / name)


def configure(is_mock, folder):
    global mock, data, sources, slots, depth_slots
    mock = is_mock
    data = Path(folder)
    p = data / "cameras.json"
    sources = json.loads(p.read_text()) if p.exists() else []
    p = data / "camera_slots.json"
    saved = json.loads(p.read_text()) if p.exists() else {}
    slots = {s: saved.get(s, "mock:" + s if mock else None) for s in SLOTS}
    p = data / "camera_depth_slots.json"
    saved_depth = json.loads(p.read_text()) if p.exists() else {}
    depth_slots = {s: saved_depth.get(s, "mock:" + s if mock else None) for s in SLOTS}


def inventory():
    result = [
        {"id": str(i), "name": s["name"], "source": s["source"]}
        for i, s in enumerate(sources)
    ]
    if mock:
        result += [
            {"id": "mock:" + s, "name": label + " · 测试画面", "source": "mock:" + s}
            for s, label in SLOTS.items()
        ]
    else:
        for device in sorted(
            glob.glob("/dev/video*"), key=lambda p: int(p.split("video")[-1])
        ):
            name = Path("/sys/class/video4linux", Path(device).name, "name")
            result.append(
                {
                    "id": "v4l2:" + Path(device).name,
                    "name": (
                        name.read_text().strip() if name.exists() else "USB Camera"
                    )
                    + " · "
                    + device,
                    "source": device,
                }
            )
        result += devices()
    return result


@router.get("/api/cameras")
def cameras():
    return inventory()


class Source(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    source: str = Field(min_length=1, max_length=2048)


@router.post("/api/cameras")
def add_source(body: Source):
    if not body.source.startswith(("rtsp://", "http://", "https://", "/dev/video")):
        raise HTTPException(400, "支持 RTSP / HTTP 地址或 /dev/video 设备")
    sources.append(body.model_dump())
    persist("cameras.json", sources)
    return inventory()[len(sources) - 1]


@router.get("/api/camera/slots")
def get_slots():
    return slots


@router.get("/api/camera/bindings")
def bindings():
    return {s: {"rgb": slots[s], "depth": depth_slots[s]} for s in SLOTS}


class Binding(BaseModel):
    source_id: str | None = None
    channel: Literal["rgb", "depth"] = "rgb"


@router.put("/api/camera/slots/{slot}")
def bind(slot: str, body: Binding):
    if slot not in SLOTS:
        raise HTTPException(404, "摄像头槽位不存在")
    if body.source_id is not None and body.source_id not in [
        s["id"] for s in inventory()
    ]:
        raise HTTPException(400, "摄像头源不存在，请刷新设备")
    selected = slots if body.channel == "rgb" else depth_slots
    selected[slot] = body.source_id
    versions[slot] += 1
    persist(
        "camera_slots.json" if body.channel == "rgb" else "camera_depth_slots.json",
        selected,
    )
    if (
        body.channel == "rgb"
        and body.source_id
        and body.source_id.startswith("realsense:")
    ):
        depth_slots[slot] = body.source_id
        persist("camera_depth_slots.json", depth_slots)
    return slots


def mock_jpeg(source, channel="rgb"):
    import io

    from PIL import Image, ImageDraw, ImageFont

    label = SLOTS.get(source.removeprefix("mock:"), source)
    image = Image.new("RGB", (640, 360), (13, 25, 38))
    if channel == "depth":
        import numpy as np

        ramp = np.tile(np.linspace(1, 3000, 640, dtype=np.uint16), (360, 1))
        image = Image.fromarray(colorize(ramp)[:, :, ::-1])
    d = ImageDraw.Draw(image)
    for x in range(0, 640, 40):
        d.line((x, 0, x, 360), fill=(27, 45, 61))
    for y in range(0, 360, 40):
        d.line((0, y, 640, y), fill=(27, 45, 61))
    try:
        font = ImageFont.truetype("DejaVuSans.ttf", 30)
        small = ImageFont.truetype("DejaVuSans.ttf", 18)
    except OSError:
        font = ImageFont.load_default(size=30)
        small = ImageFont.load_default(size=18)
    d.text((28, 28), label + " / " + channel.upper(), fill=(114, 224, 190), font=font)
    d.text(
        (28, 310),
        time.strftime("%Y-%m-%d %H:%M:%S") + f".{int(time.time() * 10) % 10}",
        fill=(196, 214, 230),
        font=small,
    )
    d.ellipse((300, 160, 340, 200), outline=(114, 224, 190), width=2)
    d.line((280, 180, 360, 180), fill=(114, 224, 190))
    d.line((320, 140, 320, 220), fill=(114, 224, 190))
    d.text((28, 76), "MOCK CAMERA / LIVE TEST", fill=(110, 139, 163), font=small)
    out = io.BytesIO()
    image.save(out, format="JPEG", quality=75)
    return out.getvalue()


class Reader:
    def __init__(self, source, channel="rgb"):
        self.channel = channel
        self.depth_jpeg = None
        self.key = str(source)
        self.source = source
        self.refs = 0
        self.jpeg = None
        self.error = ""
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def run(self):
        cap = None
        try:
            import cv2

            if isinstance(self.source, str) and self.source.startswith("realsense:"):
                self.run_realsense()
                return
            if isinstance(self.source, str) and self.source.startswith(
                ("rtsp://", "http://", "https://")
            ):
                cap = cv2.VideoCapture(
                    self.source,
                    cv2.CAP_FFMPEG,
                    [
                        cv2.CAP_PROP_OPEN_TIMEOUT_MSEC,
                        3000,
                        cv2.CAP_PROP_READ_TIMEOUT_MSEC,
                        3000,
                    ],
                )
            else:
                cap = cv2.VideoCapture(self.source)
                if (
                    self.channel == "depth"
                    and isinstance(self.source, str)
                    and self.source.startswith("/dev/video")
                ):
                    cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"Z16 "))
                    cap.set(cv2.CAP_PROP_CONVERT_RGB, 0)
            if not cap.isOpened():
                raise RuntimeError("摄像头无法打开")
            while not self.stop.is_set():
                ok, frame = cap.read()
                if not ok:
                    raise RuntimeError("摄像头读取失败")
                if self.channel == "depth":
                    frame = colorize(frame)
                ok, jpeg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 75])
                if ok:
                    self.jpeg = jpeg.tobytes()
                    if self.channel == "depth":
                        self.depth_jpeg = self.jpeg
                self.stop.wait(0.05)
        except ImportError:
            self.error = "请安装 opencv-python-headless"
        except Exception as e:
            self.error = str(e)
        finally:
            if cap is not None:
                cap.release()

    def run_realsense(self):
        import cv2
        import numpy as np
        import pyrealsense2 as rs

        pipeline = rs.pipeline()
        cfg = rs.config()
        cfg.enable_device(self.source.split(":", 1)[1])
        cfg.enable_stream(rs.stream.depth, 640, 480, rs.format.z16, 15)
        cfg.enable_stream(rs.stream.color, 640, 480, rs.format.bgr8, 15)
        started = False
        try:
            pipeline.start(cfg)
            started = True
            while not self.stop.is_set():
                frames = pipeline.wait_for_frames(3000)
                rgb = frames.get_color_frame()
                depth = frames.get_depth_frame()
                if rgb:
                    ok, jpeg = cv2.imencode(
                        ".jpg",
                        np.asanyarray(rgb.get_data()),
                        [cv2.IMWRITE_JPEG_QUALITY, 75],
                    )
                    if ok:
                        self.jpeg = jpeg.tobytes()
                if depth:
                    ok, jpeg = cv2.imencode(
                        ".jpg",
                        colorize(np.asanyarray(depth.get_data())),
                        [cv2.IMWRITE_JPEG_QUALITY, 75],
                    )
                    if ok:
                        self.depth_jpeg = jpeg.tobytes()
        finally:
            if started:
                pipeline.stop()

    def release(self):
        with pool_lock:
            self.refs -= 1
            if self.refs == 0:
                self.stop.set()
                self.thread.join(timeout=3.5)
                pool.pop(self.key, None)


def acquire(source, channel="rgb"):
    with pool_lock:
        key = (
            str(source)
            if channel == "rgb" or str(source).startswith("realsense:")
            else str(source) + "|depth"
        )
        reader = pool.get(key)
        if reader is None:
            reader = Reader(source, channel)
            reader.key = key
            pool[key] = reader
        reader.refs += 1
        return reader


async def response(source_id, slot=None, channel="rgb"):
    entries = await asyncio.to_thread(inventory)
    source = next((s["source"] for s in entries if s["id"] == source_id), None)
    if source is None:
        raise HTTPException(404, "未配置摄像头或设备已移除")
    version = versions.get(slot)
    reader = None
    is_mock = isinstance(source, str) and source.startswith("mock:")
    if not is_mock:
        reader = await asyncio.to_thread(acquire, source, channel)

        def current_frame():
            return reader.depth_jpeg if channel == "depth" else reader.jpeg

        try:
            for _ in range(90):
                if current_frame() or reader.error:
                    break
                await asyncio.sleep(0.05)
            if not current_frame():
                raise HTTPException(503, reader.error or "摄像头读取超时")
        except BaseException:
            await asyncio.to_thread(reader.release)
            raise

    async def frames():
        try:
            while not slot or versions[slot] == version:
                if reader and reader.error:
                    break
                jpeg = (
                    await asyncio.to_thread(mock_jpeg, source, channel)
                    if is_mock
                    else current_frame()
                )
                if jpeg:
                    yield (
                        b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpeg + b"\r\n"
                    )
                await asyncio.sleep(0.1)
        finally:
            if reader:
                await asyncio.to_thread(reader.release)

    return StreamingResponse(
        frames(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-store"},
    )


@router.get("/api/camera/slot/{slot}/stream")
async def slot_stream(slot: str):
    if slot not in SLOTS:
        raise HTTPException(404, "摄像头槽位不存在")
    if not slots[slot]:
        raise HTTPException(404, "未选择摄像头")
    return await response(slots[slot], slot)


@router.get("/api/camera/slot/{slot}/{channel}/stream")
async def channel_stream(slot: str, channel: Literal["rgb", "depth"]):
    if slot not in SLOTS:
        raise HTTPException(404, "摄像头槽位不存在")
    selected = slots if channel == "rgb" else depth_slots
    if not selected[slot]:
        raise HTTPException(404, "未配置 " + channel.upper() + " 源")
    return await response(selected[slot], slot, channel)


@router.get("/api/camera/{id}/stream")
async def stream(id: str):
    return await response(id)


def shutdown():
    with pool_lock:
        for reader in pool.values():
            reader.stop.set()
        pool.clear()
