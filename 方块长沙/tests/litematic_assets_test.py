import importlib.util
from pathlib import Path
import unittest
import tempfile
import numpy as np

spec = importlib.util.spec_from_file_location('litematic_assets', Path(__file__).parents[1] / 'scripts/compile_litematic.py')
assets = importlib.util.module_from_spec(spec)
spec.loader.exec_module(assets)


class LitematicAssetsTests(unittest.TestCase):
    def test_height_calibration_preserves_creator_aspect_and_records_grid_rounding(self):
        solid = np.ones((35, 15, 18), dtype=bool)
        target, evidence = assets.calibrate_height(solid, 3, .25)
        self.assertEqual(target.shape, (28, 12, 14))
        self.assertEqual(evidence['uniformSourceMetresPerBlock'], .2)
        self.assertEqual(evidence['actualMetresXYZ'], [7, 3, 3.5])
        self.assertTrue(np.allclose(evidence['sourceAxisMetresPerBlock'], [.2, .2, .2]))
        self.assertAlmostEqual(evidence['quantizationErrorMetres'][2], -.1)

    def test_signed_region_origin_and_separated_regions_keep_source_coordinates(self):
        n = assets.nbtlib
        def region(x, width):
            return n.Compound({'Position': n.Compound({'x': n.Int(x), 'y': n.Int(0), 'z': n.Int(0)}),
                'Size': n.Compound({'x': n.Int(width), 'y': n.Int(1), 'z': n.Int(1)}),
                'BlockStatePalette': n.List[n.Compound]([n.Compound({'Name': n.String('minecraft:air')}), n.Compound({'Name': n.String('minecraft:stone')})]),
                'BlockStates': n.LongArray([1])})
        document = n.File({'Version': n.Int(7), 'MinecraftDataVersion': n.Int(3953),
            'Metadata': n.Compound({'TotalBlocks': n.Int(2)}),
            'Regions': n.Compound({'negative': region(10, -2), 'separate': region(12, 1)})}, gzipped=True)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'source.litematic'; document.save(path)
            solid, source = assets.read_litematic(path, {'minecraft:stone'})
        self.assertEqual(source['sourceOriginXYZ'], [9, 0, 0])
        self.assertEqual(solid[:, 0, 0].tolist(), [True, False, False, True])

    def test_external_bit_layout_crosses_signed_long_boundaries(self):
        values = [i % 5 for i in range(85)]
        words = [0] * ((len(values) * 3 + 63) // 64)
        for i, value in enumerate(values):
            for bit in range(3):
                if value & (1 << bit):
                    address = i * 3 + bit
                    words[address // 64] |= 1 << (address % 64)
        signed = [word if word < 1 << 63 else word - (1 << 64) for word in words]
        self.assertEqual(assets.unpack_states(signed, 5, len(values)).tolist(), values)
        with self.assertRaisesRegex(ValueError, 'length'):
            assets.unpack_states(signed[:-1], 5, len(values))

    def test_greedy_surfaces_have_outward_winding_and_no_internal_cube_faces(self):
        solid = np.ones((4, 3, 2), dtype=bool)
        (positions, normals, uv, indices), faces = assets.surface_mesh(solid, .25)
        self.assertEqual(len(indices), 36)
        self.assertEqual(faces, 2 * (4 * 3 + 4 * 2 + 3 * 2))
        for a, b, c in indices.reshape((-1, 3)):
            normal = np.cross(positions[b] - positions[a], positions[c] - positions[a])
            self.assertGreater(float(np.dot(normal, normals[a])), 0)
        self.assertTrue(np.allclose(positions.min(axis=0), [-.5, 0, -.25]))

    def test_collision_boxes_preserve_holes_and_exact_occupied_volume(self):
        solid = np.ones((5, 4, 3), dtype=bool)
        solid[1:4, 1:3, :] = False
        boxes = assets.collision_boxes(solid, .5)
        volume = sum((b[3] - b[0]) * (b[4] - b[1]) * (b[5] - b[2]) for b in boxes)
        self.assertAlmostEqual(volume, solid.sum() * .5 ** 3)
        self.assertFalse(any(b[0] < 0 < b[3] and b[1] < 1 < b[4] and b[2] < 0 < b[5] for b in boxes))
        self.assertEqual(len(assets.collision_boxes(np.ones((5, 4, 3), dtype=bool), .5)), 1)

    def test_calibration_retains_thin_features_on_a_common_cubic_grid(self):
        solid = np.zeros((8, 8, 8), dtype=bool)
        solid[1, 1:7, 6] = True
        result, evidence = assets.calibrate_solid(solid, [1, 1, 1], .25)
        self.assertEqual(result.shape, (4, 4, 4))
        self.assertEqual(int(result.sum()), 4)
        self.assertEqual(evidence['actualMetresXYZ'], [1, 1, 1])


if __name__ == '__main__':
    unittest.main()
