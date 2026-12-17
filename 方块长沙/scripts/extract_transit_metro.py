"""Extract Changsha Metro lines 1-6 and stations from local OSM PBF.

Run from the repository root:
  python -X utf8 scripts/extract_transit_metro.py
"""
import json
import math
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / ".python-deps"))
import osmium  # noqa: E402

PBF_REL = "data/raw/hunan-latest.osm.pbf"
PBF_PATH = ROOT / PBF_REL
MANIFEST_PATH = ROOT / "data" / "world-manifest.json"
OUTPUT_PATH = ROOT / "data" / "transit" / "metro-changsha.json"

EARTH_RADIUS_M = 6_371_008.8
ORIGIN_LON = 113.0
ORIGIN_LAT = 28.2
CHUNK_SIZE = 1024
MAX_TRACK_PROJECTION_DIST_M = 250.0
TRACK_WAY_ROLES = {"", "forward", "backward"}

# Official Changsha Metro master relations in hunan-latest.osm.pbf (Lines 1..6)
LINE_MASTERS = [
    {"ref": "1", "masterId": 7875257, "name": "长沙地铁1号线", "nameEn": "Line 1"},
    {"ref": "2", "masterId": 7875250, "name": "长沙地铁2号线", "nameEn": "Line 2"},
    {"ref": "3", "masterId": 11257190, "name": "长沙地铁3号线", "nameEn": "Line 3"},
    {"ref": "4", "masterId": 9632502, "name": "长沙地铁4号线", "nameEn": "Line 4"},
    {"ref": "5", "masterId": 11257230, "name": "长沙地铁5号线", "nameEn": "Line 5"},
    {"ref": "6", "masterId": 14303415, "name": "长沙地铁6号线", "nameEn": "Line 6"},
]

# Fallback English names for Line 3 stops lacking name:en in OSM snapshot.
EN_NAME_FALLBACK = {
    "洋湖湿地": "Yanghu Wetland",
    "洋湖新城": "Yanghu New Town",
    "阳光": "Yangguang",
    "中南大学": "Central South University",
    "灵官渡": "Lingguandu",
    "东塘": "Dongtang",
    "桂花公园": "Guihua Park",
    "阿弥岭": "Amiling",
    "朝阳村": "Chaoyangcun",
    "烈士公园东": "Martyrs Park East",
    "四方坪": "Sifangping",
    "雅雀湖": "Yaquehu",
    "长沙大学": "Changsha University",
    "月湖公园北": "Yuehu Park North",
    "湘龙": "Xianglong",
    "星沙": "Xingsha",
    "松雅湖(南)": "Songya Lake (South)",
    "星沙文体中心": "Xingsha Culture and Sports Center",
    "螺丝塘": "Luositang",
    "广生": "Guangsheng",
}


def to_world(lon: float, lat: float) -> tuple[float, float]:
    """Match src/geo.mjs toWorld(lon, lat, {lon: 113, lat: 28.2}): +z points south."""
    lat0 = math.radians(ORIGIN_LAT)
    x = math.radians(lon - ORIGIN_LON) * EARTH_RADIUS_M * math.cos(lat0)
    z = -math.radians(lat - ORIGIN_LAT) * EARTH_RADIUS_M
    return x, z


def chunk_key(x: float, z: float) -> str:
    return f"{math.floor(x / CHUNK_SIZE)}_{math.floor(z / CHUNK_SIZE)}"


class RelationPass(osmium.SimpleHandler):
    def __init__(self, master_ids: set[int]):
        super().__init__()
        self.master_ids = master_ids
        self.masters: dict[int, tuple[dict[str, str], list[int]]] = {}
        self.routes: dict[int, tuple[dict[str, str], list[int], list[int]]] = {}
        self.needed_nodes: set[int] = set()
        self.needed_ways: set[int] = set()

    def relation(self, r):
        tags = {t.k: t.v for t in r.tags}
        if r.id in self.master_ids:
            child_ids = [m.ref for m in r.members if m.type == "r"]
            self.masters[r.id] = (tags, child_ids)
        elif tags.get("route") == "subway":
            stops = [m.ref for m in r.members if m.type == "n" and m.role == "stop"]
            ways = [m.ref for m in r.members if m.type == "w" and m.role in TRACK_WAY_ROLES]
            self.routes[r.id] = (tags, stops, ways)

    def finalize_needed(self):
        for master_id in self.master_ids:
            _, child_ids = self.masters[master_id]
            for cid in child_ids:
                _, stops, ways = self.routes[cid]
                self.needed_nodes.update(stops)
                self.needed_ways.update(ways)


