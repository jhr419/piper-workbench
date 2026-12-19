import asyncio
import json
import math
import os
import uuid
from contextlib import asynccontextmanager, suppress
from typing import Literal

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import camera
from .config import HOST, PORT, ROOT, project_path
from .robot import Robot

DATA = project_path(os.getenv("PIPER_DATA", "data"))
DATA.mkdir(parents=True, exist_ok=True)
geometry = json.loads((ROOT / "config/robot.json").read_text())
SIDES = ("left", "right")
Side = Literal["left", "right"]


def load(name, default):
    p = DATA / name
    return json.loads(p.read_text()) if p.exists() else default


def save(name, value):
    p = DATA / (name + ".tmp")
    p.write_text(json.dumps(value, ensure_ascii=False, indent=2))
    p.replace(DATA / name)


settings = load("settings.json", {})
legacy_offset = settings.get("tcp_offset", geometry["tcp_offset"])
settings.setdefault(
    "arms",
    {
        "left": {"tcp_offset": geometry["tcp_offset"].copy()},
        "right": {"tcp_offset": legacy_offset.copy()},
    },
)
for side in SIDES:
    settings["arms"].setdefault(side, {"tcp_offset": geometry["tcp_offset"].copy()})
settings.setdefault("shoulder_distance_m", 0.5)
settings["tcp_offset"] = settings["arms"]["right"]["tcp_offset"]
presets = load("presets.json", [])
for p in presets:
    p.setdefault("type", "right")
is_mock = os.getenv("PIPER_MOCK", "0") == "1"
arms = {side: Robot(is_mock, geometry, side=side) for side in SIDES}
robot = arms["right"]  # v1 compatibility
camera.configure(is_mock, DATA)
lock = asyncio.Lock()
clients = set()
state = {}
errors = {s: "" for s in SIDES}


async def call(fn, *args):
    async with lock:
        return await asyncio.to_thread(fn, *args)


def offset(side):
    return settings["arms"][side]["tcp_offset"]


def read_all():
    result = {}
    for side in SIDES:
        try:
            result[side] = arms[side].read(offset(side))
            errors[side] = ""
            result[side]["error"] = ""
        except Exception as e:
            errors[side] = str(e)
            result[side] = dict(
                state.get("arms", {}).get(
                    side,
                    {
                        "pose": [0] * 6,
                        "joints": arms[side].q.tolist(),
                        "gripper": 0,
                        "speed": arms[side].speed,
                        "mock": arms[side].mock,
                        "home": arms[side].home.snapshot(),
                        "port": arms[side].port,
                        "stopped": arms[side].stopped,
                    },
                ),
                error=str(e),
                connected=False,
                enabled=False,
            )
    return {**result["right"], "arms": result, **result}


@asynccontextmanager
async def lifespan(app):
    global lock
    lock = asyncio.Lock()

    async def ticker():
        global state
        while True:
            state = await call(read_all)
            for ws in list(clients):
                try:
                    await asyncio.wait_for(
                        ws.send_json({"type": "state", **state}), 0.2
                    )
                except Exception:
                    clients.discard(ws)
            await asyncio.sleep(0.04)

    task = asyncio.create_task(ticker())
    yield
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task
    for arm in arms.values():
        if arm.home.running:
            await call(arm.action, "estop")
    camera.shutdown()


app = FastAPI(lifespan=lifespan)
app.include_router(camera.router)


class Connect(BaseModel):
    port: str
    arm: Side = "right"


class Offset(BaseModel):
    tcp_offset: list[float] = Field(min_length=3, max_length=3)
    arm: Side = "right"


class Layout(BaseModel):
    shoulder_distance_m: float = Field(ge=0, le=3)


