"""Run a configured external homing adapter for one selected arm."""

import json
import os
import signal
import subprocess
import time

from .config import ROOT, project_path

REFERENCE = json.loads((ROOT / "config/mock_home.json").read_text())
PROJECT = (
    project_path(os.environ["PIPER_HOME_PROJECT"])
    if os.getenv("PIPER_HOME_PROJECT")
    else None
)


class HomeJob:
    def __init__(self, side="right"):
        self.side = side
        self.label = "左臂" if side == "left" else "右臂"
        self.process = None
        self.output = None
        self.path = None
        self.status = "idle"
        self.message = ""
        self.started = 0

    @property
    def running(self):
        return self.status == "running"

    def start(self, port, mock):
        if self.running:
            raise ValueError("右臂正在初始化回位")
        expected = os.getenv(
            "PIPER_LEFT_HOME_CAN" if self.side == "left" else "PIPER_RIGHT_HOME_CAN",
            "can0" if self.side == "left" else "can1",
        )
        if not mock and port != expected:
            raise ValueError(f"{self.label}初始化要求接口 {expected}")
        self.message = "正在恢复右臂初始位置（含夹爪）"
        self.started = time.monotonic()
        if not mock:
            if PROJECT is None:
                raise ValueError(
                    "请在 .env 配置 PIPER_HOME_PROJECT，指定已验证的单臂回位适配项目"
                )
            script = PROJECT / os.getenv(
                "PIPER_HOME_SCRIPT", "scripts/return_shared_home.sh"
            )
            if not script.is_file():
                raise ValueError("找不到原回位脚本：" + str(script))
            folder = project_path(os.getenv("PIPER_DATA", "data")) / "home_logs"
            folder.mkdir(parents=True, exist_ok=True)
            self.path = folder / (
                time.strftime("%Y%m%d_%H%M%S") + "_" + str(time.time_ns()) + ".log"
            )
            self.output = self.path.open("wb")
            env = os.environ.copy()
            for key in ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV"):
                env.pop(key, None)
            try:
                self.process = subprocess.Popen(
                    [
                        "/bin/bash",
                        str(script),
                        *(
                            ["--right", "--right-can", port]
                            if self.side == "right"
                            else ["--left-can", port]
                        ),
                    ],
                    cwd=PROJECT,
                    env=env,
                    stdout=self.output,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
            except Exception:
                self.output.close()
                self.output = None
                raise
        self.status = "running"

    def finish(self, ok, message):
        self.status = "succeeded" if ok else "failed"
        self.message = message
        if self.output:
            self.output.close()
            self.output = None

    def poll(self):
        if not self.running or not self.process:
            return
        code = self.process.poll()
        if code is not None:
            detail = self.path.read_text(errors="replace")[-6000:] if self.path else ""
            self.finish(
                code == 0,
                "右臂初始化完成，已确认稳定到位"
                if code == 0
                else "右臂初始化失败：" + detail.strip()[-1800:],
            )
            self.process = None
        elif time.monotonic() - self.started > 120:
            self.cancel()
            self.status = "failed"
            self.message = "右臂初始化超时，已终止回位进程"

    def cancel(self):
        if not self.running:
            return
        if self.process and self.process.poll() is None:
            os.killpg(self.process.pid, signal.SIGINT)
            try:
                self.process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                os.killpg(self.process.pid, signal.SIGKILL)
                self.process.wait(timeout=1)
        self.process = None
        if self.output:
            self.output.close()
            self.output = None
        self.status = "cancelled"
        self.message = "右臂初始化已中止"

    def snapshot(self):
        return {
            "status": self.status,
            "message": self.message.replace("右臂", self.label),
            "log": str(self.path) if self.path else None,
        }
