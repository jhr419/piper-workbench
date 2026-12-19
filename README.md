# PiPER Web 工作台

基于 FastAPI、React、Three.js 的单/双臂机器人工作台。支持 Linux CAN 真机控制，也可在无机械臂的电脑上运行 Mock。

- 单臂/双臂视图，左右臂独立连接、TCP 偏移、速度与预设；支持双臂点位。
- 按 URDF 尺寸构建的圆柱体数字孪生、夹爪开合和实时关节反馈。Mock 使用 PiPER-X 几何；真机显示使用 Piper 几何配置，部署时应核对实际型号。
- 键盘 6-DoF 与 Interactive Marker 两种输入模式；Base/Tool 坐标系、可调平移/旋转步长及连续移动。
- 左腕、头部、右腕三路 RGB + Depth 监控；支持 RealSense SDK 和通用 V4L2 摄像头。
- 手动摆位保存点位、独立夹爪控制、单臂回位适配接口和全局软件急停。

## 目录

```text
backend/           FastAPI、机器人适配、相机与深度流
frontend/          React / TypeScript / Three.js 页面
config/            公开几何参数、URDF、Mock 初始化示例
scripts/           启动、开发、CAN 与相机配置迁移工具
tests/             Mock API、回位进程、运动学回归验证
data/.gitkeep      本地运行数据目录，其余内容不提交
.env.example       环境配置模板
LICENSE            项目 MIT 许可证
THIRD_PARTY_NOTICES.md  上游模型来源与许可证
```

## 环境与安装

需要 Python 3.10+、Node.js 24+、npm 10+、Git。真机使用 Linux、SocketCAN 和对应 USB-CAN 适配器；Linux 上按发行版安装 `python3-venv`、`iproute2`。Mock 支持 macOS/Linux。

```bash
cp .env.example .env
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
```

