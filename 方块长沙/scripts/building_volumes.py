"""Deterministic composition of source building outlines and dimensioned parts.

This is an S4 specification prototype. It keeps source claims, authored fallback
geometry, and unresolved source objects explicitly separate.
"""
from __future__ import annotations

from copy import deepcopy
import hashlib
import math
import re

from shapely.geometry import GeometryCollection, MultiPolygon, Polygon
from shapely.ops import unary_union
from shapely.strtree import STRtree


_FALSE = {"", "no", "false", "0", "none"}
_EPSILON = 1e-7


def _source_key(building):
    asset = building.get("assetSource") or {}
    key = asset.get("key")
    if key:
        return str(key)
    source_type = (building.get("heightProvenance") or {}).get("sourceType")
    source_id = building.get("id")
    return f"{source_type}/{source_id}" if source_type and source_id is not None else str(source_id or "unknown")


def _tags(building):
    return (building.get("assetSource") or {}).get("tags") or {}


def _is_part(building, explicitly_part=False):
    raw = _tags(building).get("building:part")
    marked = raw is not None and str(raw).strip().lower() not in _FALSE
    return marked or explicitly_part


def _polygons(geometry):
    if geometry is None or geometry.is_empty:
        return []
    if isinstance(geometry, Polygon):
        return [geometry] if geometry.area > _EPSILON else []
    if isinstance(geometry, (MultiPolygon, GeometryCollection)) or hasattr(geometry, "geoms"):
        result = []
        for child in geometry.geoms:
            result.extend(_polygons(child))
        return result
    return []


def _geom_hash(geometry):
    normalized = geometry.normalize() if hasattr(geometry, "normalize") else geometry
    return hashlib.sha256(normalized.wkb).hexdigest()[:20]


def _number(value, allow_zero=False):
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        parsed = float(value)
    elif isinstance(value, str):
        text = value.strip()
        # Same explicit units as the formal source parser; do not guess malformed units.
        measure = re.fullmatch(r"([+]?(?:\d+\.?\d*|\.\d+))\s*(m|米|ft|feet)?", text, re.I)
        if not measure:
            return None
        parsed = float(measure.group(1))
        if (measure.group(2) or "").lower() in {"ft", "feet"}:
            parsed *= 0.3048
    else:
        return None
    if not math.isfinite(parsed) or parsed < 0 or (parsed == 0 and not allow_zero):
        return None
    return parsed


def _height(building):
    """Return same-source normalized height first, never a default 6m."""
    tags = _tags(building)
    source = str(building.get("heightSource") or "")
    provenance = building.get("heightProvenance") or {}
    method = str(provenance.get("method") or source)
    provenance_id = provenance.get("sourceId")
    same_source = provenance_id is not None and str(provenance_id) == str(building.get("id"))
    if source and source != "default-estimate" and method != "default-estimate" and same_source:
        for candidate in (provenance.get("normalizedHeightMeters"), provenance.get("adoptedHeightMeters"), building.get("height")):
            value = _number(candidate)
            if value is not None:
                return value, "existing-nondefault-height"

    direct = _number(tags.get("height"))
    if direct is not None:
        return direct, "height-tag"
    levels = _number(tags.get("building:levels"))
    if levels is not None:
        return levels * 3.0, "levels-estimate"
    return None, "no-valid-nondefault-height"


def _vertical_bounds(building, top):
    tags = _tags(building)
    reasons = []
    raw_min_height = tags.get("min_height")
    min_height = _number(raw_min_height, allow_zero=True)
    if raw_min_height is not None and str(raw_min_height).strip() and min_height is None:
        return None, "invalid-min-height-unit-or-value"
    min_basis = "source-min-height" if raw_min_height is not None and str(raw_min_height).strip() else "ground"
    if min_height is None:
        min_height = 0.0
        min_level = _number(tags.get("building:min_level"), allow_zero=True)
        levels = _number(tags.get("building:levels"))
        if min_level is not None and min_level > 0:
            if levels is not None and min_level < levels:
                min_height = top * min_level / levels
                min_basis = "source-min-level; estimated floor pitch"
                reasons.append("min-level-height-estimate")
            else:
                return None, "min-level-not-below-level-count"
    if min_height >= top - _EPSILON:
        return None, "min-height-not-below-top"
    return {"minHeight": float(min_height), "maxHeight": float(top)}, min_basis, reasons


def _row_instance(row):
    geometry = row.get("geometry")
    if geometry is None or not isinstance(geometry, Polygon) or geometry.is_empty or geometry.area <= _EPSILON:
        return None
    return {"row": row, "key": _source_key(row), "geometry": geometry,
            "geometryHash": _geom_hash(geometry), "tags": _tags(row)}


def _member_key(member):
    kind = member.get("type")
    ref = member.get("ref")
    if kind in {"w", "r"} and ref is not None:
        return f"{'way' if kind == 'w' else 'relation'}/{ref}"
    return None