class WayPass(osmium.SimpleHandler):
    def __init__(self, needed_ways: set[int]):
        super().__init__()
        self.needed_ways = needed_ways
        self.ways: dict[int, list[int]] = {}
        self.needed_nodes: set[int] = set()

    def way(self, w):
        if w.id in self.needed_ways:
            nids = [n.ref for n in w.nodes]
            self.ways[w.id] = nids
            self.needed_nodes.update(nids)


class NodePass(osmium.SimpleHandler):
    def __init__(self, needed_nodes: set[int]):
        super().__init__()
        self.needed_nodes = needed_nodes
        self.nodes: dict[int, tuple[float, float, dict[str, str]]] = {}

    def node(self, n):
        if n.id in self.needed_nodes:
            self.nodes[n.id] = (
                float(n.location.lon),
                float(n.location.lat),
                {t.k: t.v for t in n.tags},
            )


def chain_way_nodes(way_ids: list[int], way_nodes: dict[int, list[int]]) -> list[list[int]]:
    """Stitch ordered OSM route ways into contiguous node-id chains."""
    chains: list[list[int]] = []
    for wid in way_ids:
        nids = way_nodes.get(wid)
        if not nids or len(nids) < 2:
            continue
        if not chains:
            chains.append(list(nids))
            continue
        cur = chains[-1]
        if cur[-1] == nids[0]:
            cur.extend(nids[1:])
        elif cur[-1] == nids[-1]:
            cur.extend(list(reversed(nids))[1:])
        elif cur[0] == nids[-1]:
            chains[-1] = list(nids) + cur[1:]
        elif cur[0] == nids[0]:
            chains[-1] = list(reversed(nids)) + cur[1:]
        else:
            chains.append(list(nids))
    return chains


def build_polyline_cum_lengths(pts: list[tuple[float, float]]) -> list[float]:
    cum = [0.0]
    for i in range(len(pts) - 1):
        cum.append(cum[-1] + math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]))
    return cum


def project_point_to_polyline(
    px: float,
    pz: float,
    pts: list[tuple[float, float]],
    cum: list[float],
) -> tuple[float, float]:
    """Project (px, pz) onto polyline; return (arc_length_m, perp_distance_m)."""
    best_dist2 = float("inf")
    best_s = 0.0
    for i in range(len(pts) - 1):
        ax, az = pts[i]
        bx, bz = pts[i + 1]
        dx = bx - ax
        dz = bz - az
        seg2 = dx * dx + dz * dz
        if seg2 <= 1e-12:
            t = 0.0
        else:
            t = max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / seg2))
        qx = ax + t * dx
        qz = az + t * dz
        d2 = (px - qx) ** 2 + (pz - qz) ** 2
        if d2 < best_dist2:
            best_dist2 = d2
            best_s = cum[i] + t * math.sqrt(seg2)
    return best_s, math.sqrt(best_dist2)


def compute_segment_distances(
    stop_coords: list[tuple[float, float]],
    way_ids: list[int],
    way_nodes: dict[int, list[int]],
    node_map: dict[int, tuple[float, float, dict[str, str]]],
) -> tuple[list[float], list[str]]:
    """Compute inter-stop distances along OSM track polylines, falling back to straight-line only on gaps."""
    chains_raw = chain_way_nodes(way_ids, way_nodes)
    polylines: list[tuple[list[tuple[float, float]], list[float]]] = []
    for chain in chains_raw:
        pts = [to_world(node_map[nid][0], node_map[nid][1]) for nid in chain if nid in node_map]
        if len(pts) >= 2:
            polylines.append((pts, build_polyline_cum_lengths(pts)))

    stop_projs: list[tuple[int, float, float] | None] = []
    for sx, sz in stop_coords:
        best: tuple[int, float, float] | None = None
        for cidx, (pts, cum) in enumerate(polylines):
            arc_s, perp_d = project_point_to_polyline(sx, sz, pts, cum)
            if best is None or perp_d < best[2]:
                best = (cidx, arc_s, perp_d)
        stop_projs.append(best)

    seg_meters: list[float] = []
    seg_methods: list[str] = []
    for i in range(len(stop_coords) - 1):
        straight_d = math.hypot(
            stop_coords[i + 1][0] - stop_coords[i][0],
            stop_coords[i + 1][1] - stop_coords[i][1],
        )
        p0 = stop_projs[i]
        p1 = stop_projs[i + 1]
        if (
            p0 is not None
            and p1 is not None
            and p0[0] == p1[0]
            and p0[2] <= MAX_TRACK_PROJECTION_DIST_M
            and p1[2] <= MAX_TRACK_PROJECTION_DIST_M
        ):
            track_d = abs(p1[1] - p0[1])
            if track_d > 0.0:
                # Guard against tiny (<4m) dual-track midpoint normal shortening so track >= straight
                seg_meters.append(round(max(track_d, straight_d), 2))
                seg_methods.append("track-polyline")
                continue
        seg_meters.append(round(straight_d, 2))
        seg_methods.append("straight-fallback")

    return seg_meters, seg_methods


