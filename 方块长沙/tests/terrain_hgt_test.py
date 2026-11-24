from array import array
import sys
import unittest
from scripts.terrain_hgt import tile_name, decode_hgt, sample_hgt


class HgtSourceTests(unittest.TestCase):
    def test_source_naming_and_signed_degree_boundaries(self):
        self.assertEqual(tile_name(112.9, 28.2), 'N28E112')
        self.assertEqual(tile_name(113, 28), 'N28E113')
        self.assertEqual(tile_name(-.1, -.1), 'S01W001')

    def test_raw_signed_big_endian_decoding_including_negative_and_void(self):
        values = array('h', [17]) * (1201 * 1201)
        values[0], values[1], values[2] = 300, -20, -32768
        if sys.byteorder == 'little':
            values.byteswap()
        decoded, size = decode_hgt(values.tobytes())
        self.assertEqual(size, 1201)
        self.assertEqual(list(decoded[:3]), [300, -20, -32768])
        with self.assertRaises(ValueError):
            decode_hgt(b'\0\0' * 100)

    def test_scalar_interpolation_and_edge_samples_preserve_metres(self):
        data = array('h', [10, 30, 50, 70])
        self.assertEqual(sample_hgt(data, 2, .5, .5), 40)
        self.assertEqual(sample_hgt(data, 2, 1, 1), 70)
        data[3] = -32768
        with self.assertRaises(ValueError):
            sample_hgt(data, 2, .5, .5)


if __name__ == '__main__':
    unittest.main()
