import assert from "node:assert/strict";
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { useKeyboardControl } from "../src/useKeyboardControl.ts";
const dom = new JSDOM(
  '<div id="root"></div><input id="field"/><textarea></textarea><select></select>',
  { pretendToBeVisual: true },
);
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const sample = {
  connected: true,
  enabled: true,
  stopped: false,
  pose: [300, 0, 300, 0, 0, 0],
  gripper: 50,
  home: { status: "idle" },
};
const messages = [],
  tiers = [],
  stops = [];
let current,
  focused = "right",
  emergencies = 0,
  jog = undefined,
  inputMode = "keyboard";
function Harness() {
  const [arm, setArm] = useState("right");
  focused = arm;
  current = useKeyboardControl({
    arm,
    mode: "dual",
    frame: "base",
    states: { left: sample, right: sample },
    online: true,
    inputMode,
    jog,
    speed: { translation: 10, rotation: 10, gripper: 10 },
    send: (m) => messages.push(m),
    onTarget: () => {},
    onStop: (a) => stops.push(a),
    onSwitch: () => setArm((v) => (v === "left" ? "right" : "left")),
    onPreset: (i) => tiers.push(i),
    onEmergency: () => emergencies++,
  });
  return React.createElement("span", null, current.pressed.join(","));
}
const root = createRoot(document.getElementById("root"));
await act(async () => root.render(React.createElement(Harness)));
const event = (type, code, target = window, extra = {}) => {
  const e = new window.KeyboardEvent(type, {
    code,
    bubbles: true,
    cancelable: true,
    ...extra,
  });
  target.dispatchEvent(e);
  return e;
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
await act(async () => {
  event("keydown", "KeyW");
  event("keydown", "KeyA");
  event("keydown", "KeyI");
  await pause(100);
});
assert(
  current.pressed.includes("W") &&
    current.pressed.includes("A") &&
    current.pressed.includes("I"),
);
assert(
  messages.some(
    (m) =>
      m.arm === "right" && m.pose[0] > 300 && m.pose[1] > 0 && m.pose[4] > 0,
  ),
);
await act(async () => {
  for (const code of ["KeyW", "KeyA", "KeyI"]) event("keyup", code);
});
const count = messages.length;
await act(async () => pause(100));
assert.equal(messages.length, count);
assert.equal(current.pressed.length, 0);
for (const tag of ["input", "textarea", "select"]) {
  const field = document.querySelector(tag);
  await act(async () => {
    field.focus();
    event("keydown", "KeyW", field);
    await pause(60);
  });
  assert.equal(messages.length, count, tag);
  assert.equal(current.pressed.length, 0);
}
document.activeElement.blur();
await act(async () => {
  event("keydown", "Digit2");
  event("keydown", "Digit3");
  event("keydown", "Digit1");
});
assert.deepEqual(tiers, [1, 2, 0]);
await act(async () => {
  event("keydown", "KeyW");
  event("keydown", "Tab");
});
assert.equal(focused, "left");
assert.equal(current.pressed.length, 0);
const switched = messages.length;
await act(async () => {
  event("keydown", "KeyR");
  await pause(70);
  event("keyup", "KeyR");
});
assert(messages.slice(switched).every((m) => m.arm === "left"));
assert(messages.length > switched);
await act(async () => {
  event("keydown", "KeyW");
  window.dispatchEvent(new window.Event("blur"));
});
assert.equal(current.pressed.length, 0);
let after = messages.length;
await act(async () => pause(80));
assert.equal(messages.length, after);
await act(async () => {
  event("keydown", "KeyW");
  Object.defineProperty(document, "hidden", {
    value: true,
    configurable: true,
  });
  document.dispatchEvent(new window.Event("visibilitychange"));
});
assert.equal(current.pressed.length, 0);
Object.defineProperty(document, "hidden", { value: false, configurable: true });
await act(async () => {
  event("keydown", "KeyW");
  document.getElementById("field").focus();
});
assert.equal(current.pressed.length, 0);
await act(async () => {
  event("keydown", "Space", document.getElementById("field"));
  event("keydown", "Space", window, { repeat: true });
});
assert.equal(emergencies, 1);
assert.equal(current.pressed.length, 0);
await act(async () => {
  current.press("X", 8);
  await pause(70);
  current.release("X", 8);
});
assert(messages.some((m) => m.type === "gripper" && m.value > 50));
assert.equal(current.pressed.length, 0);
document.activeElement.blur();
jog = { mode: "step", translation: 12, rotation: 8 };
await act(async () => root.render(React.createElement(Harness)));
messages.length = 0;
await act(async () => {
  event("keydown", "KeyW");
  event("keyup", "KeyW");
});
assert.equal(messages.length, 1, "fast tap sends exactly one complete step");
assert.equal(messages[0].pose[0], 312);
let tapped = messages.length;
await act(async () => pause(100));
assert.equal(messages.length, tapped, "no sends after release");
messages.length = 0;
await act(async () => {
  event("keydown", "KeyW");
  await pause(370);
  event("keyup", "KeyW");
});
assert.equal(
  messages.length,
  2,
  "hold sends initial step then repeats after 300ms",
);
assert.equal(messages[1].pose[0], 324);
messages.length = 0;
await act(async () => {
  current.press("U", 9);
  current.release("U", 9);
});
assert.equal(messages.length, 1);
assert(
  Math.abs(messages[0].pose[3] + 8) < 1e-8,
  "virtual quick tap uses full rotation step",
);
messages.length = 0;
await act(async () => {
  event("keydown", "KeyW");
  event("keydown", "KeyI");
  event("keyup", "KeyW");
  event("keyup", "KeyI");
});
assert.equal(messages.length, 2);
assert.equal(messages[1].pose[0], 312);
assert(Math.abs(messages[1].pose[4] - 8) < 1e-8);
messages.length = 0;
await act(async () => {
  const field = document.getElementById("field");
  field.focus();
  event("keydown", "KeyW", field);
  event("keyup", "KeyW", field);
});
assert.equal(messages.length, 0, "step taps cannot escape form suppression");
console.log(
  "PASS: step mode quick physical/virtual taps, configurable magnitudes, held repeat timing, multi-key axes and form suppression.",
);
document.activeElement.blur();
await act(async () => event("keydown", "KeyW"));
inputMode = "marker";
await act(async () => root.render(React.createElement(Harness)));
assert.equal(current.pressed.length, 0);
const markerCount = messages.length,
  markerArm = focused,
  markerTier = tiers.length;
await act(async () => {
  event("keydown", "KeyW");
  event("keydown", "KeyX");
  event("keydown", "Tab");
  event("keydown", "Digit2");
  await pause(90);
});
assert.equal(messages.length, markerCount);
assert.equal(focused, markerArm);
assert.equal(tiers.length, markerTier);
assert.equal(current.enabled, false);
await act(async () => event("keydown", "Space"));
assert.equal(emergencies, 2);
inputMode = "keyboard";
await act(async () => root.render(React.createElement(Harness)));
await act(async () => {
  event("keydown", "KeyW");
  event("keyup", "KeyW");
});
assert.equal(messages.length, markerCount + 1);
console.log(
  "PASS: marker switch clears held keys, suppresses all keyboard motion/Tab/speed, retains Space and resumes keyboard cleanly.",
);
await act(async () => root.unmount());
dom.window.close();
console.log(
  "PASS: real React hook events: combined keys/HUD state, release stops sends, forms, speed shortcuts, Tab routing, blur, visibility, focus-in and Space clear.",
);
