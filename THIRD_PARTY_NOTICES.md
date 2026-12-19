# 第三方来源与许可证

项目根目录 MIT 许可证适用于本项目原创代码。第三方模型、库保留各自许可证和版权声明。

| 文件或组件 | 上游来源 | 许可证 |
| --- | --- | --- |
| `config/piper_x.urdf`、`config/piper_x_gripper.xacro`、`config/robot.json` 中的几何参数 | [AgileX agx_arm_urdf](https://github.com/agilexrobotics/agx_arm_urdf/tree/main/piper_x) | MIT，Copyright (c) 2026 aalicecc，全文见 `licenses/agx_arm_urdf-MIT.txt` |
| `config/display_robot.json` 的 Piper 几何参数 | [AgileX piper_ros](https://github.com/agilexrobotics/piper_ros/tree/noetic) | MIT，Copyright (c) 2024 RosenYin，全文见 `licenses/piper_ros-MIT.txt` |
| `piper_control`（安装依赖，不包含源代码副本） | [Reimagine Robotics](https://github.com/Reimagine-Robotics/piper_control) | MIT，Copyright (c) 2025 Reimagine Robotics |

保留 URDF 原始导出器及作者注释。URDF 中的 ROS package 网格引用仅为来源记录，本项目不包含这些网格，也不要求安装 ROS。页面以几何配置生成圆柱体模型。

其他 Python/npm 依赖通过清单安装，其许可证随各自软件包提供；发布打包版本时应检查并保留依赖要求的声明。
