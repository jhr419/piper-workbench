"""Keep each selected V4L2 camera's physical USB device when adding RGB+Depth."""

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.depth import devices

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "data_dir", type=Path, help="Directory containing camera_slots.json"
)
root = parser.parse_args().data_dir
rgb = json.loads((root / "camera_slots.json").read_text())
depth_path = root / "camera_depth_slots.json"
depth = json.loads(depth_path.read_text()) if depth_path.exists() else {}
found = devices()
changes = {}
for slot, source in rgb.items():
    if source and source.startswith("v4l2:"):
        node = source.split(":", 1)[1]
        matches = [d for d in found if node in d["nodes"]]
        if len(matches) != 1:
            raise SystemExit(
                f"{slot}: expected unique SDK camera for {node}, got {len(matches)}; no files written"
            )
        rgb[slot] = matches[0]["id"]
        depth[slot] = matches[0]["id"]
        changes[slot] = {"previous": source, "device": rgb[slot]}
for name, values in [("camera_slots.json", rgb), ("camera_depth_slots.json", depth)]:
    p = root / (name + ".tmp")
    p.write_text(json.dumps(values, ensure_ascii=False, indent=2))
    p.replace(root / name)
print(json.dumps(changes, ensure_ascii=False))
