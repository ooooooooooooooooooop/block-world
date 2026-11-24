import copy
import unittest

from shapely.geometry import Polygon

from scripts.building_volumes import compose_building_volumes


def polygon(x0, z0, x1, z1, holes=()):
    return Polygon([(x0, z0), (x1, z0), (x1, z1), (x0, z1)], holes)


def building(source_id, geometry, tags, height, height_source, *, source_type="way"):
    return {
        "id": str(source_id), "name": f"building-{source_id}", "height": height,
        "heightSource": height_source,
        "heightProvenance": {"sourceId": str(source_id), "sourceType": source_type,
                             "method": height_source, "adoptedHeightMeters": height,
                             "independentMeasurement": False},
        "assetSource": {"key": f"{source_type}/{source_id}", "tags": dict(tags)},
        "geometry": geometry,
    }


class BuildingVolumesPipelineTests(unittest.TestCase):
    def test_tower_pair_and_podium_keep_source_heights_and_share_datum(self):
        outline = building(1, polygon(0, 0, 20, 10), {"building": "yes", "height": "12"}, 12, "height-tag")
        podium = building(2, polygon(0, 0, 20, 10), {"building:part": "yes", "height": "3"}, 3, "height-tag")
        west = building(3, polygon(1, 1, 8, 9), {"building:part": "yes", "height": "30"}, 30, "height-tag")
        east = building(4, polygon(12, 1, 19, 9), {"building:part": "yes", "height": "27"}, 27, "height-tag")
        volumes, audit = compose_building_volumes([outline, podium, west, east])
        self.assertEqual(audit["groups"][0]["fallbackStatus"], "none")
        self.assertTrue(all(v["datumGeometry"].equals(outline["geometry"]) for v in volumes))
        tops = {v["id"]: v["volumeBounds"]["maxHeight"] for v in volumes}
        self.assertEqual(tops["2"], 3)
        self.assertEqual(tops["3"], 30)
        self.assertEqual(tops["4"], 27)
        self.assertTrue(all(v["facadeBounds"]["maxHeight"] == v["height"] for v in volumes))

    def test_complete_raised_parts_remove_podium_below_and_preserve_void(self):
        outline = building(10, polygon(0, 0, 10, 10, [[(4, 4), (6, 4), (6, 6), (4, 6)]]),
                           {"building": "yes", "height": "9"}, 9, "height-tag")
        raised = building(11, polygon(0, 0, 10, 10, [[(4, 4), (6, 4), (6, 6), (4, 6)]]),
                          {"building:part": "yes", "height": "9", "min_height": "3"}, 9, "height-tag")
        volumes, audit = compose_building_volumes([outline, raised])
        self.assertTrue(audit["groups"][0]["outlineOmitted"])
        self.assertEqual(len(volumes), 1)
        self.assertEqual(volumes[0]["volumeBounds"], {"minHeight": 3.0, "maxHeight": 9.0})
        self.assertEqual(len(volumes[0]["geometry"].interiors), 1)
        self.assertEqual(volumes[0]["geometry"].area, 96)

    def test_unknown_part_does_not_inherit_parent_height_and_fallback_covers_remainder(self):
        outline = building(20, polygon(0, 0, 10, 10), {"building": "yes"}, 6, "default-estimate")
        unknown = building(21, polygon(0, 0, 5, 10), {"building:part": "yes"}, 23, "default-estimate")
        volumes, audit = compose_building_volumes([outline, unknown])
        self.assertEqual(audit["resolvedDimensionPartCount"], 0)
        self.assertEqual(audit["unresolvedDimensionPartCount"], 1)
        self.assertEqual(len(volumes), 1)
        self.assertEqual(volumes[0]["structure"]["role"], "outline-fallback")
        self.assertEqual(volumes[0]["geometry"].area, 100)
        self.assertEqual(volumes[0]["structure"]["basis"].find("development fallback") >= 0, True)

    def test_ambiguous_containment_keeps_valid_part_independent_and_audited(self):
        left = building(30, polygon(0, 0, 10, 10), {"building": "yes", "height": "8"}, 8, "height-tag")
        right = building(31, polygon(0, 0, 12, 10), {"building": "yes", "height": "9"}, 9, "height-tag")
        part = building(32, polygon(2, 2, 4, 4), {"building:part": "yes", "height": "20"}, 20, "height-tag")
        volumes, audit = compose_building_volumes([right, part, left])
        part_volume = next(v for v in volumes if v["id"] == "32")
        self.assertIsNone(part_volume["structure"]["parentKey"])
        self.assertEqual(audit["parts"][0]["basis"], "containment-ambiguous")
        self.assertEqual(len(audit["parts"][0]["candidates"]), 2)

    def test_explicit_out_of_bounds_relation_wins_but_records_conflict(self):
        outline = building(40, polygon(0, 0, 5, 5), {"building": "yes", "height": "10"}, 10, "height-tag")
        part = building(41, polygon(8, 8, 9, 9), {"building:part": "yes", "height": "20"}, 20, "height-tag")
        relation = {"id": 99, "tags": {"type": "building"}, "members": [
            {"type": "w", "ref": 40, "role": "outline"}, {"type": "w", "ref": 41, "role": "part"}]}
        volumes, audit = compose_building_volumes([outline, part], [relation])
        part_volume = next(v for v in volumes if v["id"] == "41")
        self.assertEqual(part_volume["structure"]["parentKey"], "way/40")
        self.assertIn("explicit-part-outside-outline", audit["parts"][0]["reasons"])
        self.assertEqual(audit["groups"][0]["fallbackStatus"], "unmodeled-regions-retained-as-development-fallback")

    def test_nested_overlap_arbitrates_by_height_and_leaves_nonoverlapping_bands(self):
        outline = building(50, polygon(0, 0, 10, 10), {"building": "yes", "height": "20"}, 20, "height-tag")
        short = building(51, polygon(0, 0, 7, 10), {"building:part": "yes", "height": "10"}, 10, "height-tag")
        tall = building(52, polygon(3, 0, 10, 10), {"building:part": "yes", "height": "20"}, 20, "height-tag")
        volumes, audit = compose_building_volumes([outline, short, tall])
        group = audit["groups"][0]
        self.assertTrue(group["sourceVolumeConflicts"])
        # Below 10m the taller source wins the 4x10 overlap. The tall prism is
        # correctly merged across 0-20m, so measure the cross-section at 5m.
        low = [v for v in volumes if v["volumeBounds"]["minHeight"] <= 5 < v["volumeBounds"]["maxHeight"]]
        self.assertEqual(sum(v["geometry"].area for v in low), 100)
        short_piece = next(v for v in low if v["id"] == "51")
        tall_piece = next(v for v in low if v["id"] == "52")
        self.assertEqual(short_piece["geometry"].area, 30)
        self.assertEqual(tall_piece["geometry"].area, 70)
        self.assertLessEqual(short_piece["geometry"].intersection(tall_piece["geometry"]).area, 1e-7)

    def test_unmeasured_and_conflicting_level_parts_are_never_fabricated(self):
        outline = building(60, polygon(0, 0, 10, 10), {"building": "yes", "height": "15"}, 15, "height-tag")
        unknown = building(61, polygon(0, 0, 4, 10), {"building:part": "yes"}, 6, "default-estimate")
        conflict = building(62, polygon(6, 0, 10, 10),
                            {"building:part": "yes", "building:levels": "3", "building:min_level": "3"},
                            6, "levels-estimate")
        volumes, audit = compose_building_volumes([outline, unknown, conflict])
        self.assertEqual(audit["resolvedDimensionPartCount"], 0)
        reasons = [reason for item in audit["parts"] for reason in item["reasons"]]
        self.assertIn("no-valid-nondefault-height", reasons)
        self.assertIn("min-level-not-below-level-count", reasons)
        self.assertTrue(all(v["structure"]["role"] == "outline-fallback" for v in volumes))

    def test_same_source_normalized_feet_height_precedes_levels_estimate(self):
        part = building(63, polygon(0, 0, 4, 4),
                        {"building:part": "yes", "height": "20 ft", "building:levels": "2"},
                        6.096, "height-tag")
        part["heightProvenance"]["normalizedHeightMeters"] = 6.096
        volumes, audit = compose_building_volumes([part])
        self.assertEqual(len(volumes), 1)
        self.assertEqual(volumes[0]["volumeBounds"]["maxHeight"], 6.096)
        self.assertEqual(audit["parts"][0]["heightBasis"], "existing-nondefault-height")
        self.assertEqual(part["assetSource"]["tags"]["height"], "20 ft")

    def test_min_height_feet_is_converted_and_invalid_units_are_audited(self):
        valid = building(64, polygon(0, 0, 4, 4),
                         {"building:part": "yes", "height": "12 m", "min_height": "3 ft"},
                         12, "height-tag")
        invalid = building(65, polygon(6, 0, 10, 4),
                           {"building:part": "yes", "height": "12 m", "min_height": "three feet"},
                           12, "height-tag")
        volumes, audit = compose_building_volumes([valid, invalid])
        valid_volume = next(v for v in volumes if v["id"] == "64")
        self.assertAlmostEqual(valid_volume["volumeBounds"]["minHeight"], 0.9144)
        invalid_audit = next(row for row in audit["parts"] if row["key"] == "way/65")
        self.assertIn("invalid-min-height-unit-or-value", invalid_audit["reasons"])
        self.assertIsNone(invalid_audit["volumeBounds"])

    def test_stable_under_input_order_and_does_not_mutate_source_fields(self):
        outline = building(70, polygon(0, 0, 10, 10), {"building": "yes", "height": "12"}, 12, "height-tag")
        left = building(71, polygon(0, 0, 5, 10), {"building:part": "yes", "height": "8"}, 8, "height-tag")
        original = copy.deepcopy({k: v for k, v in outline.items() if k != "geometry"})
        first, _ = compose_building_volumes([outline, left])
        second, _ = compose_building_volumes([left, outline])
        ids = lambda rows: [row["structure"]["id"] for row in rows if "structure" in row]
        self.assertEqual(ids(first), ids(second))
        self.assertEqual({k: v for k, v in outline.items() if k != "geometry"}, original)
        self.assertTrue(all(v["datumGeometry"].equals(outline["geometry"]) for v in first if "structure" in v))

    def test_only_valid_building_relation_roles_resolve(self):
        outline = building(80, polygon(0, 0, 10, 10), {"building": "yes", "height": "10"}, 10, "height-tag")
        part = building(81, polygon(1, 1, 3, 3), {"building:part": "yes", "height": "7"}, 7, "height-tag")
        bad = {"id": 100, "tags": {"type": "multipolygon"}, "members": [
            {"type": "w", "ref": 80, "role": "outline"}, {"type": "w", "ref": 81, "role": "part"}]}
        _, audit = compose_building_volumes([outline, part], [bad])
        self.assertEqual(audit["parts"][0]["basis"], "unique-exact-containment")


if __name__ == "__main__":
    unittest.main()
