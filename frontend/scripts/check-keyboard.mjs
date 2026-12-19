import assert from "node:assert/strict";
import * as T from "three";
import { KEY_BINDINGS, SPEED_PRESETS } from "../src/keyboardConfig.ts";
import {
  KeyboardMotion,
  integratePose,
  isTypingTarget,
} from "../src/keyboardMotion.ts";
const state = { pose: [300, 0, 300, 0, 0, 0], gripper: 50 },
  speed = { translation: 10, rotation: 10, gripper: 10 };
assert.equal(new Set(KEY_BINDINGS.map((b) => b.key)).size, 14);
for (const b of KEY_BINDINGS) {
  const motion = new KeyboardMotion();
  motion.press(b.key);
  assert(motion.pressedKeys.has(b.key));
  const next = motion.step(state, speed, "base", 0.04);
  const delta =
    b.axis === 6
      ? next.gripper - state.gripper
      : next.pose[b.axis] - state.pose[b.axis];
  assert.equal(Math.sign(delta), b.direction, b.key);
  motion.release(b.key);
  assert.equal(motion.pressedKeys.size, 0);
  assert.deepEqual(motion.step(state, speed, "base", 0.04), {
    pose: undefined,
    gripper: undefined,
  });
}
const motion = new KeyboardMotion();
for (const key of ["W", "A", "I"]) motion.press(key);
const combined = motion.step(state, speed, "base", 0.04);
assert(combined.pose[0] > 300 && combined.pose[1] > 0 && combined.pose[4] > 0);
motion.clear();
assert.equal(motion.pressedKeys.size, 0);
assert.equal(motion.target, null);
motion.press("W");
motion.press("S");
assert.equal(motion.step(state, speed, "base", 0.04).pose, undefined);
motion.clear();
motion.press("W");
motion.press("W", 7);
motion.release("W", 7);
assert(motion.pressedKeys.has("W"));
motion.release("W");
assert.equal(motion.pressedKeys.size, 0);
const p = [0, 0, 0, 10, 20, 90],
  q = (v) =>
    new T.Quaternion().setFromEuler(
      new T.Euler(...v.slice(3).map(T.MathUtils.degToRad), "ZYX"),
    );
const tool = integratePose(p, [10, 0, 0, 0, 0, 0], 0.04, "tool");
const expected = new T.Vector3(0.4, 0, 0).applyQuaternion(q(p));
assert(expected.distanceTo(new T.Vector3(...tool.slice(0, 3))) < 1e-10);
const r = integratePose(p, [0, 0, 0, 10, 0, 0], 0.04, "tool");
const wanted = q(p).multiply(
  new T.Quaternion().setFromAxisAngle(
    new T.Vector3(1, 0, 0),
    T.MathUtils.degToRad(0.4),
  ),
);
assert(q(r).angleTo(wanted) < 1e-7);
for (const selector of [
  "input",
  "textarea",
  "select",
  '[contenteditable="true"]',
])
  assert(
    isTypingTarget({ closest: (s) => (s.includes(selector) ? {} : null) }),
  );
assert(!isTypingTarget({ closest: () => null }));
assert(!isTypingTarget(null));
assert(
  SPEED_PRESETS[0].translation < SPEED_PRESETS[1].translation &&
    SPEED_PRESETS[1].translation < SPEED_PRESETS[2].translation,
);
console.log(
  "PASS: all 14 key directions, multi-key integration, opposite cancellation, virtual/physical overlap, Base/Tool rigid rotations, form detection and release.",
);

for (const b of KEY_BINDINGS.filter((b) => b.axis < 6)) {
  const m = new KeyboardMotion();
  const p = m.nudge(
    b.key,
    state,
    { mode: "step", translation: 12, rotation: 8 },
    "base",
  );
  assert(
    Math.abs(
      p[b.axis] - state.pose[b.axis] - b.direction * (b.axis < 3 ? 12 : 8),
    ) < 1e-8,
    b.key,
  );
}
console.log(
  "PASS: configurable full-step magnitude for all 12 pose directions.",
);
