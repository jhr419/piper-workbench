import * as T from "three";
export type JointGeometry = { xyz: number[]; rpy: number[]; axis: number[] };
/** URDF fixed-axis RPY: Rz(yaw) Ry(pitch) Rx(roll), then local joint rotation. */
export function forwardFrames(
  joints: number[],
  geometry: { joints: JointGeometry[] },
): T.Matrix4[] {
  const frames: T.Matrix4[] = [];
  const chain = new T.Matrix4();
  geometry.joints.forEach((joint, i) => {
    const [x, y, z] = joint.xyz,
      [r, p, yaw] = joint.rpy;
    const origin = new T.Matrix4()
      .makeRotationFromEuler(new T.Euler(r, p, yaw, "ZYX"))
      .setPosition(x, y, z);
    const motion = new T.Matrix4().makeRotationAxis(
      new T.Vector3(...(joint.axis as [number, number, number])).normalize(),
      joints[i],
    );
    chain.multiply(origin).multiply(motion);
    frames.push(chain.clone());
  });
  return frames;
}
