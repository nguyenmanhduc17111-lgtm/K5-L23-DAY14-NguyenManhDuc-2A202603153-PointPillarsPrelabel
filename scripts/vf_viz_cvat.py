"""Đẩy task lên CVAT với point cloud tô màu dễ nhìn (chỉ đổi màu, KHÔNG đổi tọa độ).

Script này bọc `scripts/vf_cvat.py`: thay hàm `bin_to_pcd` (màu xám theo intensity)
bằng bản tô màu theo độ cao so với mặt đường, kèm độ sáng theo intensity.
Mọi lệnh con và tham số giữ nguyên như `vf_cvat.py`, chỉ thêm các tùy chọn màu ở đầu.

Ví dụ:
    python scripts/vf_viz_cvat.py --color height prelabel --student <ID> --task B --data <Data-VF> \
        --boxes d14_<ID>/pred_B.json --host http://localhost:8080 --user <tên>
    python scripts/vf_viz_cvat.py --color height --preview out/viz s02f25 --data <Data-VF>   # xuất .pcd để xem thử

Chế độ màu (--color):
    height     màu theo độ cao trên mặt đường (xanh dương = mặt đường -> đỏ = cao ~3 m)
    intensity  xám như bản gốc nhưng sáng hơn (gamma)
    mix        màu theo độ cao, độ sáng theo intensity
--ground-dim  làm tối điểm mặt đường (|h| < 0.15 m) để vật nổi bật; vẫn thấy mặt đường để đặt đáy hộp.

Ghi vào báo cáo: đã dùng công cụ tô màu này khi sửa nhãn (RULES.md).
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts import vf_common as vf  # noqa: E402
from scripts import vf_cvat  # noqa: E402

OPTS = {"color": "mix", "h_max": 3.0, "ground_dim": False, "gamma": 0.6}

# Bảng màu "turbo" rút gọn (0 -> 1): xanh đậm, xanh, lục, vàng, cam, đỏ.
_STOPS = np.array([0.0, 0.15, 0.35, 0.55, 0.75, 1.0])
_COLORS = np.array([
    [48, 18, 59], [40, 120, 240], [30, 220, 150],
    [200, 240, 50], [250, 150, 30], [200, 20, 20],
], dtype=np.float32)


def _colormap(t: np.ndarray) -> np.ndarray:
    t = np.clip(t, 0.0, 1.0)
    return np.stack([np.interp(t, _STOPS, _COLORS[:, c]) for c in range(3)], axis=1)


def _ground_z(xyz: np.ndarray) -> float:
    """Ước lượng cao độ mặt đường: phân vị 5% của z trong bán kính 25 m."""
    near = np.hypot(xyz[:, 0], xyz[:, 1]) < 25.0
    z = xyz[near, 2] if near.sum() > 100 else xyz[:, 2]
    return float(np.percentile(z, 5))


def _intensity01(inten: np.ndarray) -> np.ndarray:
    v = np.log1p(np.clip(inten, 0, None)) / np.log1p(50.0)
    return np.clip(v, 0.0, 1.0) ** OPTS["gamma"]


def colored_pcd(path: Path) -> bytes:
    pts = np.frombuffer(Path(path).read_bytes(), dtype="<f4").reshape(-1, 4)
    xyz, inten = pts[:, :3], pts[:, 3]
    h = xyz[:, 2] - _ground_z(xyz)
    mode = OPTS["color"]
    if mode == "intensity":
        g = 70 + 185 * _intensity01(inten)
        rgb = np.stack([g, g, g], axis=1)
    else:
        rgb = _colormap(h / OPTS["h_max"])
        if mode == "mix":
            rgb = rgb * (0.55 + 0.45 * _intensity01(inten))[:, None]
    if OPTS["ground_dim"]:
        rgb[np.abs(h) < 0.15] *= 0.45
    rgb = np.clip(rgb, 0, 255).astype(np.uint32)
    packed = (rgb[:, 0] << 16) | (rgb[:, 1] << 8) | rgb[:, 2]

    n = len(pts)
    body = np.zeros(n, dtype=[("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("rgb", "<u4")])
    body["x"], body["y"], body["z"], body["rgb"] = xyz[:, 0], xyz[:, 1], xyz[:, 2], packed
    header = (
        "# .PCD v0.7 - Point Cloud Data file format\nVERSION 0.7\n"
        "FIELDS x y z rgb\nSIZE 4 4 4 4\nTYPE F F F U\nCOUNT 1 1 1 1\n"
        f"WIDTH {n}\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\nPOINTS {n}\nDATA binary\n"
    ).encode("ascii")
    return header + body.tobytes()


def _lidar_path(data: Path, frame: str) -> Path:
    seq, index = vf.parse_frame_name(frame)
    stamp = vf.list_sequences(data)[seq][index]
    return Path(data) / f"sequence_{seq:02d}" / "lidar" / f"{stamp}.bin"


def main(argv=None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--color", choices=["height", "intensity", "mix"], default="mix")
    ap.add_argument("--h-max", type=float, default=3.0, help="độ cao (m) ứng với màu đỏ")
    ap.add_argument("--gamma", type=float, default=0.6, help="<1 làm điểm tối sáng lên")
    ap.add_argument("--ground-dim", action="store_true")
    ap.add_argument("--preview", metavar="OUT_DIR", help="chỉ xuất .pcd của các frame chỉ định rồi thoát")
    opts, rest = ap.parse_known_args(argv)
    OPTS.update(color=opts.color, h_max=opts.h_max, gamma=opts.gamma, ground_dim=opts.ground_dim)

    if opts.preview:
        pv = argparse.ArgumentParser()
        pv.add_argument("frames", nargs="+")
        pv.add_argument("--data", required=True)
        a = pv.parse_args(rest)
        out = Path(opts.preview)
        out.mkdir(parents=True, exist_ok=True)
        for f in a.frames:
            (out / f"{f}.pcd").write_bytes(colored_pcd(_lidar_path(Path(a.data), f)))
            print(f"Đã ghi {out / (f + '.pcd')}")
        return 0

    vf.bin_to_pcd = colored_pcd  # vf_cvat gọi vf.bin_to_pcd khi đóng gói task
    print(f"[viz] màu={opts.color} h_max={opts.h_max} gamma={opts.gamma} ground_dim={opts.ground_dim}")
    return vf_cvat.main(rest)


if __name__ == "__main__":
    raise SystemExit(main())
