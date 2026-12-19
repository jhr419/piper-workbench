import { useEffect, useRef, useState, useCallback } from "react";
import {
  KEY_BINDINGS,
  KEYBOARD_HZ,
  STEP_HOLD_DELAY_MS,
  STEP_REPEAT_MS,
} from "./keyboardConfig.ts";
import { KeyboardMotion, isTypingTarget } from "./keyboardMotion.ts";
import type { MotionSpeed, JogSettings } from "./keyboardMotion.ts";
type Side = "left" | "right";
type Options = {
  arm: Side;
  mode: string;
  frame: string;
  inputMode?: "keyboard" | "marker";
  states: any;
  online: boolean;
  speed: MotionSpeed;
  jog?: JogSettings;
  send: (m: any) => void;
  onTarget: (arm: Side, p: number[]) => void;
  onStop: (arm: Side) => void;
  onSwitch: () => void;
  onPreset: (index: number) => void;
  onEmergency: () => void;
};
export function useKeyboardControl(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const motion = useRef(new KeyboardMotion());
  const repeatAt = useRef(0);
  const [pressed, setPressed] = useState<string[]>([]);
  const allowed = () => {
    const o = latest.current,
      a = o.states[o.arm];
    return (
      o.inputMode !== "marker" &&
      o.online &&
      a.connected &&
      a.enabled &&
      !a.stopped &&
      a.home?.status !== "running"
    );
  };
  const publish = () => setPressed([...motion.current.pressedKeys]);
  const clear = useCallback(() => {
    motion.current.clear();
    repeatAt.current = 0;
    setPressed([]);
    latest.current.onStop(latest.current.arm);
  }, []);
  const press = useCallback((key: string, pointer?: number) => {
    if (!allowed()) return;
    const fresh = !motion.current.pressedKeys.has(key);
    motion.current.press(key, pointer);
    publish();
    const o = latest.current;
    if (fresh && o.jog?.mode === "step") {
      const pose = motion.current.nudge(key, o.states[o.arm], o.jog, o.frame);
      if (pose) {
        o.onTarget(o.arm, pose);
        o.send({ type: "target", arm: o.arm, pose });
        repeatAt.current = performance.now() + STEP_HOLD_DELAY_MS;
      }
    }
  }, []);
  const release = useCallback((key: string, pointer?: number) => {
    const hadPose = motion.current.target !== null;
    motion.current.release(key, pointer);
    publish();
    if (hadPose && motion.current.target === null)
      latest.current.onStop(latest.current.arm);
    if (motion.current.pressedKeys.size === 0)
      latest.current.onStop(latest.current.arm);
  }, []);
  useEffect(() => {
    clear();
  }, [
    options.arm,
    options.mode,
    options.inputMode,
    options.frame,
    options.jog?.mode,
    options.jog?.translation,
    options.jog?.rotation,
    clear,
  ]);
  const a = options.states[options.arm];
  useEffect(() => {
    if (!allowed()) clear();
  }, [
    options.online,
    a.connected,
    a.enabled,
    a.stopped,
    a.home?.status,
    clear,
  ]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        e.preventDefault();
        if (!e.repeat) {
          clear();
          latest.current.onEmergency();
        }
        return;
      }
      if (latest.current.inputMode === "marker") return;
      if (
        e.isComposing ||
        isTypingTarget(e.target) ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      )
        return;
      if (e.code === "Tab" && latest.current.mode === "dual") {
        e.preventDefault();
        if (!e.repeat) {
          clear();
          latest.current.onSwitch();
        }
        return;
      }
      if (/^Digit[123]$/.test(e.code)) {
        e.preventDefault();
        if (!e.repeat) latest.current.onPreset(Number(e.code.slice(-1)) - 1);
        return;
      }
      const key = e.code.startsWith("Key") ? e.code.slice(3) : "";
      if (KEY_BINDINGS.some((b) => b.key === key)) {
        e.preventDefault();
        if (!e.repeat) press(key);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (latest.current.inputMode === "marker") return;
      const key = e.code.startsWith("Key") ? e.code.slice(3) : "";
      if (KEY_BINDINGS.some((b) => b.key === key)) {
        if (!isTypingTarget(e.target)) e.preventDefault();
        release(key);
      }
    };
    const visibility = () => {
      if (document.hidden) clear();
    };
    const focus = (e: FocusEvent) => {
      if (isTypingTarget(e.target)) clear();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", visibility);
    document.addEventListener("focusin", focus);
    let previous = performance.now();
    const timer = setInterval(() => {
      const now = performance.now(),
        dt = Math.min((now - previous) / 1000, 1 / KEYBOARD_HZ);
      previous = now;
      if (motion.current.pressedKeys.size === 0) return;
      if (!allowed()) {
        clear();
        return;
      }
      const o = latest.current,
        s = o.states[o.arm];
      let pose: number[] | undefined, gripper: number | undefined;
      if (o.jog?.mode === "step") {
        if (now >= repeatAt.current) {
          pose = motion.current.step(
            s,
            {
              translation: o.jog.translation,
              rotation: o.jog.rotation,
              gripper: 0,
            },
            o.frame,
            1,
            true,
            false,
          ).pose;
          repeatAt.current = now + STEP_REPEAT_MS;
        }
        gripper = motion.current.step(
          s,
          o.speed,
          o.frame,
          dt,
          false,
          true,
        ).gripper;
      } else {
        const result = motion.current.step(s, o.speed, o.frame, dt);
        pose = result.pose;
        gripper = result.gripper;
      }
      if (pose) {
        o.onTarget(o.arm, pose);
        o.send({ type: "target", arm: o.arm, pose });
      }
      if (gripper !== undefined)
        o.send({ type: "gripper", arm: o.arm, value: gripper });
    }, 1000 / KEYBOARD_HZ);
    return () => {
      clearInterval(timer);
      motion.current.clear();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", visibility);
      document.removeEventListener("focusin", focus);
    };
  }, [clear, press, release]);
  return { pressed, press, release, clear, enabled: allowed() };
}
