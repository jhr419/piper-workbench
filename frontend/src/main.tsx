import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  Radio,
  RotateCcw,
  Power,
  Octagon,
  RefreshCw,
  Save,
  Settings2,
  Trash2,
  Edit3,
  Crosshair,
  Box,
  ArrowUpRight,
  Keyboard,
} from "lucide-react";
import Scene from "./Scene";
import CameraBar from "./CameraBar";
import KeyboardHUD from "./KeyboardHUD";
import { useKeyboardControl } from "./useKeyboardControl";
import { SPEED_PRESETS, DEFAULT_JOG } from "./keyboardConfig";
import "./style.css";
const initial = {
  connected: false,
  enabled: false,
  stopped: false,
  mock: false,
  pose: [0, 0, 0, 0, 0, 0],
  joints: [0, 1.1, -1.1, 0, 0.3, 0],
  gripper: 50,
  speed: 25,
};
async function api(path: string, method = "GET", body?: any) {
  const r = await fetch("/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok) throw Error(d.detail || "操作失败");
  return d;
}
type Side = "left" | "right";
const sides: Side[] = ["left", "right"];
const armName = (s: Side) => (s === "left" ? "左臂" : "右臂");
function loadJog() {
  try {
    const v = JSON.parse(
      localStorage.getItem("piper-jog-settings-v1") || "null",
    );
    if (
      v &&
      ["step", "continuous"].includes(v.mode) &&
      Number.isFinite(v.translation) &&
      v.translation > 0 &&
      Number.isFinite(v.rotation) &&
      v.rotation > 0
    )
      return v as typeof DEFAULT_JOG;
  } catch {}
  return { ...DEFAULT_JOG };
}
function App() {
  const [states, setStates] = useState<any>({
      left: { ...initial },
      right: { ...initial },
    }),
    [info, setInfo] = useState<any>(),
    [ports, setPorts] = useState<any[]>([]),
    [portMap, setPortMap] = useState<Record<Side, string>>({
      left: "",
      right: "",
    }),
    [targets, setTargets] = useState<Record<Side, number[]>>({
      left: initial.pose,
      right: initial.pose,
    }),
    [frame, setFrame] = useState("base"),
    [offsets, setOffsets] = useState<Record<Side, number[]>>({
      left: [0, 0, 142.5],
      right: [0, 0, 142.5],
    }),
    [presets, setPresets] = useState<any[]>([]),
    [error, setError] = useState(""),
    [online, setOnline] = useState(false),
    [name, setName] = useState(""),
    [tab, setTab] = useState("control"),
    [mode, setMode] = useState("single"),
    [arm, setArm] = useState<Side>("right"),
    [shoulder, setShoulder] = useState(0.5),
    [speedTier, setSpeedTier] = useState(0),
    [keyboardSpeed, setKeyboardSpeed] = useState({ ...SPEED_PRESETS[0] }),
    [jog, setJog] = useState(loadJog),
    [inputMode, setInputMode] = useState<"keyboard" | "marker">("keyboard");
  useEffect(() => {
    try {
      localStorage.setItem("piper-jog-settings-v1", JSON.stringify(jog));
    } catch {}
  }, [jog]);
  const state = states[arm],
    target = targets[arm],
    offset = offsets[arm],
    port = portMap[arm],
    homing = state.home?.status === "running";
  const setTarget = (p: number[]) => setTargets((v) => ({ ...v, [arm]: p }));
  const setOffset = (fn: any) =>
    setOffsets((v) => ({
      ...v,
      [arm]: typeof fn === "function" ? fn(v[arm]) : fn,
    }));
  const setPort = (p: string) => setPortMap((v) => ({ ...v, [arm]: p }));
  const idleSync = useRef<Record<Side, boolean>>({ left: true, right: true });
  const pending = useRef<Record<Side, number[] | null>>({
      left: null,
      right: null,
    }),
    aligned = useRef<Record<Side, boolean>>({ left: false, right: false }),
    current = useRef(states),
    socket = useRef<WebSocket | null>(null),
    lastHome = useRef<Record<Side, string>>({ left: "idle", right: "idle" });
  current.current = states;
  const run = async (fn: () => Promise<any>) => {
    try {
      setError("");
      return await fn();
    } catch (e: any) {
      setError(e.message);
    }
  };
  const refresh = () =>
    run(async () => {
      const p = await api("ports");
      setPorts(p);
      setPortMap(
        (v) =>
          Object.fromEntries(
            sides.map((side) => [
              side,
              p.some((a: any) => a.name === v[side])
                ? v[side]
                : p.find(
                    (a: any) =>
                      a.name === (side === "left" ? "can0" : "can1") ||
                      a.name === "mock_can_" + side,
                  )?.name ||
                  p[side === "left" ? 0 : 1]?.name ||
                  p[0]?.name ||
                  "",
            ]),
          ) as Record<Side, string>,
      );
    });
  const reload = () => api("presets").then(setPresets);
  useEffect(() => {
    api("info")
      .then((d) => {
        setInfo(d);
        setOffsets({
          left: d.settings.arms.left.tcp_offset,
          right: d.settings.arms.right.tcp_offset,
        });
        setShoulder(d.settings.shoulder_distance_m);
      })
      .catch((e) => setError(e.message));
    refresh();
    reload();
    let disposed = false,
      retry: any;
    const connect = () => {
      const ws = new WebSocket(
        `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`,
      );
      socket.current = ws;
      ws.onopen = () => setOnline(true);
      ws.onmessage = (e) => {
        const d = JSON.parse(e.data);
        if (d.type === "state") {
          const all = d.arms || { left: initial, right: d };
          setStates(all);
          sides.forEach((side) => {
            const a = all[side],
              home = a.home?.status || "idle";
            if (
              (idleSync.current[side] && a.connected) ||
              (!aligned.current[side] && a.connected) ||
              home === "running" ||
              lastHome.current[side] === "running"
            ) {
              setTargets((v) => ({ ...v, [side]: a.pose }));
              aligned.current[side] = true;
            }
            if (!a.connected) aligned.current[side] = false;
            if (!a.enabled || home === "running") pending.current[side] = null;
            lastHome.current[side] = home;
          });
        } else if (d.type === "error")
          setError((d.arm ? armName(d.arm) + ": " : "") + d.message);
      };
      ws.onclose = () => {
        setOnline(false);
        pending.current = { left: null, right: null };
        if (!disposed) retry = setTimeout(connect, 1500);
      };
    };
    connect();
    const timer = setInterval(() => {
      sides.forEach((side) => {
        const p = pending.current[side];
        if (p && socket.current?.readyState === 1) {
          socket.current.send(
            JSON.stringify({ type: "target", arm: side, pose: p }),
          );
          pending.current[side] = null;
        }
      });
    }, 40);
    return () => {
      disposed = true;
      clearTimeout(retry);
      clearInterval(timer);
      socket.current?.close();
    };
  }, []);
  const send = (m: any) => {
    if (socket.current?.readyState === 1)
      socket.current.send(JSON.stringify({ arm, ...m }));
    else setError("WebSocket 未连接");
  };
  const actFor = (side: Side | "both", a: string) =>
    run(async () => {
      control.clear();
      if (side === "both") pending.current = { left: null, right: null };
      else pending.current[side] = null;
      await api("action/" + a + "?arm=" + side, "POST");
      if (a === "disconnect" && side !== "both") aligned.current[side] = false;
    });
  const action = (a: string) => actFor(arm, a);
  const emergency = useCallback(() => {
    pending.current = { left: null, right: null };
    api("action/estop", "POST").catch((e) => setError(e.message));
  }, []);
  const changeFor = useCallback((side: Side, p: number[]) => {
    idleSync.current[side] = false;
    const a = current.current[side];
    if (a.home?.status === "running") return;
    setTargets((v) => ({ ...v, [side]: p }));
    if (a.connected && a.enabled && !a.stopped) pending.current[side] = p;
  }, []);
  const changeTarget = useCallback(
    (p: number[]) => changeFor(arm, p),
    [arm, changeFor],
  );
  const filtered = presets.filter(
    (p) => p.type === (mode === "dual" ? "dual" : arm),
  );
  const canPreset =
    mode === "dual"
      ? sides.every(
          (s) =>
            states[s].connected && !states[s].home?.status?.includes("running"),
        )
      : state.connected && !homing;
  const canRecall =
    mode === "dual"
      ? sides.every(
          (s) => states[s].enabled && states[s].home?.status !== "running",
        )
      : state.enabled && !homing;
  const entries = (mode === "dual" ? sides : [arm]).map((side) => ({
    id: side,
    state: states[side],
    target: targets[side],
    onTarget: (p: number[]) => changeFor(side, p),
  }));
  const chooseTier = (index: number) => {
    setSpeedTier(index);
    setKeyboardSpeed({ ...SPEED_PRESETS[index] });
  };
  const syncFor = useCallback((side: Side) => {
    idleSync.current[side] = true;
    pending.current[side] = null;
    const p = current.current[side].pose;
    setTargets((v) => ({ ...v, [side]: p }));
  }, []);
  const control = useKeyboardControl({
    arm,
    mode,
    frame,
    inputMode,
    states,
    online,
    speed: keyboardSpeed,
    jog,
    send,
    onTarget: (side, p) => {
      idleSync.current[side] = false;
      pending.current[side] = null;
      setTargets((v) => ({ ...v, [side]: p }));
    },
    onStop: syncFor,
    onSwitch: () => setArm((v) => (v === "left" ? "right" : "left")),
    onPreset: chooseTier,
    onEmergency: emergency,
  });
  const switchInput = (next: "keyboard" | "marker") => {
    control.clear();
    pending.current = { left: null, right: null };
    sides.forEach(syncFor);
    setInputMode(next);
  };
  const selectArm = (side: Side) => {
    control.clear();
    setArm(side);
  };

  return (
    <div className="app">
      <header>
        <div className="brand">
          <div className="brand-icon">
            <Box size={23} />
          </div>
          <strong>
            PiPER<span> / WORKBENCH</span>
          </strong>
          <span className="version">DEMO 03</span>
        </div>
        <div className="connection">
          <span className={"dot " + (online ? "green" : "")} />
          <small>{state.mock ? "MOCK 模拟环境" : "LIVE 硬件环境"}</small>
          <div className="mode-switch">
            <button
              className={mode === "single" ? "selected" : ""}
              onClick={() => setMode("single")}
            >
              单臂 Single
            </button>
            <button
              className={mode === "dual" ? "selected" : ""}
              onClick={() => setMode("dual")}
            >
              双臂 Dual
            </button>
          </div>
          {mode === "single" && (
            <select
              aria-label="机械臂选择"
              value={arm}
              onChange={(e) => selectArm(e.target.value as Side)}
            >
              <option value="left">左臂 Left</option>
              <option value="right">右臂 Right</option>
            </select>
          )}
          <button
            className="stop"
            onClick={() => {
              control.clear();
              emergency();
            }}
          >
            <Octagon size={17} />
            双臂急停 <kbd>SPACE</kbd>
          </button>
        </div>
      </header>
      <div className="arm-connections">
        {(mode === "dual" ? sides : [arm]).map((side) => (
          <div
            className={
              "arm-connection " + side + (arm === side ? " focused-arm" : "")
            }
            key={side}
          >
            <button
              className={arm === side ? "arm-focus selected" : "arm-focus"}
              onClick={() => selectArm(side)}
              title="切换控制焦点"
            >
              {armName(side)}
              {arm === side ? " · 控制焦点" : ""}
            </button>
            <span
              className={"dot " + (states[side].connected ? "green" : "")}
            />
            <select
              aria-label={armName(side) + " CAN 口"}
              value={portMap[side]}
              onChange={(e) =>
                setPortMap((v) => ({ ...v, [side]: e.target.value }))
              }
              disabled={states[side].connected}
            >
              {ports.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} · {p.address}
                </option>
              ))}
            </select>
            <button className="icon" title="刷新 CAN" onClick={refresh}>
              <RefreshCw size={14} />
            </button>
            <button
              className={states[side].connected ? "" : "primary"}
              onClick={() =>
                states[side].connected
                  ? actFor(side, "disconnect")
                  : run(() =>
                      api("connect", "POST", {
                        arm: side,
                        port: portMap[side],
                      }),
                    )
              }
            >
              {states[side].connected ? "断开" : "连接"}
            </button>
            <button
              onClick={() => actFor(side, "enable")}
              disabled={
                states[side].enabled ||
                !states[side].connected ||
                states[side].home?.status === "running"
              }
            >
              {states[side].enabled ? "已使能" : "使能"}
            </button>
            <button
              disabled={
                !states[side].connected ||
                states[side].home?.status === "running"
              }
              onClick={() => actFor(side, "home")}
            >
              初始化回位
            </button>
          </div>
        ))}
        {mode === "dual" && (
          <div className="dual-shortcuts">
            <button onClick={() => actFor("both", "enable")}>双臂使能</button>
          </div>
        )}
      </div>
      <div className="toolbar">
        <div className="title">
          <span className="eyebrow">
            ROBOT CONTROL ·{" "}
            {inputMode === "keyboard" ? "KEYBOARD" : "6-DOF MARKER"}
          </span>
          <h1>
            {mode === "dual" ? "双臂控制台" : armName(arm) + "控制台"}{" "}
            <span>PiPER / DEMO 03</span>
          </h1>
        </div>
        <div className="tools">
          <span className="active-arm-badge">
            <Keyboard size={14} />
            {armName(arm)}控制焦点
            {mode === "dual"
              ? inputMode === "keyboard"
                ? " · Tab 切换"
                : " · 双臂独立拖拽"
              : ""}
          </span>
          <span className={"status " + (state.enabled ? "active" : "")}>
            {homing
              ? armName(arm) + "初始化回位中"
              : state.stopped
                ? "已急停"
                : state.enabled
                  ? "已使能 · 实时跟随"
                  : state.connected
                    ? "已连接 · 未使能"
                    : "等待连接"}
          </span>
          <button
            disabled={!state.connected || homing}
            title="调用原单臂脚本，恢复固定初始位置及夹爪"
            onClick={() => action("home")}
          >
            <RotateCcw size={15} />
            {homing ? "回位中…" : armName(arm) + "初始化回位"}
          </button>
          <button
            disabled={!state.connected || homing || state.enabled}
            onClick={() => action("enable")}
            className={state.enabled ? "" : "primary"}
          >
            <Power size={15} />
            {state.enabled ? "已使能" : "使能机械臂"}
          </button>
          <div className="speed">
            <span>速度倍率</span>
            <input
              aria-label="速度倍率"
              type="range"
              min="1"
              max="100"
              value={state.speed}
              onChange={(e) => send({ type: "speed", value: +e.target.value })}
            />
            <b>{state.speed}%</b>
          </div>
        </div>
      </div>
      {state.home?.status && state.home.status !== "idle" && (
        <div className={"home-notice " + state.home.status} role="status">
          <RotateCcw size={15} />
          <span>{state.home.message}</span>
          {homing && <small>原脚本固定速度 20% · 当前臂 · 急停可中止</small>}
        </div>
      )}
      {(error || state.error) && (
        <div className="error" role="alert">
          {error || state.error}
          <button onClick={() => setError("")}>关闭</button>
        </div>
      )}
      <CameraBar mode={mode} arm={arm} api={api} onError={setError} />
      <main>
        <section className="viewport">
          <div className="scene-top">
            <div>
              <span className="dot green" />{" "}
              {state.connected ? "DIGITAL TWIN" : "MODEL PREVIEW"}{" "}
              <span className="muted">
                / {state.connected ? "数字孪生" : "未连接 · 模型预览"}
              </span>
            </div>
            <span className="chip">Z-UP · METERS</span>
          </div>
          {info && (
            <Scene
              g={info.geometry}
              entries={entries}
              shoulder={shoulder}
              active={arm}
              inputMode={inputMode}
              frame={frame}
            />
          )}
          <div className="scene-bottom">
            <div className="axis-key">
              <i>X</i>
              <i>Y</i>
              <i>Z</i>
              <span>基座坐标系</span>
            </div>
            <span>鼠标旋转视角 · 滚轮缩放 · 键盘 / 交互球控制 TCP</span>
            <span className="chip">{online ? "● 25 Hz" : "○ 离线"}</span>
          </div>
          <div className="frame-controls">
            <select
              aria-label="控制方式"
              value={inputMode}
              onChange={(e) =>
                switchInput(e.target.value as "keyboard" | "marker")
              }
            >
              <option value="keyboard">键盘控制 Keyboard</option>
              <option value="marker">6-DoF 交互球 Marker</option>
            </select>
            <select
              aria-label="控制坐标系"
              value={frame}
              onChange={(e) => setFrame(e.target.value)}
            >
              <option value="base">Base Frame</option>
              <option value="tool">Tool Frame</option>
            </select>
            <button
              title="目标同步当前位置"
              onClick={() => {
                control.clear();
                syncFor(arm);
              }}
            >
              <Crosshair size={14} />
              同步目标
            </button>
          </div>
          {inputMode === "keyboard" && (
            <KeyboardHUD
              arm={arm}
              frame={frame}
              speedName={
                jog.mode === "step"
                  ? `步进 ${jog.translation}mm / ${jog.rotation}°`
                  : speedTier < 0
                    ? "自定义"
                    : SPEED_PRESETS[speedTier].name
              }
              control={control}
            />
          )}
        </section>
        <aside>
          {mode === "dual" && (
            <div className="side-switch">
              {sides.map((s) => (
                <button
                  key={s}
                  className={arm === s ? "selected" : ""}
                  onClick={() => selectArm(s)}
                >
                  {armName(s)}{" "}
                  {states[s].enabled
                    ? "● 已使能"
                    : states[s].connected
                      ? "● 已连接"
                      : "○ 未连接"}
                </button>
              ))}
            </div>
          )}
          <div className="tabs">
            <button
              className={tab === "control" ? "selected" : ""}
              onClick={() => setTab("control")}
            >
              位姿与控制
            </button>
            <button
              className={tab === "settings" ? "selected" : ""}
              onClick={() => setTab("settings")}
            >
              工具设置
            </button>
          </div>
          {tab === "control" ? (
            <>
              {inputMode === "keyboard" && (
                <div className="panel keyboard-speed">
                  <div className="panel-title">
                    <h2>键盘步长与速度</h2>
                    <span>{jog.mode === "step" ? "STEP" : "25 Hz"}</span>
                  </div>
                  <div className="jog-modes">
                    <button
                      className={jog.mode === "step" ? "selected" : ""}
                      onClick={() => setJog((v) => ({ ...v, mode: "step" }))}
                    >
                      步进控制
                    </button>
                    <button
                      className={jog.mode === "continuous" ? "selected" : ""}
                      onClick={() =>
                        setJog((v) => ({ ...v, mode: "continuous" }))
                      }
                    >
                      连续控制
                    </button>
                  </div>
                  {(
                    [
                      { field: "translation", label: "平移步长", unit: "mm" },
                      { field: "rotation", label: "旋转步长", unit: "°" },
                    ] as const
                  ).map((c) => (
                    <div className="keyboard-rate" key={"step-" + c.field}>
                      <label>
                        {c.label}
                        <small>{c.unit}</small>
                      </label>
                      <input
                        aria-label={c.label}
                        type="number"
                        min="0.01"
                        step={c.field === "translation" ? "1" : ".5"}
                        value={jog[c.field]}
                        onChange={(e) => {
                          const value = Number(e.target.value);
                          if (Number.isFinite(value) && value > 0)
                            setJog((v) => ({ ...v, [c.field]: value }));
                        }}
                      />
                    </div>
                  ))}
                  <p className="jog-explainer">
                    {jog.mode === "step"
                      ? "短按一步；按住 300ms 后，每 200ms 重复一步。步长自动保存。"
                      : "按住按速度连续移动；短按的距离随按住时长变化。"}
                  </p>
                  <div className="panel-title">
                    <h2>连续速度 / 夹爪速度</h2>
                  </div>
                  <div className="speed-tiers">
                    {SPEED_PRESETS.map((p, i) => (
                      <button
                        key={p.name}
                        className={speedTier === i ? "selected" : ""}
                        onClick={() => chooseTier(i)}
                      >
                        <kbd>{i + 1}</kbd>
                        {p.name}
                      </button>
                    ))}
                  </div>
                  {(
                    [
                      { field: "translation", label: "平移速度", unit: "mm/s" },
                      { field: "rotation", label: "旋转速度", unit: "°/s" },
                      { field: "gripper", label: "夹爪速度", unit: "mm/s" },
                    ] as const
                  ).map((c) => (
                    <div className="keyboard-rate" key={c.field}>
                      <label>
                        {c.label}
                        <small>{c.unit}</small>
                      </label>
                      <input
                        aria-label={c.label}
                        type="number"
                        min="0.1"
                        step="1"
                        value={keyboardSpeed[c.field]}
                        onChange={(e) => {
                          const value = Number(e.target.value);
                          if (Number.isFinite(value) && value > 0) {
                            setKeyboardSpeed((v) => ({
                              ...v,
                              [c.field]: value,
                            }));
                            setSpeedTier(-1);
                          }
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
              <div className="panel">
                <div className="panel-title">
                  <h2>{armName(arm)} TCP 绝对位姿</h2>
                  <span>BASE FRAME</span>
                </div>
                <div className="pose-header">
                  <span>轴</span>
                  <span>当前位置</span>
                  <span>目标位置</span>
                </div>
                {["X", "Y", "Z", "RX", "RY", "RZ"].map((label, i) => (
                  <div className="pose-row" key={label}>
                    <label
                      style={{
                        color: ["#f08a95", "#7cd4b6", "#83b4fa"][i % 3],
                      }}
                    >
                      {label}
                      <small>{i < 3 ? "mm" : "°"}</small>
                    </label>
                    <output>
                      {state.connected ? state.pose[i].toFixed(2) : "—"}
                    </output>
                    <input
                      aria-label={"目标 " + label}
                      type="number"
                      step={i < 3 ? "1" : ".5"}
                      value={Number(target[i].toFixed(2))}
                      onChange={(e) => {
                        const p = [...target];
                        p[i] = Number(e.target.value);
                        changeTarget(p);
                      }}
                    />
                  </div>
                ))}
                <div className="hint">
                  <Radio size={13} />
                  {homing
                    ? "初始化回位中，位姿和夹爪由原脚本控制"
                    : state.enabled
                      ? inputMode === "marker"
                        ? "拖拽交互球实时跟随；Space 急停"
                        : jog.mode === "step"
                          ? "短按按步长移动，按住重复步进"
                          : "按住键盘或 HUD 键帽发送目标，松开即停发"
                      : inputMode === "marker"
                        ? "连接并使能后，拖拽交互球控制"
                        : "连接并使能后，按住键盘或 HUD 键帽控制"}
                </div>
              </div>
              <div className="panel">
                <div className="panel-title">
                  <h2>平行夹爪</h2>
                  <b>
                    {state.connected ? state.gripper.toFixed(1) : "—"}{" "}
                    <small>mm</small>
                  </b>
                </div>
                <div className="range-label">
                  <span>闭合</span>
                  <span>张开</span>
                </div>
                <input
                  className="full"
                  aria-label="夹爪开度"
                  disabled={!state.enabled || homing}
                  type="range"
                  min="0"
                  max="100"
                  value={state.gripper}
                  onChange={(e) =>
                    send({ type: "gripper", value: +e.target.value })
                  }
                />
                <div className="two">
                  <button
                    disabled={!state.enabled || homing}
                    onClick={() => send({ type: "gripper", value: 0 })}
                  >
                    闭合夹爪
                  </button>
                  <button
                    disabled={!state.enabled || homing}
                    onClick={() => send({ type: "gripper", value: 100 })}
                  >
                    完全张开
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="panel">
              <div className="panel-title">
                <h2>
                  <Settings2 size={16} /> TCP 偏移
                </h2>
                <span>mm</span>
              </div>
              <p className="description">
                相对法兰坐标系的工具中心点。保存后同时更新模型与控制换算。
              </p>
              {["X", "Y", "Z"].map((l, i) => (
                <div className="offset" key={l}>
                  <label>TCP {l}</label>
                  <input
                    aria-label={"TCP 偏移 " + l}
                    type="number"
                    value={offset[i]}
                    onChange={(e) =>
                      setOffset((v: number[]) =>
                        v.map((a: number, j: number) =>
                          i === j ? Number(e.target.value) : a,
                        ),
                      )
                    }
                  />
                </div>
              ))}
              <button
                className="primary full"
                onClick={() =>
                  run(async () => {
                    await api("settings", "PUT", { tcp_offset: offset, arm });
                    pending.current[arm] = null;
                    aligned.current[arm] = false;
                  })
                }
              >
                <Save size={14} />
                保存 TCP 参数
              </button>
              <p className="description">
                TCP 参数独立保存到{armName(arm)}。最大夹爪开度 100 mm。
              </p>
              {mode === "dual" && (
                <div className="offset">
                  <label>双臂肩距 / m</label>
                  <input
                    aria-label="双臂肩距"
                    type="number"
                    min="0"
                    max="3"
                    step=".05"
                    value={shoulder}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setShoulder(v);
                      run(() =>
                        api("layout", "PUT", { shoulder_distance_m: v }),
                      );
                    }}
                  />
                </div>
              )}
            </div>
          )}
          <div className="panel presets">
            <div className="panel-title">
              <h2>
                {mode === "dual" ? "双臂联合点位" : armName(arm) + "点位"}
              </h2>
              <span>{String(filtered.length).padStart(2, "0")} POINTS</span>
            </div>
            <div className="save-row">
              <input
                aria-label="点位名称"
                placeholder="为当前位置命名…"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <button
                title="保存当前位置"
                disabled={!canPreset || !name.trim()}
                onClick={() =>
                  run(async () => {
                    await api("presets", "POST", {
                      name: name.trim(),
                      type: mode === "dual" ? "dual" : arm,
                    });
                    setName("");
                    await reload();
                  })
                }
              >
                <Save size={16} />
              </button>
            </div>
            {filtered.length === 0 ? (
              <div className="empty">
                尚无保存点位
                <small>现场硬件失能并手动摆位后，保存当前位置</small>
              </div>
            ) : (
              filtered.map((p, i) => (
                <div className="preset" key={p.id}>
                  <button
                    className="point"
                    disabled={!canRecall}
                    onClick={() => {
                      control.clear();
                      idleSync.current = { left: false, right: false };
                      pending.current = { left: null, right: null };
                      if (p.type === "dual")
                        setTargets((v) => ({
                          ...v,
                          left: p.arms.left.pose,
                          right: p.arms.right.pose,
                        }));
                      else setTargets((v) => ({ ...v, [p.type]: p.pose }));
                      send({ type: "preset", id: p.id });
                    }}
                  >
                    <span>{String(i + 1).padStart(2, "0")}</span>
                    <div>
                      <b>{p.name}</b>
                      <small>
                        {p.type === "dual"
                          ? "LEFT + RIGHT"
                          : p.pose
                              .slice(0, 3)
                              .map((v: number) => v.toFixed(0))
                              .join(" / ") + " mm"}
                      </small>
                    </div>
                    <ArrowUpRight size={16} />
                  </button>
                  <button
                    className="icon"
                    title="重命名"
                    onClick={() => {
                      const n = prompt("点位名称", p.name);
                      if (n)
                        run(async () => {
                          await api("presets/" + p.id, "PATCH", { name: n });
                          await reload();
                        });
                    }}
                  >
                    <Edit3 size={13} />
                  </button>
                  <button
                    className="icon"
                    disabled={!canPreset}
                    title="用当前位置覆盖"
                    onClick={() =>
                      run(async () => {
                        await api("presets/" + p.id, "PATCH", {
                          overwrite: true,
                        });
                        await reload();
                      })
                    }
                  >
                    <RefreshCw size={13} />
                  </button>
                  <button
                    className="icon"
                    title="删除"
                    onClick={() =>
                      run(async () => {
                        await api("presets/" + p.id, "DELETE");
                        await reload();
                      })
                    }
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>
      </main>
      <footer>
        <span>
          <Activity size={12} /> {online ? "服务在线" : "连接中"} <i />{" "}
          {mode === "dual" ? "双臂模式" : armName(arm) + "单臂模式"} ·
          固件绝对位姿控制
        </span>
        <span>
          PiPER-X CONTROL STUDIO <span className="muted"> / 03</span>
        </span>
      </footer>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