def _make_volume(instance, geometry, bounds, facade_bounds, datum_geometry,
                 role, parent_key, basis):
    row = deepcopy(instance["row"])
    row["geometry"] = geometry
    row["facadeGeometry"] = instance["geometry"]
    row["datumGeometry"] = datum_geometry
    row["volumeBounds"] = {"minHeight": float(bounds["minHeight"]), "maxHeight": float(bounds["maxHeight"])}
    row["facadeBounds"] = {"minHeight": float(facade_bounds["minHeight"]), "maxHeight": float(facade_bounds["maxHeight"])}
    row["structure"] = {
        "schemaVersion": 1,
        "id": f"{role}:{instance['key']}:{_geom_hash(geometry)}:{bounds['minHeight']:.6f}:{bounds['maxHeight']:.6f}",
        "role": role,
        "sourceKey": instance["key"],
        "parentKey": parent_key,
        "basis": basis,
        "reviewRequired": True,
    }
    return row


def _covered(parent_geometry, part_geometries):
    if not part_geometries or parent_geometry.area <= _EPSILON:
        return False, 0.0
    union = unary_union(part_geometries)
    ratio = min(1.0, union.intersection(parent_geometry).area / parent_geometry.area)
    complete = parent_geometry.difference(union).area <= max(_EPSILON, parent_geometry.area * 1e-8)
    return complete, ratio