class Preset(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    gripper: bool = True
    type: Literal["left", "right", "dual"] = "right"


@app.get("/api/info")
def info():
    return {
        "protocol_version": 2,
        "geometry": geometry,
        "settings": settings,
        "mock": robot.mock,
        "state": state,
    }


@app.get("/api/ports")
async def ports():
    try:
        return await call(robot.ports)
    except Exception as e:
        raise HTTPException(503, str(e))


@app.post("/api/connect")
async def connect(body: Connect):
    def operation():
        if any(
            a.connected and a.port == body.port
            for s, a in arms.items()
            if s != body.arm
        ):
            raise ValueError("此 CAN 口已被另一条臂占用")
        arms[body.arm].connect(body.port)

    try:
        await call(operation)
        return {"ok": True}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/action/{action}")
async def action(action: str, arm: Literal["left", "right", "both"] = "right"):
    if action not in ["disconnect", "enable", "disable", "reset", "home", "estop"]:
        raise HTTPException(404)
    selected = list(SIDES) if arm == "both" or action == "estop" else [arm]
    if action == "estop":

        def stop_all_first():
            for a in arms.values():
                if a.connected and a.device:
                    try:
                        a.device.piper.MotionCtrl_1(0x01, 0, 0)
                    except Exception:
                        pass

        await call(stop_all_first)

    async def one(side):
        if not arms[side].connected and (action == "estop" or arm == "both"):
            return None
        try:
            await call(arms[side].action, action)
            return None
        except Exception as e:
            return side + ": " + str(e)

    result = await asyncio.gather(*(one(s) for s in selected))
    failed = [e for e in result if e]
    if failed:
        raise HTTPException(400, "; ".join(failed))
    return {"ok": True}


@app.put("/api/settings")
async def config(body: Offset):
    if not all(math.isfinite(v) for v in body.tcp_offset):
        raise HTTPException(400, "参数须为有限数值")
    async with lock:
        settings["arms"][body.arm]["tcp_offset"] = body.tcp_offset
        settings["tcp_offset"] = offset("right")
        arms[body.arm].target = None
        save("settings.json", settings)
    return {**settings["arms"][body.arm], "arms": settings["arms"]}


@app.put("/api/layout")
async def layout(body: Layout):
    async with lock:
        settings["shoulder_distance_m"] = body.shoulder_distance_m
        save("settings.json", settings)
    return settings


@app.get("/api/presets")
def points(type: Literal["left", "right", "dual"] | None = None):
    return [p for p in presets if type is None or p["type"] == type]


def snapshot(kind, include_gripper=True):
    selected = SIDES if kind == "dual" else [kind]
    result = {}
    for side in selected:
        a = arms[side]
        if not a.connected:
            raise ValueError(side + "：请先连接")
        if a.home.running:
            raise ValueError(side + "：初始化回位中")
        s = a.read(offset(side))
        result[side] = {
            "pose": s["pose"],
            "gripper": s["gripper"] if include_gripper else None,
        }
    return {"arms": result} if kind == "dual" else result[kind]


@app.post("/api/presets")
async def add(body: Preset):
    try:
        async with lock:
            values = snapshot(body.type, body.gripper)
            p = {"id": uuid.uuid4().hex, "name": body.name, "type": body.type, **values}
            presets.append(p)
            save("presets.json", presets)
            return p
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.patch("/api/presets/{id}")
async def update(id: str, body: dict):
    async with lock:
        p = next((p for p in presets if p["id"] == id), None)
        if p is None:
            raise HTTPException(404)
        try:
            values = snapshot(p["type"]) if body.get("overwrite") else {}
        except ValueError as e:
            raise HTTPException(400, str(e))
        if "name" in body:
            name = str(body["name"]).strip()
            if not name:
                raise HTTPException(400, "名称不能为空")
            p["name"] = name[:80]
        p.update(values)
        save("presets.json", presets)
        return p


@app.delete("/api/presets/{id}")
async def delete(id: str):
    async with lock:
        presets[:] = [p for p in presets if p["id"] != id]
        save("presets.json", presets)
    return {"ok": True}


def validate_pose(p):
    if (
        not isinstance(p, list)
        or len(p) != 6
        or not all(type(v) in (int, float) and math.isfinite(v) for v in p)
    ):
        raise ValueError("位姿必须是六个有限数值")


def execute_preset(id):
    p = next(p for p in presets if p["id"] == id)
    selected = SIDES if p["type"] == "dual" else [p["type"]]
    # Validate both arms before dispatching either target.
    for side in selected:
        a = arms[side]
        if not a.connected or not a.enabled or a.stopped or a.home.running:
            raise ValueError(side + "：连接并使能且回位结束后才能执行点位")
        value = p["arms"][side] if p["type"] == "dual" else p
        validate_pose(value["pose"])
    for side in selected:
        value = p["arms"][side] if p["type"] == "dual" else p
        arms[side].move(value["pose"], offset(side))
        if value.get("gripper") is not None:
            arms[side].grip(value["gripper"])


@app.websocket("/ws")
async def ws(websocket: WebSocket):
    await websocket.accept()
    clients.add(websocket)
    try:
        while True:
            m = await websocket.receive_json()
            try:
                side = m.get("arm", "right")
                if side not in SIDES:
                    raise ValueError("arm 必须为 left 或 right")
                a = arms[side]
                if m["type"] == "target":
                    validate_pose(m["pose"])
                    await call(a.move, m["pose"], offset(side))
                elif m["type"] == "gripper":
                    await call(a.grip, float(m["value"]))
                elif m["type"] == "speed":
                    value = int(m["value"])
                    if not 1 <= value <= 100:
                        raise ValueError("速度范围 1–100")
                    a.speed = value
                elif m["type"] == "preset":
                    await call(execute_preset, m["id"])
                else:
                    raise ValueError("未知命令")
            except Exception as e:
                await websocket.send_json(
                    {"type": "error", "arm": m.get("arm", "right"), "message": str(e)}
                )
    except WebSocketDisconnect:
        pass
    finally:
        clients.discard(websocket)


if (ROOT / "frontend/dist").exists():
    app.mount("/", StaticFiles(directory=ROOT / "frontend/dist", html=True), name="web")
if __name__ == "__main__":
    import sys

    import uvicorn

    if "--mock" in sys.argv:
        for a in arms.values():
            a.mock = True
        camera.configure(True, DATA)
    uvicorn.run(app, host=HOST, port=PORT)