`requirements.txt` 将 `piper_control` 固定到 [Reimagine Robotics 上游](https://github.com/Reimagine-Robotics/piper_control)的提交 `d82fc9f2c572baf7923ae3b7b60ae5a150d62404`，使用 pip 的 Git URL 安装，底层 SDK 由其依赖声明安装。首次启动脚本也会检查依赖并安装缺失环境，需要联网。

RealSense RGB + Depth 是可选能力，使用 SDK 时另装：

```bash
.venv/bin/python -m pip install -r backend/requirements-realsense.txt
```

还需安装适合发行版的 librealsense/USB 设备权限规则。未安装 SDK 时仍可使用 Mock 或通用摄像头。不要同时让其他程序占用同一相机。

## 快速启动

无真机体验：

```bash
./scripts/start_mock.sh
```

打开 `http://localhost:8000`。在页面选择 Mock CAN 口，连接并使能后即可操作。Mock 相机和深度图是合成画面。脚本从任意工作目录调用均可；前端缺少 `dist/index.html` 时自动构建，已有构建产物时直接使用。修改前端源码后请手动重新构建。

Linux 真机：

```bash
./scripts/setup_can.sh --check
# 确认左右臂物理设备与接口对应关系后，再分别激活：
sudo ./scripts/setup_can.sh can0 1000000
sudo ./scripts/setup_can.sh can1 1000000
./scripts/start.sh
```

在 `.env` 设置 `PIPER_MOCK=0`。页面为每条臂选择对应 CAN 口；首次操作使用低速并确认运动空间。软件急停不能替代实体急停。

单端口模式由后端同时提供页面、API、WebSocket 和相机流，默认监听 `0.0.0.0:8000`。`PORT=8010 ./scripts/start_mock.sh` 可临时改端口。只提供给可信局域网，本项目没有用户鉴权或 TLS。

Mac 网线直连 Linux 时，给两台电脑配置同一网段的不同地址，在 Mac Chrome 打开 `http://<LINUX_HOST_IP>:8000`。确认 Linux 防火墙允许该端口、服务监听 `0.0.0.0`，并关闭会劫持局域网请求的代理；`localhost` 指的是浏览器所在的电脑。

开发热更新：

```bash
PIPER_MOCK=1 ./scripts/dev.sh
```

页面地址以 Vite 终端输出为准（默认 5173），API 和 WebSocket 代理到后端。`.env` 中的 `PORT` 同时影响后端与代理；外部后端可用 `VITE_BACKEND_URL` 覆盖代理地址。Ctrl+C 关闭两个进程。

## 键盘与 Marker

选择“键盘”模式后，实体键盘或屏幕按键驱动当前臂；输入框聚焦时不发送运动指令。失焦、切换模式或切换机械臂会清除按键状态。

| 按键 | 功能 |
| --- | --- |
| W / S | X+ / X− |
| A / D | Y+ / Y− |
| R / F | Z+ / Z− |
| U / O | RX− / RX+ |
| I / K | RY+ / RY− |
| J / L | RZ+ / RZ− |
| Z / X | 夹爪闭合 / 张开 |
| 1 / 2 / 3 | 慢 / 中 / 快速度档 |
| Tab | 双臂键盘模式切换当前臂 |
| Space | 全局软件急停 |

可切换 Base/Tool 坐标系、步进/连续模式，平移默认 10 mm、旋转默认 5°，页面可调整并保存在浏览器。步进长按 300 ms 后每 200 ms 重复一次。Marker 模式可拖动三轴箭头与旋转环，拖动时暂停视角旋转。

## 配置与数据

`.env` 只留在本机，环境变量优先于 `.env`。相对数据路径以项目根目录为基准。

| 配置 | 默认值 / 说明 |
| --- | --- |
| HOST / PORT | `0.0.0.0` / `8000` |
| PIPER_MOCK | `0` 真机，`1` Mock |
| PIPER_DATA | `data`，预设、设置、相机绑定与回位日志保存目录 |
| PIPER_HOME_PROJECT | 可选，外部回位适配项目路径；空值时禁用真机回位 |
| PIPER_HOME_SCRIPT | 相对外部项目的 `scripts/return_shared_home.sh` |
| PIPER_LEFT_HOME_CAN / PIPER_RIGHT_HOME_CAN | 回位适配器的接口身份校验，默认 `can0` / `can1` |
| VITE_BACKEND_URL | 开发代理地址，可留空 |

TCP 偏移在页面设置中按左右臂分别保存，单位 mm，表示法兰坐标系下的工具平移量，默认 `[0, 0, 142.5]`。更换夹具后需重新测量。界面位姿单位为 mm/°，关节反馈内部使用 rad。

顶部相机卡片支持展开/折叠，RGB 与 Depth 分别绑定。使用刷新/选择设备将实际相机映射到左腕、头部、右腕；不要把某台机器的 `/dev/videoN` 当作通用默认值。选中 RealSense RGB 会自动关联同一序列号深度源。通用 V4L2 深度源需显式选择，伪彩深度仅供观察，不用于距离测量。槽位保存在 `camera_slots.json` 和 `camera_depth_slots.json`；设备断开后检查线缆、USB 带宽、电源和权限。

旧 V4L2 绑定可在服务停止后迁移为 SDK 相机绑定：

```bash
.venv/bin/python scripts/migrate_realsense_slots.py data
```

迁移仅在能唯一匹配每个物理设备时写入文件；执行前备份本地绑定配置。

### 单臂初始化适配

仓库不包含现场回位轨迹。Mock 使用 `config/mock_home.json` 的示例位置，该文件不作为真机轨迹。

真机回位需自行提供并验证外部脚本，设置 `PIPER_HOME_PROJECT`。适配器在该项目目录中运行：右臂传入 `--right --right-can <接口>`，左臂传入 `--left-can <接口>`。脚本必须仅操作指定机械臂、校验设备身份、稳定到位后返回 0，失败返回非零，并响应 SIGINT。界面停止会终止整个脚本进程组；120 秒未完成会超时中止。日志保存在数据目录 `home_logs/`。首次接入前人工审核脚本和轨迹，再在安全环境验证。

## 验证与贡献

```bash
.venv/bin/python -m pip install -r backend/requirements-dev.txt
PYTHONDONTWRITEBYTECODE=1 .venv/bin/python -m unittest discover -s tests -v
npm --prefix frontend run test:keyboard
npm --prefix frontend run test:kinematics
npm --prefix frontend run build
```

Python 使用 Ruff 格式，前端使用 Prettier。运行数据、依赖、构建产物和 `.env` 均被忽略。提交前检查 `git status --short --untracked-files=all`，确认没有现场点位、相机序列号、个人路径或凭据。

项目代码采用 MIT；上游模型及许可证见 [第三方声明](THIRD_PARTY_NOTICES.md)。

## 开发需求归档

项目开发阶段使用的原始需求与增量文档见 [需求文档目录](docs/requirements/README.md)。
