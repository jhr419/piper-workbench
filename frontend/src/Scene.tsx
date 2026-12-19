import { useMemo, useRef, useEffect, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls, Grid, Html } from "@react-three/drei";
import * as T from "three";
import displayRobot from "../../config/display_robot.json";
import { forwardFrames } from "./kinematics";
const colors = ["#f06c79", "#63cfad", "#65a7ff"];
type V = [number, number, number];
export function matrix(p: number[]) {
  return new T.Matrix4()
    .makeRotationFromEuler(
      new T.Euler(...(p.slice(3).map(T.MathUtils.degToRad) as V), "ZYX"),
    )
    .setPosition(...(p.slice(0, 3).map((v) => v / 1000) as V));
}
function Link({ a, b }: { a: T.Vector3; b: T.Vector3 }) {
  const d = b.clone().sub(a);
  if (d.length() < 1e-6) return null;
  const mid = a.clone().add(b).multiplyScalar(0.5);
  return (
    <mesh
      position={mid}
      quaternion={new T.Quaternion().setFromUnitVectors(
        new T.Vector3(0, 1, 0),
        d.clone().normalize(),
      )}
    >
      <cylinderGeometry
        args={[0.024, 0.028, Math.max(d.length(), 0.005), 24]}
      />
      <meshStandardMaterial color="#d4dce6" metalness={0.65} roughness={0.3} />
    </mesh>
  );
}
const mockTool = {
  mount_z_m: 0.0045,
  mount_yaw_rad: Math.PI / 2,
  finger_tip_m: 0.138,
};
function Gripper({
  mat,
  opening,
  ghost = false,
  tool,
}: {
  mat: T.Matrix4;
  opening: number;
  ghost?: boolean;
  tool: typeof mockTool;
}) {
  const mount = mat
    .clone()
    .multiply(new T.Matrix4().makeTranslation(0, 0, tool.mount_z_m))
    .multiply(new T.Matrix4().makeRotationZ(tool.mount_yaw_rad));
  return (
    <group matrix={mount} matrixAutoUpdate={false}>
      <mesh position={[0, 0, 0.045]}>
        <boxGeometry args={[0.055, 0.075, 0.08]} />
        <meshStandardMaterial
          color={ghost ? "#61dfbe" : "#283344"}
          transparent={ghost}
          opacity={ghost ? 0.28 : 1}
        />
      </mesh>
      {[-1, 1].map((i) => (
        <mesh
          key={i}
          position={[
            0,
            i * (opening / 2000 + 0.006),
            tool.finger_tip_m - 0.026,
          ]}
        >
          <boxGeometry args={[0.018, 0.012, 0.052]} />
          <meshStandardMaterial
            color={ghost ? "#61dfbe" : "#a6b4c4"}
            transparent={ghost}
            opacity={ghost ? 0.35 : 1}
          />
        </mesh>
      ))}
    </group>
  );
}
function Joint({ frame, index }: { frame: T.Matrix4; index: number }) {
  const radius =
    index < 3 ? 0.034 : index === 3 ? 0.029 : index === 4 ? 0.025 : 0.022;
  const length = index === 4 ? 0.074 : index === 5 ? 0.036 : 0.055;
  return (
    <group matrix={frame} matrixAutoUpdate={false}>
      <mesh rotation={[Math.PI / 2, 0, 0]} name={"joint-" + (index + 1)}>
        <cylinderGeometry args={[radius, radius, length, 32]} />
        <meshStandardMaterial
          color={index === 4 ? "#70889e" : index === 5 ? "#9db0c1" : "#314153"}
          metalness={0.55}
          roughness={0.32}
        />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry
          args={[radius + 0.0008, radius + 0.0008, 0.009, 32]}
        />
        <meshStandardMaterial color="#152131" metalness={0.4} roughness={0.4} />
      </mesh>
    </group>
  );
}
function Arm({ state, g }: { state: any; g: any }) {
  const { frames, points, flange } = useMemo(() => {
    const frames = forwardFrames(state.joints, state.mock ? g : displayRobot);
    return {
      frames,
      points: [
        new T.Vector3(),
        ...frames.map((m) => new T.Vector3().setFromMatrixPosition(m)),
      ],
      flange: frames[5],
    };
  }, [state.joints, state.mock, g]);
  return (
    <>
      <mesh position={[0, 0, 0.025]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.075, 0.085, 0.05, 48]} />
        <meshStandardMaterial color="#273341" />
      </mesh>
      {frames.map((frame, i) => (
        <group key={i}>
          <Link a={points[i]} b={points[i + 1]} />
          <Joint frame={frame} index={i} />
        </group>
      ))}
      <Gripper
        mat={flange}
        opening={state.gripper}
        tool={state.mock ? mockTool : displayRobot.gripper}
      />
    </>
  );
}
function Marker({
  target,
  frame,
  onTarget,
  onDrag,
  enabled = true,
  base = [0, 0, 0],
}: {
  target: number[];
  frame: string;
  onTarget: (p: number[]) => void;
  onDrag: (v: boolean) => void;
  enabled?: boolean;
  base?: V;
}) {
  const { camera, gl } = useThree();
  const drag = useRef<any>(null);
  const targetRef = useRef(onTarget);
  targetRef.current = onTarget;
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const rect = gl.domElement.getBoundingClientRect();
      const ray = new T.Raycaster();
      ray.setFromCamera(
        new T.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          (-(e.clientY - rect.top) / rect.height) * 2 + 1,
        ),
        camera,
      );
      ray.ray.applyMatrix4(new T.Matrix4().makeRotationX(Math.PI / 2));
      ray.ray.origin.sub(new T.Vector3(...base));
      const hit = new T.Vector3();
      if (!ray.ray.intersectPlane(d.plane, hit)) return;
      const m = d.start.clone();
      if (d.kind === "r") {
        const v = hit.sub(d.origin).normalize();
        const angle = Math.atan2(d.axis.dot(d.v.clone().cross(v)), d.v.dot(v));
        const q = new T.Quaternion().setFromAxisAngle(d.axis, angle);
        const pos = new T.Vector3(),
          old = new T.Quaternion(),
          scale = new T.Vector3();
        m.decompose(pos, old, scale);
        m.compose(pos, q.multiply(old), scale);
      } else {
        const delta = hit.sub(d.hit);
        if (d.axis)
          delta.copy(d.axis.clone().multiplyScalar(delta.dot(d.axis)));
        m.setPosition(d.origin.clone().add(delta));
      }
      const pos = new T.Vector3(),
        q = new T.Quaternion(),
        sc = new T.Vector3();
      m.decompose(pos, q, sc);
      const eu = new T.Euler().setFromQuaternion(q, "ZYX");
      targetRef.current([
        pos.x * 1000,
        pos.y * 1000,
        pos.z * 1000,
        ...[eu.x, eu.y, eu.z].map(T.MathUtils.radToDeg),
      ]);
    };
    const up = () => {
      if (drag.current) {
        drag.current = null;
        onDrag(false);
      }
    };
    const stopKey = (e: KeyboardEvent) => {
      if (e.code === "Space") up();
    };
    window.addEventListener("blur", up);
    window.addEventListener("keydown", stopKey);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      up();
      window.removeEventListener("blur", up);
      window.removeEventListener("keydown", stopKey);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [camera, gl, frame, onDrag, base[0], base[1], base[2], enabled]);
  const m = matrix(target),
    origin = new T.Vector3().setFromMatrixPosition(m);
  const q = new T.Quaternion().setFromRotationMatrix(m);
  const start = (e: any, kind: string, index: number) => {
    e.stopPropagation();
    if (!enabled) return;
    const axis =
      index < 0
        ? null
        : new T.Vector3(
            ...([
              index === 0 ? 1 : 0,
              index === 1 ? 1 : 0,
              index === 2 ? 1 : 0,
            ] as V),
          );
    if (axis && frame === "tool") axis.applyQuaternion(q);
    const view = camera
      .getWorldDirection(new T.Vector3())
      .applyAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2);
    const normal =
      kind === "r"
        ? axis!
        : axis
          ? view.clone().addScaledVector(axis, -view.dot(axis)).normalize()
          : view;
    const plane = new T.Plane().setFromNormalAndCoplanarPoint(normal, origin);
    const hit = new T.Vector3();
    const localRay = e.ray
      .clone()
      .applyMatrix4(new T.Matrix4().makeRotationX(Math.PI / 2));
    localRay.origin.sub(new T.Vector3(...base));
    if (!localRay.intersectPlane(plane, hit)) return;
    drag.current = {
      kind,
      axis,
      plane,
      origin,
      start: m.clone(),
      hit: hit.clone(),
      v: hit.clone().sub(origin).normalize(),
    };
    onDrag(true);
  };
  return (
    <group position={origin} quaternion={frame === "tool" ? q : undefined}>
      <mesh onPointerDown={(e) => start(e, "p", -1)}>
        <sphereGeometry args={[0.018, 24, 16]} />
        <meshBasicMaterial color="#e1fff7" depthTest={false} />
      </mesh>
      {colors.map((c, i) => (
        <group key={c}>
          <group
            quaternion={new T.Quaternion().setFromUnitVectors(
              new T.Vector3(0, 1, 0),
              new T.Vector3(
                ...([i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0] as V),
              ),
            )}
            onPointerDown={(e) => start(e, "p", i)}
          >
            <mesh position={[0, 0.068, 0]}>
              <cylinderGeometry args={[0.004, 0.004, 0.115, 12]} />
              <meshBasicMaterial color={c} depthTest={false} />
            </mesh>
            <mesh position={[0, 0.137, 0]}>
              <coneGeometry args={[0.013, 0.03, 16]} />
              <meshBasicMaterial color={c} depthTest={false} />
            </mesh>
            <mesh position={[0, 0.075, 0]}>
              <cylinderGeometry args={[0.013, 0.013, 0.15, 8]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>
          </group>
          <mesh
            quaternion={new T.Quaternion().setFromUnitVectors(
              new T.Vector3(0, 0, 1),
              new T.Vector3(
                ...([i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0] as V),
              ),
            )}
            onPointerDown={(e) => start(e, "r", i)}
          >
            <torusGeometry args={[0.098, 0.006, 12, 80]} />
            <meshBasicMaterial
              color={c}
              depthTest={false}
              transparent
              opacity={0.85}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}
export default function Scene({
  g,
  entries,
  shoulder = 0.5,
  active,
  inputMode,
  frame,
}: {
  g: any;
  entries: any[];
  shoulder?: number;
  active: string;
  inputMode: string;
  frame: string;
}) {
  const dual = entries.length === 2;
  const [drag, setDrag] = useState(false);
  return (
    <Canvas camera={{ position: [1.2, 1.1, 1.2], fov: 42 }}>
      <color attach="background" args={["#0c1420"]} />
      <ambientLight intensity={1.5} />
      <directionalLight position={[2, 4, 3]} intensity={3} />
      <Grid
        args={[4, 4]}
        cellSize={0.1}
        cellThickness={0.5}
        cellColor="#263345"
        sectionSize={0.5}
        sectionColor="#35485e"
        fadeDistance={5}
      />
      <group rotation={[-Math.PI / 2, 0, 0]}>
        {entries.map((entry) => {
          const base: V = dual
            ? [0, entry.id === "left" ? shoulder / 2 : -shoulder / 2, 0]
            : [0, 0, 0];
          return (
            <group key={entry.id} position={base}>
              <axesHelper args={[0.22]} />
              <Arm state={entry.state} g={g} />
              {inputMode === "marker" && (
                <Marker
                  target={entry.target}
                  frame={frame}
                  base={base}
                  onTarget={entry.onTarget}
                  onDrag={setDrag}
                  enabled={
                    entry.state.connected &&
                    entry.state.enabled &&
                    !entry.state.stopped &&
                    entry.state.home?.status !== "running"
                  }
                />
              )}
              {entry.state.connected && (
                <group
                  matrix={matrix(entry.state.pose)}
                  matrixAutoUpdate={false}
                >
                  <axesHelper args={[0.11]} />
                </group>
              )}
              {entry.id === active && (
                <mesh position={[0, 0, 0.005]}>
                  <ringGeometry args={[0.09, 0.105, 64]} />
                  <meshBasicMaterial
                    color={entry.id === "left" ? "#7ebeff" : "#75e4bf"}
                    side={T.DoubleSide}
                  />
                </mesh>
              )}
              <Html position={[0, 0, 0.02]}>
                <span
                  className={
                    "base-label " +
                    entry.id +
                    (entry.id === active ? " keyboard-active" : "")
                  }
                >
                  {entry.id === "left" ? "L / 左臂" : "R / 右臂"}
                  {entry.id === active ? " · 控制焦点" : ""}
                </span>
              </Html>
            </group>
          );
        })}
      </group>
      <OrbitControls
        makeDefault
        enabled={inputMode !== "marker" || !drag}
        target={[0.15, 0.25, 0]}
        minDistance={0.4}
        maxDistance={3}
      />
    </Canvas>
  );
}
