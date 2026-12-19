import { useState } from "react";
import { Keyboard, ChevronDown } from "lucide-react";
import { KEY_BINDINGS } from "./keyboardConfig";
export default function KeyboardHUD({
  arm,
  frame,
  speedName,
  control,
}: {
  arm: string;
  frame: string;
  speedName: string;
  control: {
    pressed: string[];
    press: (key: string, pointer?: number) => void;
    release: (key: string, pointer?: number) => void;
    enabled: boolean;
  };
}) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="keyboard-hud">
      <div className="hud-title">
        <Keyboard size={15} />
        <b>键盘 6-DoF</b>
        <span>
          {arm === "left" ? "L 左臂" : "R 右臂"} ·{" "}
          {frame === "base" ? "BASE" : "TOOL"} · {speedName}
        </span>
        <button
          aria-label="折叠键盘 HUD"
          onClick={() => setCollapsed(!collapsed)}
        >
          <ChevronDown size={14} />
        </button>
      </div>
      {!collapsed && (
        <>
          <div className="hud-groups">
            {(["translation", "rotation", "gripper"] as const).map((group) => (
              <section key={group}>
                <small>
                  {group === "translation"
                    ? "平移 / mm"
                    : group === "rotation"
                      ? "旋转 / °"
                      : "夹爪"}
                </small>
                <div className="hud-keys">
                  {KEY_BINDINGS.filter((b) => b.group === group).map((b) => (
                    <button
                      key={b.key}
                      aria-label={"键盘 " + b.key + " " + b.label}
                      aria-pressed={control.pressed.includes(b.key)}
                      disabled={!control.enabled}
                      className={control.pressed.includes(b.key) ? "held" : ""}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        control.press(b.key, e.pointerId);
                      }}
                      onPointerUp={(e) => control.release(b.key, e.pointerId)}
                      onPointerCancel={(e) =>
                        control.release(b.key, e.pointerId)
                      }
                      onLostPointerCapture={(e) =>
                        control.release(b.key, e.pointerId)
                      }
                      onContextMenu={(e) => e.preventDefault()}
                    >
                      <kbd>{b.key}</kbd>
                      <span>{b.label}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
          <div className="hud-help">
            Tab 切换臂 · 1 / 2 / 3 速度 · Space 急停{" "}
            <span>
              {control.enabled
                ? "键盘 / 键帽按所选模式控制"
                : "连接并使能当前臂后可控制"}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