def build_dataset() -> dict:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    playable_chunks = set(manifest["chunks"].keys())

    # osmium C++ Reader on Windows requires a relative ASCII path when ROOT contains non-ASCII chars.
    prev_cwd = Path.cwd()
    os.chdir(ROOT)
    try:
        master_ids = {cfg["masterId"] for cfg in LINE_MASTERS}
        rel_pass = RelationPass(master_ids)
        rel_pass.apply_file(PBF_REL)
        rel_pass.finalize_needed()

        way_pass = WayPass(rel_pass.needed_ways)
        way_pass.apply_file(PBF_REL)

        all_needed_nodes = rel_pass.needed_nodes | way_pass.needed_nodes
        node_pass = NodePass(all_needed_nodes)
        node_pass.apply_file(PBF_REL)
    finally:
        os.chdir(prev_cwd)

    # Build a cross-line name:en lookup from OSM nodes first
    osm_en_by_name: dict[str, str] = {}
    for _, _, tags in node_pass.nodes.values():
        zh = tags.get("name", "").strip()
        en = tags.get("name:en", "").strip()
        if zh and en and zh not in osm_en_by_name:
            osm_en_by_name[zh] = en

    lines_out = []
    stops_out = []

    for cfg in LINE_MASTERS:
        ref = cfg["ref"]
        line_id = f"line-{ref}"
        mtags, child_ids = rel_pass.masters[cfg["masterId"]]
        colour = (mtags.get("colour") or "#888888").upper()

        # Sort child_ids deterministically by first/last stop name or relation id
        if len(child_ids) < 2:
            raise RuntimeError(f"Line {ref} missing directional route relations")
        dir0_id, dir1_id = child_ids[0], child_ids[1]
        dir0_tags, dir0_nodes, dir0_ways = rel_pass.routes[dir0_id]
        dir1_tags, dir1_nodes, _dir1_ways = rel_pass.routes[dir1_id]

        # Pair forward and reverse stop_position nodes by station name
        rev_by_name: dict[str, int] = {}
        for nid in dir1_nodes:
            sname = node_pass.nodes[nid][2].get("name", "").strip()
            if sname not in rev_by_name:
                rev_by_name[sname] = nid

        line_stop_ids = []
        line_stop_coords = []

        for idx, nid0 in enumerate(dir0_nodes):
            lon0, lat0, tags0 = node_pass.nodes[nid0]
            sname = tags0.get("name", "").strip()
            nid1 = rev_by_name.get(sname)
            if nid1 is not None and nid1 != nid0:
                lon1, lat1, tags1 = node_pass.nodes[nid1]
                lon = (lon0 + lon1) / 2.0
                lat = (lat0 + lat1) / 2.0
                osm_ids = sorted([nid0, nid1])
                en_name = (
                    tags0.get("name:en")
                    or tags1.get("name:en")
                    or osm_en_by_name.get(sname)
                    or EN_NAME_FALLBACK.get(sname)
                    or sname
                ).strip()
            else:
                lon, lat = lon0, lat0
                osm_ids = [nid0]
                en_name = (
                    tags0.get("name:en")
                    or osm_en_by_name.get(sname)
                    or EN_NAME_FALLBACK.get(sname)
                    or sname
                ).strip()

            wx, wz = to_world(lon, lat)
            ck = chunk_key(wx, wz)
            in_playable = ck in playable_chunks
            stop_id = f"{line_id}:stop-{idx + 1:02d}"

            stop_rec = {
                "id": stop_id,
                "lineId": line_id,
                "lineRef": ref,
                "order": idx,
                "name": sname,
                "nameEn": en_name,
                "osmNodeIds": osm_ids,
                "lon": round(lon, 7),
                "lat": round(lat, 7),
                "x": round(wx, 3),
                "z": round(wz, 3),
                "chunkKey": ck,
                "inPlayableChunk": in_playable,
                "outOfBounds": not in_playable,
            }
            stops_out.append(stop_rec)
            line_stop_ids.append(stop_id)
            line_stop_coords.append((wx, wz))

        seg_fwd, methods_fwd = compute_segment_distances(
            line_stop_coords,
            dir0_ways,
            way_pass.ways,
            node_pass.nodes,
        )
        seg_rev = list(reversed(seg_fwd))
        methods_rev = list(reversed(methods_fwd))
        dir_method = (
            "track-polyline"
            if methods_fwd and all(m == "track-polyline" for m in methods_fwd)
            else "straight-fallback"
        )

        first_name = node_pass.nodes[dir0_nodes[0]][2].get("name", "").strip()
        last_name = node_pass.nodes[dir0_nodes[-1]][2].get("name", "").strip()

        lines_out.append({
            "id": line_id,
            "ref": ref,
            "name": cfg["name"],
            "nameEn": cfg["nameEn"],
            "colour": colour,
            "osmMasterId": cfg["masterId"],
            "stopIds": line_stop_ids,
            "directions": [
                {
                    "id": f"{line_id}:fwd",
                    "osmRelationId": dir0_id,
                    "name": dir0_tags.get("name", f"{first_name} → {last_name}"),
                    "from": first_name,
                    "to": last_name,
                    "stopIds": line_stop_ids,
                    "segmentMeters": seg_fwd,
                    "segmentDistanceMethods": methods_fwd,
                    "distanceMethod": dir_method,
                    "totalMeters": round(sum(seg_fwd), 2),
                },
                {
                    "id": f"{line_id}:rev",
                    "osmRelationId": dir1_id,
                    "name": dir1_tags.get("name", f"{last_name} → {first_name}"),
                    "from": last_name,
                    "to": first_name,
                    "stopIds": list(reversed(line_stop_ids)),
                    "segmentMeters": seg_rev,
                    "segmentDistanceMethods": methods_rev,
                    "distanceMethod": dir_method,
                    "totalMeters": round(sum(seg_rev), 2),
                },
            ],
        })

    return {
        "schemaVersion": "changsha-transit/v1",
        "city": "Changsha",
        "source": {
            "pbf": "data/raw/hunan-latest.osm.pbf",
            "manifest": "data/world-manifest.json",
            "projection": {
                "earthRadiusM": EARTH_RADIUS_M,
                "origin": {"lon": ORIGIN_LON, "lat": ORIGIN_LAT},
                "zAxis": "south",
                "chunkSize": CHUNK_SIZE,
            },
            "distanceBasis": "Inter-stop arc-length projected along OSM subway route track polylines in world metres (falls back to straight-line distance only if track ways are missing or disconnected).",
        },
        "fares": {
            "currency": "CNY",
            "unit": "yuan",
            "tiers": [
                {"maxKm": 6, "fareYuan": 2, "label": "6公里以内（含）2元"},
                {"minKm": 6, "maxKm": 16, "stepKm": 5, "stepYuan": 1, "label": "6-16公里每5公里加1元"},
                {"minKm": 16, "maxKm": 30, "stepKm": 7, "stepYuan": 1, "label": "16-30公里每7公里加1元"},
                {"minKm": 30, "stepKm": 9, "stepYuan": 1, "label": "30公里以上每9公里加1元"},
            ],
            "note": "1:1 现实长沙地铁单程全票整数元分段计价；储值卡/学生卡等小数折扣待账本支持分后接入。",
        },
        "lines": lines_out,
        "stops": stops_out,
    }


def main():
    dataset = build_dataset()
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    serialized = json.dumps(dataset, ensure_ascii=False, indent=2) + "\n"
    OUTPUT_PATH.write_text(serialized, encoding="utf-8", newline="\n")
    oob_count = sum(1 for s in dataset["stops"] if s["outOfBounds"])
    print(
        f"Extracted {len(dataset['lines'])} lines, {len(dataset['stops'])} line-stops "
        f"({oob_count} outOfBounds) -> {OUTPUT_PATH.relative_to(ROOT)}"
    )


if __name__ == "__main__":
    main()
