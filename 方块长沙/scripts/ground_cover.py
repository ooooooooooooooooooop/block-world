"""Shared ground cover from ESA WorldCover 2021 v200 (10 m), per 8 m chunk cell.

Remote-sensing land cover says what the ground physically is (built-up,
trees, cropland...), which OSM land use does not: land use is function.
Classes are a 2021 classification, not a survey of today's surface; explicit
OSM surface/cover claims are still drawn above this layer by the client.
"""
from __future__ import annotations

import base64
import hashlib
import math
import sys
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.python-deps'))
import numpy as np

TILE = ROOT / 'data/raw/worldcover/ESA_WorldCover_10m_2021_v200_N27E111_Map.tif'
TILE_SHA256 = 'd3880dbd10c409046e966f04664801b69b0de33a1366c65a6ccc5ef026a73bd5'
TILE_URL = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N27E111_Map.tif'
TILE_LON, TILE_LAT, TILE_DEG = 111.0, 30.0, 3.0
PIXEL_DEG = 1 / 12000
CELL = 8
SCHEMA = 1
# Game cover layers. Index order is the client texture-array order.
LAYERS = ['grass', 'tree', 'shrub', 'crop', 'built', 'bare', 'wet', 'wetland']
ESA_TO_LAYER = {10: 1, 20: 2, 30: 0, 40: 3, 50: 4, 60: 5, 70: 5, 80: 6, 90: 7, 95: 7, 100: 0}
TREE_SPACING = 12.0
TREE_LIMIT = 600
SOURCE = {'id': 'esa-worldcover-2021-v200', 'provider': 'ESA WorldCover consortium (VITO et al.)',
          'release': 'ESA WorldCover 10 m 2021 v200', 'url': TILE_URL,
          'documentation': 'https://esa-worldcover.org/en', 'license': 'CC-BY-4.0',
          'attribution': '© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium',
          'rawFile': 'data/raw/worldcover/' + TILE.name, 'sha256': TILE_SHA256,
          'limits': '2021 Sentinel-1/2 classification at 10 m; class confusion near small features; not a survey of current surfaces'}


@lru_cache(maxsize=1)
def _raster(window):
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None
    digest = hashlib.sha256(TILE.read_bytes()).hexdigest()
    if digest != TILE_SHA256:
        raise ValueError('WorldCover tile identity changed: ' + digest)
    lon0, lat0, lon1, lat1 = window
    c0, r0 = math.floor((lon0 - TILE_LON) / PIXEL_DEG), math.floor((TILE_LAT - lat1) / PIXEL_DEG)
    c1, r1 = math.ceil((lon1 - TILE_LON) / PIXEL_DEG), math.ceil((TILE_LAT - lat0) / PIXEL_DEG)
    if c0 < 0 or r0 < 0 or c1 > 36000 or r1 > 36000:
        raise ValueError('Production window extends outside the cached WorldCover tile')
    with Image.open(TILE) as tile:
        return np.array(tile.crop((c0, r0, c1, r1))), c0, r0


class GroundCover:
    """to_geo(x, z) -> (lon, lat) is the production world projection."""
    def __init__(self, to_geo, window):
        self.to_geo = to_geo
        self.raster, self.c0, self.r0 = _raster(tuple(round(v, 6) for v in window))
        self.lookup = np.zeros(256, np.uint8)
        for code, layer in ESA_TO_LAYER.items():
            self.lookup[code] = layer

    def sample(self, xs, zs):
        lon, lat = self.to_geo(xs, zs)
        cols = np.clip(np.floor((lon - TILE_LON) / PIXEL_DEG).astype(int) - self.c0, 0, self.raster.shape[1] - 1)
        rows = np.clip(np.floor((TILE_LAT - lat) / PIXEL_DEG).astype(int) - self.r0, 0, self.raster.shape[0] - 1)
        return self.lookup[self.raster[rows, cols]]

    def chunk(self, ix, iz, size):
        """Cell layers for one chunk, rows along +Z, and the run-length payload."""
        n = size // CELL
        centres = (np.arange(n) + .5) * CELL
        xs, zs = np.meshgrid(ix * size + centres, iz * size + centres)
        layers = self.sample(xs.ravel(), zs.ravel()).astype(np.uint8)
        counts = np.bincount(layers, minlength=len(LAYERS))
        return layers, {'schemaVersion': SCHEMA, 'cell': CELL, 'size': n, 'layers': LAYERS,
                        'runs': encode_runs(layers),
                        'shares': {name: round(int(c) / layers.size, 4) for name, c in zip(LAYERS, counts) if c}}


def encode_runs(layers):
    """(layer, length<=255) byte pairs, base64. Cover is spatially coherent."""
    out = bytearray()
    values = layers.tolist()
    i = 0
    while i < len(values):
        j = i
        while j < len(values) and values[j] == values[i] and j - i < 255:
            j += 1
        out += bytes((values[i], j - i))
        i = j
    return base64.b64encode(bytes(out)).decode('ascii')


def decode_runs(text, count):
    raw = base64.b64decode(text)
    layers = np.repeat(np.frombuffer(raw[0::2], np.uint8), np.frombuffer(raw[1::2], np.uint8))
    if layers.size != count:
        raise ValueError('Ground cover runs do not fill the chunk')
    return layers


def tree_points(layers, ix, iz, size, blocked=()):
    """Deterministic jittered trees on tree-class cells, clear of blocked geometry.

    blocked: shapely geometries (roads buffered to their render margin,
    buildings, water) in world metres. Returns flat [x, z, scale%, shade]
    with x/z in decimetres from the chunk origin.
    """
    from shapely import STRtree, points
    n = size // CELL
    step = TREE_SPACING
    grid = np.arange(step / 2, size, step)
    gx, gz = (v.ravel() for v in np.meshgrid(grid, grid))
    key = ((gx // step).astype(np.uint64) * np.uint64(7919) + (gz // step).astype(np.uint64) * np.uint64(104729)
           + np.uint64((ix * 15485863 + iz * 32452843) % 2**32))
    def rand(salt):
        h = (key + np.uint64(salt)) * np.uint64(2654435761)
        return ((h ^ (h >> np.uint64(15))) % np.uint64(100003)).astype(float) / 100003.0
    xs = np.round((gx + (rand(11) - .5) * step * .8) * 10) / 10.0
    zs = np.round((gz + (rand(23) - .5) * step * .8) * 10) / 10.0
    cells = np.clip((zs // CELL).astype(int), 0, n - 1) * n + np.clip((xs // CELL).astype(int), 0, n - 1)
    keep = layers[cells] == 1
    wx, wz = ix * size + xs, iz * size + zs
    if len(blocked) and keep.any():
        candidates = np.flatnonzero(keep)
        hits = STRtree(list(blocked)).query(points(np.c_[wx[candidates], wz[candidates]]), predicate='intersects')
        keep[candidates[np.unique(hits[0])]] = False
    picked = np.flatnonzero(keep)
    picked = np.sort(picked[np.argsort(rand(37)[picked], kind='stable')][:TREE_LIMIT])
    scale = np.round((.8 + rand(53)[picked] * .55) * 100).astype(int)
    shade = (rand(71)[picked] * 3).astype(int)
    flat = np.c_[np.round(xs[picked] * 10).astype(int), np.round(zs[picked] * 10).astype(int), scale, shade]
    return flat.ravel().tolist()
