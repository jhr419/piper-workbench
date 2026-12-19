import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "three";
import { forwardFrames } from "../src/kinematics.ts";
const read = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const geometry = read("../../config/display_robot.json"),
  sample = read("../../tests/right-home-feedback.json");
const frames = forwardFrames(sample.joints, geometry),
  flange = frames[5];
const tcp = flange
  .clone()
  .multiply(
    new T.Matrix4().makeTranslation(
      ...sample.tcp_offset_mm.map((v) => v / 1000),
    ),
  );
const expected = new T.Matrix4()
  .makeRotationFromEuler(
    new T.Euler(
      ...sample.tcp_pose_mm_deg.slice(3).map(T.MathUtils.degToRad),
      "ZYX",
    ),
  )
  .setPosition(...sample.tcp_pose_mm_deg.slice(0, 3).map((v) => v / 1000));
const deltaMM =
  new T.Vector3()
    .setFromMatrixPosition(tcp)
    .distanceTo(new T.Vector3().setFromMatrixPosition(expected)) * 1000;
const angleDeg = T.MathUtils.radToDeg(
  new T.Quaternion()
    .setFromRotationMatrix(tcp)
    .angleTo(new T.Quaternion().setFromRotationMatrix(expected)),
);
assert(deltaMM < 0.5, `TCP mismatch ${deltaMM} mm`);
assert(angleDeg < 0.02, `Orientation mismatch ${angleDeg} deg`);
const q6 = [...sample.joints];
q6[5] += 0.5;
const f6 = forwardFrames(q6, geometry)[5];
assert(
  new T.Vector3()
    .setFromMatrixPosition(f6)
    .distanceTo(new T.Vector3().setFromMatrixPosition(flange)) < 1e-10,
  "J6 rotation must keep flange origin fixed",
);
assert(
  Math.abs(
    new T.Quaternion()
      .setFromRotationMatrix(f6)
      .angleTo(new T.Quaternion().setFromRotationMatrix(flange)) - 0.5,
  ) < 1e-8,
  "J6 must rotate the flange about its local axis",
);
const q5 = [...sample.joints];
q5[4] += 0.5;
const f5 = forwardFrames(q5, geometry)[5];
assert(
  new T.Vector3()
    .setFromMatrixPosition(f5)
    .distanceTo(new T.Vector3().setFromMatrixPosition(flange)) > 0.04,
  "J5 must move the 91 mm wrist lever",
);
console.log(
  `PASS: actual feedback TCP error ${deltaMM.toFixed(3)} mm, rotation error ${angleDeg.toFixed(4)} deg; J5/J6 axis checks passed.`,
);
