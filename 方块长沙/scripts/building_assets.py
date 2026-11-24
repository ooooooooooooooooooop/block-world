"""Source contract shared by full map generation and existing-map migration."""
from __future__ import annotations

import math

ASSET_SCHEMA = 1
SOURCE_COORDINATE_DECIMALS = 2
ASSET_FIELDS = ('assetSource', 'sourceFootprint', 'baseDatum')
SOURCE_TAGS = frozenset({
    'building', 'building:part', 'building:levels', 'building:min_level',
    'height', 'min_height', 'roof:shape', 'roof:height', 'roof:levels',
    'roof:direction', 'roof:orientation', 'roof:material', 'roof:colour',
    'building:material', 'building:colour', 'amenity', 'shop', 'office',
    'historic', 'tourism', 'brand', 'layer',
})


def asset_source(tags, source_type, source_id):
    return {'schemaVersion': ASSET_SCHEMA, 'key': f'{source_type}/{source_id}',
            'tags': {key: tags[key] for key in sorted(SOURCE_TAGS) if key in tags},
            'independentMeasurement': False}


def footprint_payload(polygon):
    result = {'polygon': [[round(x, SOURCE_COORDINATE_DECIMALS), round(z, SOURCE_COORDINATE_DECIMALS)] for x, z in polygon.exterior.coords]}
    holes = [[[round(x, SOURCE_COORDINATE_DECIMALS), round(z, SOURCE_COORDINATE_DECIMALS)] for x, z in ring.coords] for ring in polygon.interiors]
    if holes:
        result['holes'] = holes
    return result


def is_cross_chunk_asset(payload, ix, iz, size=1024):
    """Count actual exported cuts, not floating-point equality of whole polygons."""
    source = payload.get('sourceFootprint')
    if not source:
        return False
    low_x, low_z = ix * size, iz * size
    return any(x < low_x - 1e-5 or x > low_x + size + 1e-5 or
               z < low_z - 1e-5 or z > low_z + size + 1e-5 for x, z in source['polygon'])


def shared_datum(polygon, sample_ground):
    lo_x, lo_z, hi_x, hi_z = polygon.bounds
    x, z = round((lo_x + hi_x) / 2, 2), round((lo_z + hi_z) / 2, 2)
    elevation = sample_ground(x, z)
    if elevation is None or not math.isfinite(elevation):
        raise ValueError(f'Building source footprint has no terrain datum at {x}, {z}')
    return {'x': x, 'z': z, 'elevation': round(elevation, 6),
            'basis': 'source-footprint-centre; shared triangulated terrain; not survey'}


def sample_grid_ground(x, z, size, resolution, height_at_grid):
    """Match the visible (a,c,b)/(b,c,d) triangles, including signed chunk indices."""
    ix, iz = math.floor(x / size), math.floor(z / size)
    resolution = resolution(ix, iz) if callable(resolution) else resolution
    if resolution is None:
        return None
    step = size / (resolution - 1)
    gx, gz = (x - ix * size) / step, (z - iz * size) / step
    return sample_grid_height(gx, gz, resolution, lambda a, b: height_at_grid(ix, iz, a, b))


def sample_grid_height(gx, gz, resolution, height_at_index):
    """Interpolate one chunk, including its far edge without needing a neighbour."""
    x0, z0 = min(resolution - 2, math.floor(gx)), min(resolution - 2, math.floor(gz))
    tx, tz = gx - x0, gz - z0
    hs = [height_at_index(a, b) for a, b in
          [(x0, z0), (x0 + 1, z0), (x0, z0 + 1), (x0 + 1, z0 + 1)]]
    if any(h is None or not math.isfinite(h) for h in hs):
        return None
    h00, h10, h01, h11 = hs
    return (h00 + (h10 - h00) * tx + (h01 - h00) * tz if tx + tz <= 1 else
            h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz))
