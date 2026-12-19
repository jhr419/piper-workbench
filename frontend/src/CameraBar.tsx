import { useEffect, useState } from "react";
import { Camera, ChevronDown, RefreshCw, Plus } from "lucide-react";
const labels: Record<string, string> = {
  left_wrist: "左臂腕部",
  head: "头部",
  right_wrist: "右臂腕部",
};
type Channels = { rgb: string | null; depth: string | null };
export default function CameraBar({
  mode,
  arm,
  api,
  onError,
}: {
  mode: string;
  arm: string;
  api: (path: string, method?: string, body?: any) => Promise<any>;
  onError: (v: string) => void;
}) {
  const [sources, setSources] = useState<any[]>([]),
    [slots, setSlots] = useState<Record<string, Channels>>({}),
    [collapsed, setCollapsed] = useState(false),
    [errors, setErrors] = useState<Record<string, boolean>>({}),
    [revision, setRevision] = useState<Record<string, number>>({});
  const refresh = async () => {
    try {
      const [s, b] = await Promise.all([
        api("cameras"),
        api("camera/bindings"),
      ]);
      setSources(s);
      setSlots(b);
    } catch (e: any) {
      onError(e.message);
    }
  };
  useEffect(() => {
    refresh();
  }, []);
  const bind = async (slot: string, channel: string, id: string) => {
    try {
      await api("camera/slots/" + slot, "PUT", {
        source_id: id || null,
        channel,
      });
      setSlots(await api("camera/bindings"));
      setErrors((v) => ({
        ...v,
        [slot + "rgb"]: false,
        [slot + "depth"]: false,
      }));
      setRevision((v) => ({ ...v, [slot]: (v[slot] || 0) + 1 }));
    } catch (e: any) {
      onError(e.message);
    }
  };
  const visible =
    mode === "dual"
      ? ["left_wrist", "head", "right_wrist"]
      : arm === "left"
        ? ["left_wrist", "head"]
        : ["head", "right_wrist"];
  return (
    <section className="camera-strip">
      <div className="camera-strip-title">
        <Camera size={15} />
        <b>视觉监控</b>
        <span>RGB + DEPTH / {visible.length} CAMERAS</span>
        <button
          onClick={async () => {
            const source = prompt("输入 RTSP / HTTP 摄像头地址");
            if (!source) return;
            const name = prompt("摄像头名称", "网络摄像头");
            if (!name) return;
            try {
              await api("cameras", "POST", { name, source });
              await refresh();
            } catch (e: any) {
              onError(e.message);
            }
          }}
        >
          <Plus size={13} />
          添加流地址
        </button>
        <button
          aria-label="折叠摄像头"
          onClick={() => setCollapsed(!collapsed)}
        >
          <ChevronDown size={15} />
          {collapsed ? "展开" : "折叠"}
        </button>
      </div>
      <div
        className={"camera-cards " + (collapsed ? "collapsed" : "")}
        style={{
          gridTemplateColumns: `repeat(${visible.length}, minmax(0,1fr))`,
        }}
      >
        {visible.map((slot) => (
          <article key={slot} className="camera-card" data-slot={slot}>
            <div className="camera-card-head">
              <b>{labels[slot]}</b>
              <small>RGB / DEPTH</small>
              <button
                title={"刷新" + labels[slot] + "设备"}
                className="icon"
                onClick={refresh}
              >
                <RefreshCw size={13} />
              </button>
            </div>
            <div className="camera-bindings">
              {(["rgb", "depth"] as const).map((channel) => (
                <label key={channel}>
                  <span>{channel.toUpperCase()}</span>
                  <select
                    aria-label={
                      labels[slot] + " " + channel.toUpperCase() + " 源"
                    }
                    value={slots[slot]?.[channel] || ""}
                    onChange={(e) => bind(slot, channel, e.target.value)}
                  >
                    <option value="">关闭 / 未配置</option>
                    {slots[slot]?.[channel] &&
                      !sources.some((s) => s.id === slots[slot][channel]) && (
                        <option value={slots[slot][channel]!}>
                          设备已移除
                        </option>
                      )}
                    {sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            {(["rgb", "depth"] as const).map((channel) => {
              const key = slot + channel;
              return (
                <div key={channel} className={"camera-picture " + channel}>
                  <span className="channel-badge">{channel.toUpperCase()}</span>
                  {!collapsed && slots[slot]?.[channel] && !errors[key] ? (
                    <img
                      key={slots[slot][channel]! + "-" + (revision[slot] || 0)}
                      alt={
                        labels[slot] + " " + channel.toUpperCase() + " 实时画面"
                      }
                      src={
                        "/api/camera/slot/" +
                        slot +
                        "/" +
                        channel +
                        "/stream?v=" +
                        (revision[slot] || 0)
                      }
                      onError={() => setErrors((v) => ({ ...v, [key]: true }))}
                    />
                  ) : (
                    <div>
                      <Camera size={19} />
                      <span>
                        {errors[key]
                          ? "画面不可用"
                          : channel === "depth"
                            ? "未配置深度源"
                            : "尚未选择 RGB 源"}
                      </span>
                      {errors[key] && (
                        <button
                          onClick={() => {
                            setErrors((v) => ({ ...v, [key]: false }));
                            setRevision((v) => ({
                              ...v,
                              [slot]: (v[slot] || 0) + 1,
                            }));
                          }}
                        >
                          重新连接
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </article>
        ))}
      </div>
    </section>
  );
}
