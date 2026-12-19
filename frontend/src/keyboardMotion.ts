import * as T from "three";
import { KEY_BINDINGS } from "./keyboardConfig.ts";
export type JogSettings = {
  mode: "step" | "continuous";
  translation: number;
  rotation: number;
};
export type MotionSpeed = {
  translation: number;
  rotation: number;
  gripper: number;
};
export function isTypingTarget(target: unknown): boolean {
  return !!(target as Element | null)?.closest?.(
    'input,textarea,select,[contenteditable="true"],[role="textbox"]',
  );
}
const orientation = (p: number[]) =>
  new T.Quaternion().setFromEuler(
    new T.Euler(
      T.MathUtils.degToRad(p[3]),
      T.MathUtils.degToRad(p[4]),
      T.MathUtils.degToRad(p[5]),
      "ZYX",
    ),
  );
export function integratePose(
  target: number[],
  velocity: number[],
  dt: number,
  frame: string,
  measured = target,
): number[] {
  const position = new T.Vector3(
      ...(target.slice(0, 3) as [number, number, number]),
    ),
    q = orientation(target),
    basis = orientation(measured);
  const delta = new T.Vector3(
    ...(velocity.slice(0, 3) as [number, number, number]),
  ).multiplyScalar(dt);
  const angular = new T.Vector3(
    ...(velocity.slice(3, 6) as [number, number, number]),
  ).multiplyScalar(T.MathUtils.degToRad(dt));
  if (frame === "tool") {
    delta.applyQuaternion(basis);
    angular.applyQuaternion(basis);
  }
  position.add(delta);
  const angle = angular.length();
  if (angle > 0)
    q.premultiply(
      new T.Quaternion().setFromAxisAngle(angular.clone().normalize(), angle),
    );
  const e = new T.Euler().setFromQuaternion(q.normalize(), "ZYX");
  return [
    position.x,
    position.y,
    position.z,
    ...[e.x, e.y, e.z].map(T.MathUtils.radToDeg),
  ];
}
export class KeyboardMotion {
  pressedKeys = new Set<string>();
  physical = new Set<string>();
  pointers = new Map<number, string>();
  target: number[] | null = null;
  gripperTarget: number | null = null;
  refresh() {
    this.pressedKeys = new Set([...this.physical, ...this.pointers.values()]);
    if (!KEY_BINDINGS.some((b) => b.axis < 6 && this.pressedKeys.has(b.key)))
      this.target = null;
    if (!KEY_BINDINGS.some((b) => b.axis === 6 && this.pressedKeys.has(b.key)))
      this.gripperTarget = null;
  }
  press(key: string, pointer?: number) {
    if (pointer === undefined) this.physical.add(key);
    else this.pointers.set(pointer, key);
    this.refresh();
  }
  release(key: string, pointer?: number) {
    if (pointer === undefined) this.physical.delete(key);
    else this.pointers.delete(pointer);
    this.refresh();
  }
  clear() {
    this.physical.clear();
    this.pointers.clear();
    this.refresh();
    this.target = null;
    this.gripperTarget = null;
  }
  nudge(
    key: string,
    state: { pose: number[] },
    jog: JogSettings,
    frame: string,
  ) {
    const binding = KEY_BINDINGS.find((b) => b.key === key);
    if (!binding || binding.axis >= 6) return undefined;
    const delta = Array(6).fill(0);
    delta[binding.axis] =
      binding.direction * (binding.axis < 3 ? jog.translation : jog.rotation);
    this.target = integratePose(
      this.target || state.pose,
      delta,
      1,
      frame,
      state.pose,
    );
    return this.target;
  }
  step(
    state: { pose: number[]; gripper: number },
    speed: MotionSpeed,
    frame: string,
    dt: number,
    poseEnabled = true,
    gripperEnabled = true,
  ) {
    const axes = Array(7).fill(0);
    for (const b of KEY_BINDINGS)
      if (this.pressedKeys.has(b.key)) axes[b.axis] += b.direction;
    let pose: number[] | undefined, gripper: number | undefined;
    if (poseEnabled && axes.slice(0, 6).some((v) => v !== 0)) {
      const velocity = axes
        .slice(0, 6)
        .map((v, i) => v * (i < 3 ? speed.translation : speed.rotation));
      this.target = integratePose(
        this.target || state.pose,
        velocity,
        dt,
        frame,
        state.pose,
      );
      pose = this.target;
    }
    if (gripperEnabled && axes[6]) {
      this.gripperTarget = T.MathUtils.clamp(
        (this.gripperTarget ?? state.gripper) + axes[6] * speed.gripper * dt,
        0,
        100,
      );
      gripper = this.gripperTarget;
    }
    return { pose, gripper };
  }
}