def compose_building_volumes(buildings, relations=()):
    """Compose source building parts over outlines without modifying inputs.

    ``volumeBounds`` and ``facadeBounds`` are metres above the group's common
    source datum. An outline fallback remains an explicitly authored estimate.
    """
    original_rows = list(buildings)
    instances, rejected = [], []
    for row in original_rows:
        instance = _row_instance(row)
        if instance is None:
            rejected.append({"sourceKey": _source_key(row), "reason": "empty-or-invalid-polygon-component"})
        else:
            instances.append(instance)
    instances.sort(key=lambda item: (item["key"], item["geometryHash"], str(item["row"].get("id", ""))))
    by_key = {}
    for instance in instances:
        by_key.setdefault(instance["key"], []).append(instance)

    # Explicit OSM building relations take precedence over geometric containment.
    explicit_part_parent = {}
    explicit_part_seen = set()
    for relation in sorted(relations or (), key=lambda item: str(item.get("id", ""))):
        tags = relation.get("tags") or {}
        if tags.get("type") != "building":
            continue
        outlines = sorted({key for member in relation.get("members", ())
                           if member.get("role") == "outline" and (key := _member_key(member))})
        parts = sorted({key for member in relation.get("members", ())
                        if member.get("role") == "part" and (key := _member_key(member))})
        for part_key in parts:
            explicit_part_seen.add(part_key)
            explicit_part_parent.setdefault(part_key, []).append({
                "relationId": str(relation.get("id")), "outlineKeys": outlines,
            })

    parts = [item for item in instances if _is_part(item["row"], item["key"] in explicit_part_seen)]
    part_identity = {id(item) for item in parts}
    outlines = [item for item in instances if id(item) not in part_identity and
                str(item["tags"].get("building", "")).lower() not in _FALSE]
    outline_tree = STRtree([item["geometry"] for item in outlines]) if outlines else None
    assignment = {}
    part_audit = []

    for part in parts:
        part_key, geometry = part["key"], part["geometry"]
        direct = explicit_part_parent.get(part_key, [])
        candidates = []
        parent = None
        basis = None
        relation_error = None
        if direct:
            outline_keys = {key for ref in direct for key in ref["outlineKeys"]}
            malformed = any(not ref["outlineKeys"] or len(ref["outlineKeys"]) != 1 for ref in direct)
            if not malformed and len(outline_keys) == 1:
                parent_key = next(iter(outline_keys))
                candidates = list(by_key.get(parent_key, []))
                contained = [candidate for candidate in candidates if candidate in outlines and candidate["geometry"].covers(geometry)]
                if len(contained) == 1:
                    parent = contained[0]
                elif len(candidates) == 1 and candidates[0] in outlines:
                    parent = candidates[0]
                    if not parent["geometry"].covers(geometry):
                        relation_error = "explicit-part-outside-outline"
                else:
                    relation_error = "explicit-outline-missing-or-ambiguous"
                basis = "explicit-building-relation"
            else:
                relation_error = "explicit-building-relation-has-ambiguous-outline-role"
                basis = "explicit-building-relation-unresolved"
        else:
            nearby = [outlines[int(i)] for i in outline_tree.query(geometry, predicate='intersects')] if outline_tree is not None else []
            candidates = [candidate for candidate in nearby
                          if candidate["key"] != part_key and candidate["geometry"].covers(geometry)]
            if len(candidates) == 1:
                parent = candidates[0]
                basis = "unique-exact-containment"
            elif len(candidates) > 1:
                relation_error = "multiple-exact-containment-parents"
                basis = "containment-ambiguous"
            else:
                relation_error = "no-exact-containment-parent"
                basis = "independent-or-parent-not-in-input"

        top, height_basis = _height(part["row"])
        bounds, bound_basis, bound_reasons = (None, None, [])
        if top is not None:
            result = _vertical_bounds(part["row"], top)
            if len(result) == 2:
                bounds, reason = result
                if reason:
                    bound_reasons.append(reason)
            else:
                bounds, bound_basis, bound_reasons = result
        is_valid = bounds is not None
        reasons = ([relation_error] if relation_error else []) + bound_reasons
        if top is None:
            reasons.append(height_basis)
        item = {"instance": part, "parent": parent, "parentKey": parent["key"] if parent else None,
                "bounds": bounds, "heightBasis": height_basis, "boundBasis": bound_basis,
                "valid": is_valid, "reason": reasons, "basis": basis,
                "candidates": sorted({candidate["key"] for candidate in candidates}),
                "conflicts": []}
        assignment[id(part)] = item
        part_audit.append({
            "key": part_key, "tags": deepcopy(part["tags"]), "originalGeometry": geometry,
            "parentKey": item["parentKey"], "basis": basis, "candidates": item["candidates"],
            "resolved": parent is not None, "hasUsableDimensions": is_valid,
            "heightBasis": height_basis, "volumeBounds": bounds,
            "reasons": list(reasons), "conflicts": item["conflicts"],
        })

    volumes = []
    consumed = set()
    group_audit = []
    outline_instances = {id(item) for item in outlines}
    part_ids = {id(item) for item in parts}

    # Unassociated or ambiguous dimensioned parts remain visible as standalone volumes.
    for part in parts:
        result = assignment[id(part)]
        if result["parent"] is not None or not result["valid"]:
            continue
        bounds = result["bounds"]
        volumes.append(_make_volume(part, part["geometry"], bounds, bounds,
                                     part["geometry"], "part", None,
                                     result["heightBasis"] + "; unresolved parent retained independently"))
        consumed.add(id(part))

    parents_with_parts = {}
    for part in parts:
        result = assignment[id(part)]
        if result["parent"] is not None:
            parents_with_parts.setdefault(id(result["parent"]), []).append(result)

    for parent in outlines:
        group_parts = parents_with_parts.get(id(parent), [])
        if not group_parts:
            continue
        valid_parts = [item for item in group_parts if item["valid"]]
        complete_coverage, coverage_ratio = _covered(parent["geometry"], [item["instance"]["geometry"] for item in valid_parts])
        all_measured = bool(group_parts) and len(valid_parts) == len(group_parts)
        omit_outline = all_measured and complete_coverage

        parent_top, parent_height_basis = _height(parent["row"])
        # Parent development fallback is intentionally available even when its source
        # height is a declared default estimate; parts never inherit this value.
        if parent_top is None:
            raw_parent_top = _number(parent["row"].get("height"))
            if raw_parent_top is not None and str(parent["row"].get("heightSource", "")) == "default-estimate":
                parent_top, parent_height_basis = raw_parent_top, "explicit-development-fallback"
        if parent_top is None:
            parent_top, parent_height_basis = 6.0, "authored-6m-development-fallback"
        parent_bounds_result = _vertical_bounds(parent["row"], parent_top)
        if len(parent_bounds_result) == 2:
            parent_facade_bounds, parent_bound_reason = parent_bounds_result
            parent_bound_basis = "ground"
        else:
            parent_facade_bounds, parent_bound_basis, _ = parent_bounds_result
            parent_bound_reason = None
        if parent_facade_bounds is None:
            parent_facade_bounds = {"minHeight": 0.0, "maxHeight": parent_top}
            parent_bound_basis = "invalid-source-gap-ignored"

        points = set()
        for item in valid_parts:
            points.update((item["bounds"]["minHeight"], item["bounds"]["maxHeight"]))
        if not omit_outline:
            points.update((parent_facade_bounds["minHeight"], parent_facade_bounds["maxHeight"]))
        points = sorted(points)
        band_records = []
        source_conflicts = set()

        for low, high in zip(points, points[1:]):
            if high <= low + _EPSILON:
                continue
            active = [item for item in valid_parts
                      if item["bounds"]["minHeight"] <= low + _EPSILON and item["bounds"]["maxHeight"] >= high - _EPSILON]
            active.sort(key=lambda item: (-item["bounds"]["maxHeight"], item["instance"]["key"], item["instance"]["geometryHash"]))
            claimed = None
            band_geometries = []
            for part_index, item in enumerate(active):
                geometry = item["instance"]["geometry"]
                if claimed is not None:
                    overlap = claimed.intersection(geometry)
                    if overlap.area > _EPSILON:
                        source_conflicts.add(item["instance"]["key"])
                        source_conflicts.update(earlier["instance"]["key"] for earlier in active[:part_index]
                                                if earlier["instance"]["geometry"].intersection(geometry).area > _EPSILON)
                        item["conflicts"].append("overlapping-source-volumes-same-band")
                    geometry = geometry.difference(claimed)
                if geometry.area > _EPSILON:
                    for polygon in _polygons(geometry):
                        band_geometries.append((item["instance"], polygon, "part", item["heightBasis"]))
                claimed = geometry if claimed is None else unary_union([claimed, geometry])

            parent_active = (not omit_outline and parent_facade_bounds["minHeight"] <= low + _EPSILON
                             and parent_facade_bounds["maxHeight"] >= high - _EPSILON)
            if parent_active:
                fallback = parent["geometry"]
                if claimed is not None:
                    fallback = fallback.difference(claimed)
                for polygon in _polygons(fallback):
                    if polygon.area > _EPSILON:
                        band_geometries.append((parent, polygon, "outline-fallback",
                                                "unmodeled-area; " + parent_height_basis + "; authored development fallback"))
            for instance, polygon, role, piece_basis in band_geometries:
                band_records.append({"instance": instance, "geometry": polygon, "role": role,
                                     "low": low, "high": high, "basis": piece_basis})

        # Adjacent bands with the same source and exact normalized contour form one
        # solid prism, preventing internal coincident faces.
        merged = {}
        for record in band_records:
            signature = (record["role"], record["instance"]["key"], _geom_hash(record["geometry"]), record["basis"])
            bucket = merged.setdefault(signature, [])
            matching = next((entry for entry in bucket if abs(entry["high"] - record["low"]) <= _EPSILON), None)
            if matching:
                matching["high"] = record["high"]
            else:
                bucket.append(dict(record))
        for entries in merged.values():
            for entry in entries:
                low, high = entry["low"], entry["high"]
                instance = entry["instance"]
                if entry["role"] == "part":
                    facade = assignment[id(instance)]["bounds"]
                    parent_key = parent["key"]
                else:
                    facade = parent_facade_bounds
                    parent_key = None
                volumes.append(_make_volume(instance, entry["geometry"], {"minHeight": low, "maxHeight": high},
                                            facade, parent["geometry"], entry["role"], parent_key, entry["basis"]))
                if entry["role"] == "part":
                    consumed.add(id(instance))

        conflicts = sorted(source_conflicts)
        for item in group_parts:
            if item["conflicts"]:
                item["conflicts"] = sorted(set(item["conflicts"]))
        group_audit.append({
            "parentKey": parent["key"], "parentGeometry": parent["geometry"],
            "partKeys": sorted(item["instance"]["key"] for item in group_parts),
            "resolvedDimensionPartCount": len(valid_parts), "unresolvedDimensionPartCount": len(group_parts) - len(valid_parts),
            "allPartsDimensioned": all_measured, "coverageRatio": coverage_ratio,
            "completeCoverage": complete_coverage, "outlineOmitted": omit_outline,
            "fallbackStatus": "none" if omit_outline else "unmodeled-regions-retained-as-development-fallback",
            "parentHeightBasis": parent_height_basis, "parentBoundsReason": parent_bound_reason,
            "sourceVolumeConflicts": conflicts,
        })

    # Preserve all ordinary source buildings and any unusual part rows whose geometry
    # cannot be represented; such rows remain visible in audit rather than disappearing.
    for item in instances:
        if id(item) in part_ids:
            continue
        if id(item) in outline_instances and id(item) in parents_with_parts:
            continue
        if id(item) not in outline_instances:
            continue
        volumes.append(item["row"])

    part_audit_by_identity = {id(item["instance"]): item for item in assignment.values()}
    for audit_row, part in zip(part_audit, parts):
        internal = part_audit_by_identity[id(part)]
        audit_row["conflicts"] = sorted(set(internal["conflicts"]))
    volumes.sort(key=lambda row: ((row.get("structure") or {}).get("sourceKey", _source_key(row)),
                                  (row.get("structure") or {}).get("id", "ordinary")))
    audit = {
        "schemaVersion": 1,
        "inputBuildingCount": len(original_rows),
        "inputValidGeometryCount": len(instances),
        "rejectedSourceComponents": rejected,
        "partCount": len(parts),
        "resolvedDimensionPartCount": sum(item["valid"] for item in assignment.values()),
        "unresolvedDimensionPartCount": sum(not item["valid"] for item in assignment.values()),
        "volumeCount": len(volumes),
        "parts": part_audit,
        "groups": sorted(group_audit, key=lambda row: row["parentKey"]),
    }
    return volumes, audit
