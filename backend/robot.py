import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation as R

from .home import REFERENCE, HomeJob


def rotation(rpy):
    return R.from_euler("xyz", rpy).as_matrix()


def transform(pose):
    t = np.eye(4)
    t[:3, :3] = R.from_euler("xyz", pose[3:], degrees=True).as_matrix()
    t[:3, 3] = pose[:3]
    return t


def pose(t):
    return [
        float(v)
        for v in [*t[:3, 3], *R.from_matrix(t[:3, :3]).as_euler("xyz", degrees=True)]
    ]


def fk(q, geometry):
    t = np.eye(4)
    for a, j in zip(q, geometry["joints"]):
        o = np.eye(4)
        o[:3, 3] = np.array(j["xyz"]) * 1000
        o[:3, :3] = rotation(j["rpy"])
        t = t @ o
        z = np.eye(4)
        z[:3, :3] = R.from_rotvec([0, 0, a]).as_matrix()
        t = t @ z
    return t


class Robot:
    def __init__(self, mock, geometry, side="right"):
        self.side = side
        self.home = HomeJob(side)
        self.mock = mock
        self.g = geometry
        self.device = None
        self.connected = False
        self.enabled = False
        self.stopped = False
        self.speed = 25
        self.port = ""
        self.q = np.array([0, 1.1, -1.1, 0, 0.3, 0.0])
        self.gripper = 50.0
        self.target = None

    def ports(self):
        if self.mock:
            return [
                {"name": "mock_can_left", "address": "模拟左臂"},
                {"name": "mock_can_right", "address": "模拟右臂"},
            ]
        from piper_control import piper_connect

        return [{"name": a, "address": b} for a, b in piper_connect.find_ports()]

    def connect(self, port):
        if self.connected:
            raise ValueError("请先断开当前连接")
        if not self.mock:
            from piper_control import piper_connect
            from piper_control import piper_interface as pi

            ports = piper_connect.find_ports()
            if port not in [p[0] for p in ports]:
                raise ValueError("CAN 口不存在")
            piper_connect.activate([p for p in ports if p[0] == port])
            self.device = pi.PiperInterface(
                can_port=port, piper_arm_type=pi.PiperArmType.PIPER_X
            )
        self.connected = True
        self.port = port
        self.target = None

    def action(self, action):
        if not self.connected:
            raise ValueError("请先连接机械臂")
        if self.home.running:
            if action not in ("disconnect", "disable", "estop"):
                raise ValueError("初始化回位中，请等待完成或按急停中止")
            # Stop immediately, then end the script owner and reassert stop/disable.
            if self.device and action == "estop":
                self.device.piper.MotionCtrl_1(0x01, 0, 0)
            self.home.cancel()
            self.target = None
            if self.device:
                self.device.piper.MotionCtrl_1(0x01, 0, 0)
                self.device.disable_arm()
                self.device.disable_gripper()
            self.enabled = False
            self.stopped = True
        if action == "home":
            self.home.start(self.port, self.mock)
            self.target = None
            if self.mock:
                self.enabled = True
                self.stopped = False
                self.target = np.array(REFERENCE["joints"])
                self.gripper = REFERENCE["gripper_mm"]
            return
        if action == "disconnect":
            if self.device:
                self.device.piper.DisconnectPort()
            self.device = None
            self.connected = False
            self.enabled = False
            self.target = None
            return
        if action in ("disable", "estop"):
            self.target = None
            self.enabled = False
            self.stopped = self.stopped or action == "estop"
            if self.device:
                if action == "estop":
                    self.device.piper.MotionCtrl_1(0x01, 0, 0)
                self.device.disable_arm()
                self.device.disable_gripper()
        elif action in ("enable", "reset"):
            if self.device:
                from piper_control import piper_init
                from piper_control import piper_interface as pi

                if self.stopped:
                    self.device.piper.MotionCtrl_1(0x02, 0, 0)
                if action == "reset":
                    piper_init.reset_arm(self.device, move_mode=pi.MoveMode.POSITION)
                else:
                    piper_init.enable_arm(self.device, move_mode=pi.MoveMode.POSITION)
                piper_init.enable_gripper(self.device)
                self.device.set_arm_mode(
                    speed=self.speed, move_mode=pi.MoveMode.POSITION
                )
            self.enabled = True
            self.stopped = False
            self.target = None

    def read(self, offset):
        self.home.poll()
        if self.device:
            self.q = np.array(self.device.get_joint_positions())
            self.gripper = self.device.get_gripper_state()[0] * 1000
            p = self.device.get_end_effector_pose()
            t = transform([*(np.array(p[:3]) * 1000), *np.rad2deg(p[3:])])
            self.enabled = self.device.is_arm_enabled()
        else:
            if self.connected and self.enabled and self.target is not None:
                self.q += (self.target - self.q) * min(0.3, self.speed / 100)
            t = fk(self.q, self.g)
            if (
                self.home.running
                and self.mock
                and self.target is not None
                and np.max(np.abs(self.q - self.target)) < 0.005
            ):
                self.home.finish(True, "右臂初始化完成（Mock）")
                self.target = None
        tcp = t.copy()
        tcp[:3, 3] += t[:3, :3] @ np.array(offset)
        return {
            "connected": self.connected,
            "enabled": self.enabled,
            "stopped": self.stopped,
            "mock": self.mock,
            "port": self.port,
            "speed": self.speed,
            "home": self.home.snapshot(),
            "joints": self.q.tolist(),
            "gripper": self.gripper,
            "pose": pose(tcp),
        }

    def move(self, target, offset):
        if self.home.running:
            raise ValueError("初始化回位中，暂不接受位姿目标")
        if not self.connected or not self.enabled or self.stopped:
            raise ValueError("连接并使能后才能发送目标")
        t = transform(target)
        t[:3, 3] -= t[:3, :3] @ np.array(offset)
        if self.device:
            from piper_control import piper_interface as pi

            p = pose(t)
            self.device.set_arm_mode(speed=self.speed, move_mode=pi.MoveMode.POSITION)
            self.device.command_cartesian_position(
                [*(np.array(p[:3]) / 1000), *np.deg2rad(p[3:])]
            )
        else:

            def err(q):
                f = fk(q, self.g)
                return np.r_[
                    (f[:3, 3] - t[:3, 3]) / 300,
                    R.from_matrix(t[:3, :3].T @ f[:3, :3]).as_rotvec(),
                ]

            bounds = np.array([j["limits"] for j in self.g["joints"]]).T
            self.target = least_squares(
                err,
                np.clip(self.q, bounds[0] + 1e-6, bounds[1] - 1e-6),
                bounds=bounds,
                max_nfev=40,
            ).x

    def grip(self, value):
        if self.home.running:
            raise ValueError("初始化回位中，夹爪由回位脚本控制")
        if not self.enabled:
            raise ValueError("请先使能")
        if not 0 <= value <= 100:
            raise ValueError("夹爪范围 0–100 mm")
        if self.device:
            self.device.command_gripper(position=value / 1000, effort=1)
        else:
            self.gripper = value
