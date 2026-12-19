export type KeyBinding = {
  key: string;
  axis: number;
  direction: number;
  label: string;
  group: "translation" | "rotation" | "gripper";
};
export const KEY_BINDINGS: KeyBinding[] = [
  { key: "W", axis: 0, direction: 1, label: "X+ 前", group: "translation" },
  { key: "S", axis: 0, direction: -1, label: "X− 后", group: "translation" },
  { key: "A", axis: 1, direction: 1, label: "Y+ 左", group: "translation" },
  { key: "D", axis: 1, direction: -1, label: "Y− 右", group: "translation" },
  { key: "R", axis: 2, direction: 1, label: "Z+ 上", group: "translation" },
  { key: "F", axis: 2, direction: -1, label: "Z− 下", group: "translation" },
  { key: "U", axis: 3, direction: -1, label: "RX− 左翻滚", group: "rotation" },
  { key: "O", axis: 3, direction: 1, label: "RX+ 右翻滚", group: "rotation" },
  { key: "I", axis: 4, direction: 1, label: "RY+ 俯仰", group: "rotation" },
  { key: "K", axis: 4, direction: -1, label: "RY− 俯仰", group: "rotation" },
  { key: "J", axis: 5, direction: 1, label: "RZ+ 左偏航", group: "rotation" },
  { key: "L", axis: 5, direction: -1, label: "RZ− 右偏航", group: "rotation" },
  { key: "Z", axis: 6, direction: -1, label: "夹爪闭合", group: "gripper" },
  { key: "X", axis: 6, direction: 1, label: "夹爪张开", group: "gripper" },
];
export const SPEED_PRESETS = [
  { name: "慢速微调", translation: 5, rotation: 5, gripper: 10 },
  { name: "中速", translation: 20, rotation: 15, gripper: 25 },
  { name: "快速", translation: 50, rotation: 30, gripper: 50 },
];
export const KEYBOARD_HZ = 25;
export const DEFAULT_JOG = {
  mode: "step" as "step" | "continuous",
  translation: 10,
  rotation: 5,
};
export const STEP_HOLD_DELAY_MS = 300;
export const STEP_REPEAT_MS = 200;
