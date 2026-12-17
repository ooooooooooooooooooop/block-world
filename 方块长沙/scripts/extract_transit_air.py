"""Extract Changsha Huanghua Airport runways/terminals and Changsha Maglev Express from OSM PBF.

Outputs UTF-8 (no BOM) JSON at data/transit/air-maglev-changsha.json (schema: changsha-transit/v1).
Deterministic across repeated runs (identical sha256).
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / ".python-deps"))
import osmium  # noqa: E402

PBF_REL = "data/raw/hunan-latest.osm.pbf"
MANIFEST_PATH = ROOT / "data" / "world-manifest.json"
OUT_PATH = ROOT / "data" / "transit" / "air-maglev-changsha.json"

EARTH_RADIUS_M = 6_371_008.8

# Huanghua International Airport bounding box (guards against unrelated aeroways in Hunan).
AIRPORT_BBOX = {
    "minLon": 113.20,
    "maxLon": 113.26,
    "minLat": 28.16,
    "maxLat": 28.22,
}

# Target OSM IDs verified in hunan-latest.osm.pbf
TARGET_AERODROME_REL = 16735999
TARGET_MAGLEV_REL = 16054767  # 磁浮高铁站 -> 磁浮机场站
TARGET_MAGLEV_MASTER_REL = 10084252
TARGET_MAGLEV_STATIONS = [
    {
        "id": "maglev-south",
        "name": "磁浮高铁站",
        "nameEn": "Changshanan Maglev Station",
        "osmId": 9189809827,
    },
    {
        "id": "maglev-langli",
        "name": "磁浮㮾梨",
        "nameEn": "Langli Maglev Station",
        "osmId": 4169334183,
    },
    {
        "id": "maglev-airport",
        "name": "磁浮机场站",
        "nameEn": "Huanghua Airport Maglev Station",
        "osmId": 9189809825,
    },
]


def to_world(lon: float, lat: float, origin: dict) -> dict:
    lat0 = math.radians(float(origin["lat"]))
    x = math.radians(lon - float(origin["lon"])) * EARTH_RADIUS_M * math.cos(lat0)
    z = -math.radians(lat - float(origin["lat"])) * EARTH_RADIUS_M
    return {"x": round(x, 3), "z": round(z, 3)}


def to_geo(x: float, z: float, origin: dict) -> tuple[float, float]:
    lat0 = math.radians(float(origin["lat"]))
    lon_scale = EARTH_RADIUS_M * math.cos(lat0)
    lon = float(origin["lon"]) + math.degrees(x / lon_scale)
    lat = float(origin["lat"]) - math.degrees(z / EARTH_RADIUS_M)
    return round(lon, 6), round(lat, 6)


def is_out_of_bounds(world_pt: dict, bounds: dict) -> bool:
    return (
        world_pt["x"] < bounds["minX"]
        or world_pt["x"] > bounds["maxX"]
        or world_pt["z"] < bounds["minZ"]
        or world_pt["z"] > bounds["maxZ"]
    )


def haversine_meters(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(a)))


def initial_bearing_deg(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    deg = (math.degrees(math.atan2(y, x)) + 360.0) % 360.0
    return round(deg, 2)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def in_airport_bbox(lon: float, lat: float) -> bool:
    return (
        AIRPORT_BBOX["minLon"] <= lon <= AIRPORT_BBOX["maxLon"]
        and AIRPORT_BBOX["minLat"] <= lat <= AIRPORT_BBOX["maxLat"]
    )


class TransitAirExtractor(osmium.SimpleHandler):
    def __init__(self) -> None:
        super().__init__()
        self.station_nodes: dict[int, dict] = {}
        self.runways: list[dict] = []
        self.terminals: list[dict] = []
        self.maglev_ways: dict[int, dict] = {}
        self.maglev_rel_way_ids: list[int] = []
        self.aerodrome_tags: dict[str, str] = {}

    def node(self, n) -> None:
        target_ids = {s["osmId"] for s in TARGET_MAGLEV_STATIONS}
        if n.id in target_ids and n.location.valid():
            self.station_nodes[int(n.id)] = {
                "osmId": int(n.id),
                "lon": round(float(n.location.lon), 6),
                "lat": round(float(n.location.lat), 6),
                "tags": {t.k: t.v for t in n.tags},
            }

    def way(self, w) -> None:
        tags = {t.k: t.v for t in w.tags}
        aeroway = tags.get("aeroway")
        if aeroway in {"runway", "terminal"}:
            pts = [
                (round(float(n.location.lon), 6), round(float(n.location.lat), 6))
                for n in w.nodes
                if n.location.valid()
            ]
            if pts and any(in_airport_bbox(lon, lat) for lon, lat in pts):
                if aeroway == "runway":
                    self.runways.append({"osmId": int(w.id), "tags": tags, "pts": pts})
                elif aeroway == "terminal":
                    self.terminals.append({"osmId": int(w.id), "tags": tags, "pts": pts})
        elif tags.get("railway") == "monorail" or "磁浮" in tags.get("name", ""):
            pts = [
                (int(n.ref), round(float(n.location.lon), 6), round(float(n.location.lat), 6))
                for n in w.nodes
                if n.location.valid()
            ]
            if pts and any(113.0 <= lon <= 113.3 and 28.1 <= lat <= 28.3 for _, lon, lat in pts):
                self.maglev_ways[int(w.id)] = {"osmId": int(w.id), "tags": tags, "pts": pts}

    def relation(self, r) -> None:
        if r.id == TARGET_AERODROME_REL:
            self.aerodrome_tags = {t.k: t.v for t in r.tags}
        elif r.id == TARGET_MAGLEV_REL:
            self.maglev_rel_way_ids = [
                int(m.ref) for m in r.members if str(m.type) == "w"
            ]


def stitch_maglev_ways(way_ids: list[int], ways_map: dict[int, dict]) -> list[tuple[float, float]]:
    """Stitch ordered relation ways into a continuous (lon, lat) polyline from Changshanan to Airport."""
    ordered_pts: list[tuple[float, float]] = []
    for wid in way_ids:
        w = ways_map.get(wid)
        if not w or len(w["pts"]) < 2:
            continue
        pts = [(lon, lat) for _, lon, lat in w["pts"]]
        if not ordered_pts:
            # Ensure first segment starts near Changshanan (west, smaller lon)
            if pts[0][0] > pts[-1][0]:
                pts.reverse()
            ordered_pts.extend(pts)
        else:
            last = ordered_pts[-1]
            d_head = math.hypot(pts[0][0] - last[0], pts[0][1] - last[1])
            d_tail = math.hypot(pts[-1][0] - last[0], pts[-1][1] - last[1])
            if d_tail < d_head:
                pts.reverse()
            # Skip duplicate junction point if within ~1m
            if math.hypot(pts[0][0] - last[0], pts[0][1] - last[1]) < 1e-5:
                ordered_pts.extend(pts[1:])
            else:
                ordered_pts.extend(pts)
    return ordered_pts


def main() -> None:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    origin = manifest["origin"]
    bounds = manifest["bounds"]

    prev_cwd = Path.cwd()
    os.chdir(ROOT)
    try:
        extractor = TransitAirExtractor()
        extractor.apply_file(PBF_REL, locations=True)
        pbf_sha256 = sha256_file(ROOT / PBF_REL)
    finally:
        os.chdir(prev_cwd)

    # 1. Process Terminals
    terminals_out = []
    for t in sorted(extractor.terminals, key=lambda x: x["osmId"]):
        pts = t["pts"]
        # Exclude closing duplicate vertex if closed polygon
        ring = pts[:-1] if len(pts) > 2 and pts[0] == pts[-1] else pts
        avg_lon = round(sum(p[0] for p in ring) / len(ring), 6)
        avg_lat = round(sum(p[1] for p in ring) / len(ring), 6)
        world = to_world(avg_lon, avg_lat, origin)
        name = t["tags"].get("name", "")
        term_code = "T1" if "T1" in name else ("T2" if "T2" in name else ("T3" if "T3" in name else name))
        terminals_out.append({
            "id": term_code.lower(),
            "code": term_code,
            "name": name,
            "nameEn": t["tags"].get("name:en", term_code),
            "osmType": "way",
            "osmId": t["osmId"],
            "lon": avg_lon,
            "lat": avg_lat,
            "world": world,
            "outOfBounds": is_out_of_bounds(world, bounds),
            "sourceTag": "osm-mapped",
        })
    terminals_out.sort(key=lambda x: x["code"])

    # 2. Process Runways
    runways_out = []
    for rw in sorted(extractor.runways, key=lambda x: x["osmId"]):
        pts = rw["pts"]
        # Order start -> end from north to south (higher lat -> lower lat) for consistent 18/36 azimuth
        p0, p1 = pts[0], pts[-1]
        if p0[1] < p1[1]:
            p0, p1 = p1, p0
        w0 = to_world(p0[0], p0[1], origin)
        w1 = to_world(p1[0], p1[1], origin)
        c_lon = round((p0[0] + p1[0]) / 2, 6)
        c_lat = round((p0[1] + p1[1]) / 2, 6)
        wc = to_world(c_lon, c_lat, origin)
        az = initial_bearing_deg(p0[0], p0[1], p1[0], p1[1])
        recip = round((az + 180.0) % 360.0, 2)
        tags = rw["tags"]
        construction = tags.get("construction") == "yes"
        length_m = float(tags["length"]) if "length" in tags else round(haversine_meters(p0[0], p0[1], p1[0], p1[1]), 1)
        width_m = float(tags["width"]) if "width" in tags else 45.0
        runways_out.append({
            "id": f"rwy-{tags.get('ref', str(rw['osmId'])).replace('/', '-')}",
            "ref": tags.get("ref", str(rw["osmId"])),
            "osmType": "way",
            "osmId": rw["osmId"],
            "sourceTag": "osm-mapped",
            "surface": tags.get("surface", "unknown"),
            "lengthMeters": length_m,
            "widthMeters": width_m,
            "construction": construction,
            "active": not construction,
            "azimuthDeg": az,
            "reciprocalAzimuthDeg": recip,
            "start": {
                "lon": p0[0],
                "lat": p0[1],
                "world": w0,
                "outOfBounds": is_out_of_bounds(w0, bounds),
            },
            "end": {
                "lon": p1[0],
                "lat": p1[1],
                "world": w1,
                "outOfBounds": is_out_of_bounds(w1, bounds),
            },
            "center": {
                "lon": c_lon,
                "lat": c_lat,
                "world": wc,
                "outOfBounds": is_out_of_bounds(wc, bounds),
            },
        })

    # 3. Process Maglev Track & Stations
    raw_polyline = stitch_maglev_ways(extractor.maglev_rel_way_ids, extractor.maglev_ways)
    track_points = []
    cum_dist = 0.0
    in_bounds_dist = 0.0
    out_bounds_dist = 0.0
    boundary_crossing = None

    for idx, (lon, lat) in enumerate(raw_polyline):
        w = to_world(lon, lat, origin)
        oob = is_out_of_bounds(w, bounds)
        if idx > 0:
            prev_lon, prev_lat = raw_polyline[idx - 1]
            prev_pt = track_points[-1]
            seg_len = haversine_meters(prev_lon, prev_lat, lon, lat)
            prev_x = prev_pt["world"]["x"]
            prev_z = prev_pt["world"]["z"]
            if not prev_pt["outOfBounds"] and oob and boundary_crossing is None and w["x"] > bounds["maxX"]:
                # Linear interpolation at worldBounds.maxX
                t = (bounds["maxX"] - prev_x) / (w["x"] - prev_x)
                bx = round(bounds["maxX"], 3)
                bz = round(prev_z + (w["z"] - prev_z) * t, 3)
                blon, blat = to_geo(bx, bz, origin)
                b_dist = round(cum_dist + seg_len * t, 2)
                boundary_crossing = {
                    "x": bx,
                    "z": bz,
                    "lon": blon,
                    "lat": blat,
                    "distanceMeters": b_dist,
                    "sourceTag": "osm-mapped",
                }
                in_bounds_dist += seg_len * t
                out_bounds_dist += seg_len * (1.0 - t)
            elif oob or prev_pt["outOfBounds"]:
                out_bounds_dist += seg_len
            else:
                in_bounds_dist += seg_len
            cum_dist += seg_len

        track_points.append({
            "lon": lon,
            "lat": lat,
            "world": w,
            "distanceMeters": round(cum_dist, 2),
            "outOfBounds": oob,
            "sourceTag": "osm-mapped",
        })

    # Match stations to nearest distance along track
    stations_out = []
    for st in TARGET_MAGLEV_STATIONS:
        node = extractor.station_nodes[st["osmId"]]
        w = to_world(node["lon"], node["lat"], origin)
        oob = is_out_of_bounds(w, bounds)
        nearest = min(
            track_points,
            key=lambda p: math.hypot(p["world"]["x"] - w["x"], p["world"]["z"] - w["z"]),
        )
        stations_out.append({
            "id": st["id"],
            "name": st["name"],
            "nameEn": st["nameEn"],
            "osmType": "node",
            "osmId": st["osmId"],
            "lon": node["lon"],
            "lat": node["lat"],
            "world": w,
            "outOfBounds": oob,
            "sourceTag": "osm-mapped",
            "distanceFromStartMeters": nearest["distanceMeters"],
        })

    payload = {
        "schemaVersion": "changsha-transit/v1",
        "source": {
            "osmPbf": PBF_REL,
            "osmPbfSha256": pbf_sha256,
            "worldManifest": "data/world-manifest.json",
            "origin": origin,
            "worldBounds": bounds,
        },
        "airport": {
            "name": extractor.aerodrome_tags.get("name", "长沙黄花国际机场"),
            "nameEn": extractor.aerodrome_tags.get("name:en", "Changsha Huanghua International Airport"),
            "iata": extractor.aerodrome_tags.get("iata", "CSX"),
            "icao": extractor.aerodrome_tags.get("icao", "ZGHA"),
            "osmType": "relation",
            "osmId": TARGET_AERODROME_REL,
            "sourceTag": "osm-mapped",
            "terminals": terminals_out,
            "runways": runways_out,
        },
        "maglev": {
            "name": "长沙磁浮快线",
            "nameEn": "Changsha Maglev Express",
            "colour": "#F891A5",
            "osmType": "relation",
            "osmId": TARGET_MAGLEV_REL,
            "routeMasterOsmId": TARGET_MAGLEV_MASTER_REL,
            "sourceTag": "osm-mapped",
            "stations": stations_out,
            "track": {
                "totalLengthMeters": round(cum_dist, 2),
                "inBoundsLengthMeters": round(in_bounds_dist, 2),
                "outOfBoundsLengthMeters": round(out_bounds_dist, 2),
                "worldEntryBoundary": boundary_crossing,
                "pointCount": len(track_points),
                "points": track_points,
            },
            "fares": {
                "currency": "CNY",
                "unit": "yuan",
                "fullFareYuan": 20,
                "partialFareYuan": 10,
                "matrix": {
                    "maglev-south": {"maglev-south": 0, "maglev-langli": 10, "maglev-airport": 20},
                    "maglev-langli": {"maglev-south": 10, "maglev-langli": 0, "maglev-airport": 10},
                    "maglev-airport": {"maglev-south": 20, "maglev-langli": 10, "maglev-airport": 0},
                },
                "fareSource": {
                    "authority": "长沙磁浮快线现行票价（湖南省发改委批复/长沙轨道交通官方票价表）",
                    "rule": "分段计价：磁浮高铁站—磁浮㮾梨 10元，磁浮㮾梨—磁浮机场站 10元，全程（磁浮高铁站—磁浮机场站）20元（整数元）",
                    "retrievalNote": "依据公开票价规则人工核定并锚定 1 长沙币 = 1 元人民币；OSM PBF 仅含 payment:* 标签不含具体票价数值。",
                },
            },
        },
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    out_sha = sha256_file(OUT_PATH)
    print(f"Wrote {OUT_PATH.relative_to(ROOT)} ({OUT_PATH.stat().st_size} bytes, sha256={out_sha})")
    print(f"Runways: {len(runways_out)}, Terminals: {len(terminals_out)}, Maglev points: {len(track_points)}, Total length: {round(cum_dist, 2)} m")


if __name__ == "__main__":
    main()
