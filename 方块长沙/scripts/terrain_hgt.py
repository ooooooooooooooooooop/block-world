"""Read original Skadi/SRTMGL1 scalar tiles; avoid rendered tile overview artifacts."""
from array import array
from concurrent.futures import ThreadPoolExecutor, as_completed
from functools import lru_cache
import gzip
import hashlib
import io
import math
from pathlib import Path
import sys
import time
import requests

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / 'data/raw/terrain-hgt'
PROVIDER = 'AWS Terrain Tiles / Mapzen Skadi raw HGT'
DOCUMENTATION = 'https://github.com/tilezen/joerd/blob/master/docs/formats.md#skadi'


def tile_name(lon, lat):
    x, y = math.floor(lon), math.floor(lat)
    return f'{"N" if y >= 0 else "S"}{abs(y):02d}{"E" if x >= 0 else "W"}{abs(x):03d}'


def decode_hgt(payload):
    values = array('h')
    values.frombytes(payload)
    if sys.byteorder == 'little':
        values.byteswap()
    size = math.isqrt(len(values))
    if size not in {1201, 3601} or size * size != len(values):
        raise ValueError('HGT must be a complete 1201 or 3601 square of signed big-endian elevations')
    return values, size


def sample_hgt(values, size, x, y):
    ix, iy = min(size - 2, max(0, math.floor(x))), min(size - 2, max(0, math.floor(y)))
    fx, fy = x - ix, y - iy
    a, b, c, d = (values[j * size + i] for i, j in [(ix, iy), (ix + 1, iy), (ix, iy + 1), (ix + 1, iy + 1)])
    if -32768 in {a, b, c, d}:
        raise ValueError('HGT source void encountered; refusing to invent ground elevation')
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def make_hgt_sampler(folder=FOLDER):
    @lru_cache(maxsize=8)
    def load(name):
        with gzip.open(folder / f'{name}.hgt.gz', 'rb') as stream:
            return decode_hgt(stream.read())
    def elevation(lon, lat):
        values, size = load(tile_name(lon, lat))
        return sample_hgt(values, size, (lon - math.floor(lon)) * (size - 1), (math.floor(lat) + 1 - lat) * (size - 1))
    return elevation


def fetch_hgt_tiles(bounds):
    min_lon, min_lat, max_lon, max_lat = bounds
    names = sorted({tile_name(x, y) for x in range(math.floor(min_lon), math.floor(max_lon) + 1)
                    for y in range(math.floor(min_lat), math.floor(max_lat) + 1)})
    FOLDER.mkdir(parents=True, exist_ok=True)
    def fetch(name):
        path = FOLDER / f'{name}.hgt.gz'
        url = f'https://s3.amazonaws.com/elevation-tiles-prod/skadi/{name[:3]}/{name}.hgt.gz'
        if not path.exists():
            response = requests.get(url, timeout=60, headers={'User-Agent': 'BlockChangsha/0.1 local-city-research'})
            response.raise_for_status()
            with gzip.GzipFile(fileobj=io.BytesIO(response.content)) as stream:
                _, size = decode_hgt(stream.read())
            path.write_bytes(response.content)
        else:
            with gzip.open(path, 'rb') as stream:
                _, size = decode_hgt(stream.read())
        return {'tile': name, 'url': url, 'bytes': path.stat().st_size,
                'sha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'samplesPerSide': size}
    receipts, failures = [], []
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = {pool.submit(fetch, name): name for name in names}
        for future in as_completed(jobs):
            try:
                receipts.append(future.result())
                print(f'HGT {jobs[future]} ready', flush=True)
            except Exception as error:
                failures.append({'tile': jobs[future], 'error': str(error)})
    return {'provider': PROVIDER, 'format': 'skadi-hgt', 'zoom': None, 'tiles': names,
            'tileEvidence': sorted(receipts, key=lambda item: item['tile']), 'failures': failures,
            'retrievedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
            'encoding': 'SRTMGL1 signed int16 big-endian, north-to-south rows, 1 degree tiles, -32768 void',
            'units': 'metres', 'verticalDatum': 'WGS84/EGM96 geoid', 'documentation': DOCUMENTATION}
