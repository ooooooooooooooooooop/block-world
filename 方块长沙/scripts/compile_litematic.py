"""Offline solid-voxel asset conversion; output units are world metres.

NBT: vendored MIT nbtlib 2.0.4. Packed storage follows Litematica's tight
long array and x-fast, then z, then y indexing. Region positions are retained.
Surface extraction uses the cross-section/greedy-rectangle method described
by Mikola Lysenko: https://0fps.net/2012/06/30/meshing-in-a-minecraft-game/
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import struct
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).parent / 'vendor/nbtlib-2.0.4-py3-none-any.whl'))
import nbtlib


def unpack_states(packed, palette_size, count):
    if palette_size < 1 or count < 1:
        raise ValueError('Empty palette or region')
    bits = max(2, (palette_size - 1).bit_length())
    words = np.asarray(packed, dtype=np.int64).astype(np.uint64)
    if len(words) != (count * bits + 63) // 64:
        raise ValueError('Packed state length does not match the region')
    offsets = np.arange(count, dtype=np.uint64) * np.uint64(bits)
    word, shift = offsets // np.uint64(64), offsets % np.uint64(64)
    values = words[word] >> shift
    crossing = shift + np.uint64(bits) > np.uint64(64)
    values[crossing] |= words[word[crossing] + np.uint64(1)] << (np.uint64(64) - shift[crossing])
    values &= np.uint64((1 << bits) - 1)
    if np.any(values >= palette_size):
        raise ValueError('Packed state references a missing palette entry')
    return values.astype(np.uint32)


def read_litematic(filename, include_blocks):
    document = nbtlib.load(filename)
    if int(document['Version']) not in (5, 6, 7):
        raise ValueError('Unsupported Litematic version')
    regions, total_non_air = [], 0
    for name, region in document['Regions'].items():
        signed = np.array([int(region['Size'][k]) for k in 'xyz'], dtype=np.int64)
        size = np.abs(signed)
        if np.any(size == 0) or int(np.prod(size)) > 64_000_000:
            raise ValueError('Invalid or oversized region')
        position = np.array([int(region['Position'][k]) for k in 'xyz'], dtype=np.int64)
        minimum = position + np.minimum(signed + 1, 0)
        palette = [str(item['Name']) for item in region['BlockStatePalette']]
        states = unpack_states(region['BlockStates'], len(palette), int(np.prod(size)))
        air = [i for i, value in enumerate(palette) if value in ('minecraft:air', 'minecraft:cave_air', 'minecraft:void_air')]
        non_air = int(np.count_nonzero(~np.isin(states, air)))
        total_non_air += non_air
        chosen = [i for i, value in enumerate(palette) if value in include_blocks]
        mask = np.isin(states, chosen).reshape((size[1], size[2], size[0])).transpose(2, 0, 1)
        regions.append((minimum, size, mask, {'name': str(name), 'signedSizeXYZ': signed.tolist(),
            'minimumXYZ': minimum.tolist(), 'palette': palette, 'nonAir': non_air,
            'includedBlocks': int(mask.sum()), 'entitiesIgnored': len(region.get('Entities', [])),
            'tileEntitiesIgnored': len(region.get('TileEntities', []))}))
    if not regions or total_non_air != int(document['Metadata']['TotalBlocks']):
        raise ValueError('Source non-air count differs from its metadata')
    lower = np.min([item[0] for item in regions], axis=0)
    upper = np.max([item[0] + item[1] for item in regions], axis=0)
    if int(np.prod(upper - lower)) > 64_000_000:
        raise ValueError('Combined regions exceed the bounded asset volume')
    solid = np.zeros(tuple(upper - lower), dtype=bool)
    for minimum, size, mask, _ in regions:
        start = minimum - lower
        slices = tuple(slice(int(a), int(a + n)) for a, n in zip(start, size))
        solid[slices] |= mask  # Named solid regions form a union; air is not a cutter.
    points = np.array(np.nonzero(solid))
    if not points.shape[1]:
        raise ValueError('No blocks match the explicit solid selection')
    first, last = points.min(axis=1), points.max(axis=1) + 1
    solid = solid[tuple(slice(int(a), int(b)) for a, b in zip(first, last))]
    metadata = {'name': str(document['Metadata'].get('Name', '')), 'declaredAuthor': str(document['Metadata'].get('Author', '')),
        'version': int(document['Version']), 'dataVersion': int(document['MinecraftDataVersion']),
        'sourceOriginXYZ': (lower + first).tolist(), 'sourceSizeXYZ': list(solid.shape),
        'includedBlocks': int(solid.sum()), 'allNonAirBlocks': total_non_air,
        'includeBlocks': sorted(include_blocks), 'regions': [item[3] for item in regions]}
    return solid, metadata


def calibrate_solid(solid, metres, voxel):
    if not math.isfinite(voxel) or voxel <= 0 or any(not math.isfinite(n) or n <= 0 for n in metres):
        raise ValueError('Invalid metric calibration')
    shape = np.rint(np.array(metres) / voxel).astype(np.int64)
    if np.any(shape < 1) or int(np.prod(shape)) > 64_000_000:
        raise ValueError('Invalid calibrated volume')
    source = np.array(np.nonzero(solid)).T
    old = np.array(solid.shape, dtype=np.int64)
    first, last = source * shape // old, ((source + 1) * shape - 1) // old
    target = np.zeros(tuple(shape), dtype=bool)
    # Coverage resampling keeps thin source features instead of dropping them
    # between target cell centres. Each source cell touches at most 8 cells.
    if np.any(shape > old):
        raise ValueError('Calibration is bounded to downsampling; use a smaller source or larger voxel size')
    for x in (first[:, 0], last[:, 0]):
        for y in (first[:, 1], last[:, 1]):
            for z in (first[:, 2], last[:, 2]):
                target[x, y, z] = True
    return target, {'method': 'explicit metric box, conservative occupancy resampling',
        'sourceSizeXYZ': old.tolist(), 'requestedMetresXYZ': list(metres), 'voxelMetres': voxel,
        'gridSizeXYZ': shape.tolist(), 'actualMetresXYZ': (shape * voxel).tolist(),
        'sourceAxisMetresPerBlock': (np.array(metres) / old).tolist()}


def calibrate_height(solid, height, voxel):
    if not math.isfinite(height) or height <= 0:
        raise ValueError('Invalid reference height')
    scale = height / solid.shape[1]
    target, evidence = calibrate_solid(solid, np.array(solid.shape) * scale, voxel)
    evidence.update(method='height-derived uniform source scale, conservative occupancy resampling',
        referenceHeightMetres=height, uniformSourceMetresPerBlock=scale,
        quantizationErrorMetres=(np.array(evidence['actualMetresXYZ']) - np.array(evidence['requestedMetresXYZ'])).tolist())
    return target, evidence


def rectangles(mask):
    remaining = mask.copy()
    rows, columns = remaining.shape
    for row in range(rows):
        col = 0
        while col < columns:
            if not remaining[row, col]:
                col += 1
                continue
            width = 1
            while col + width < columns and remaining[row, col + width]:
                width += 1
            height = 1
            while row + height < rows and remaining[row + height, col:col + width].all():
                height += 1
            remaining[row:row + height, col:col + width] = False
            yield row, col, height, width
            col += width


def surface_mesh(solid, voxel):
    positions, normals, uvs, indices = [], [], [], []
    dimensions = np.array(solid.shape) * voxel
    pivot = np.array([dimensions[0] / 2, 0, dimensions[2] / 2])
    exposed = 0
    for axis in range(3):
        other = [a for a in range(3) if a != axis]
        empty = np.zeros(tuple(solid.shape[a] for a in other), dtype=bool)
        for plane in range(solid.shape[axis] + 1):
            before = np.take(solid, plane - 1, axis=axis) if plane else empty
            after = np.take(solid, plane, axis=axis) if plane < solid.shape[axis] else empty
            for sign, mask in ((1, before & ~after), (-1, after & ~before)):
                exposed += int(mask.sum())
                for row, col, height, width in rectangles(mask):
                    corners = []
                    for du, dv in ((0, 0), (height, 0), (height, width), (0, width)):
                        p = np.zeros(3); p[axis] = plane; p[other[0]] = row + du; p[other[1]] = col + dv
                        corners.append(p * voxel - pivot)
                    cross = np.cross(corners[1] - corners[0], corners[2] - corners[0])
                    if cross[axis] * sign < 0:
                        corners = [corners[i] for i in (0, 3, 2, 1)]
                    start = len(positions)
                    normal = [0, 0, 0]; normal[axis] = sign
                    for p in corners:
                        positions.append(p); normals.append(normal); uvs.append([p[other[0]], p[other[1]]])
                    indices.extend((start, start + 1, start + 2, start, start + 2, start + 3))
    return tuple(np.asarray(a, dtype=d) for a, d in ((positions, '<f4'), (normals, '<f4'), (uvs, '<f4'), (indices, '<u4'))), exposed


def collision_boxes(solid, voxel):
    active, completed = {}, []
    for y in range(solid.shape[1]):
        layer = {}
        for x, z, width, depth in rectangles(solid[:, y, :]):
            key = (x, z, width, depth)
            layer[key] = [active[key][0], y + 1] if key in active else [y, y + 1]
        for key, interval in active.items():
            if key not in layer:
                completed.append((key, interval))
        active = layer
    completed.extend(active.items())
    cx, cz = solid.shape[0] / 2, solid.shape[2] / 2
    return [[(x - cx) * voxel, lo * voxel, (z - cz) * voxel,
        (x + width - cx) * voxel, hi * voxel, (z + depth - cz) * voxel]
        for (x, z, width, depth), (lo, hi) in completed]


def write_glb(filename, mesh, extras):
    position, normal, uv, index = mesh
    arrays = [position, normal, uv, index]
    binary, views = bytearray(), []
    for item in arrays:
        views.append({'buffer': 0, 'byteOffset': len(binary), 'byteLength': item.nbytes})
        binary.extend(item.tobytes())
    accessors = [{'bufferView': i, 'componentType': 5125 if i == 3 else 5126,
        'count': len(item), 'type': 'SCALAR' if i == 3 else 'VEC2' if i == 2 else 'VEC3'}
        for i, item in enumerate(arrays)]
    accessors[0].update(min=position.min(axis=0).tolist(), max=position.max(axis=0).tolist())
    document = {'asset': {'version': '2.0', 'generator': 'Changsha offline voxel compiler', 'extras': extras},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0}],
        'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1, 'TEXCOORD_0': 2}, 'indices': 3, 'material': 0}]}],
        'materials': [{'name': 'warm-granite', 'pbrMetallicRoughness': {'baseColorFactor': [.44, .40, .34, 1], 'metallicFactor': 0, 'roughnessFactor': .94}}],
        'buffers': [{'byteLength': len(binary)}], 'bufferViews': views, 'accessors': accessors}
    text = json.dumps(document, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    text += b' ' * (-len(text) % 4); binary += b'\0' * (-len(binary) % 4)
    filename.write_bytes(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(binary))
        + struct.pack('<II', len(text), 0x4E4F534A) + text + struct.pack('<II', len(binary), 0x004E4942) + binary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path); parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--blocks', nargs='+', required=True)
    calibration = parser.add_mutually_exclusive_group(required=True)
    calibration.add_argument('--size', type=float, nargs=3, metavar=('X', 'Y', 'Z'))
    calibration.add_argument('--height', type=float, help='Retain creator proportions using one documented height in metres')
    parser.add_argument('--voxel', type=float, default=.25)
    args = parser.parse_args()
    raw, source = read_litematic(args.input, set(args.blocks))
    solid, calibration = calibrate_height(raw, args.height, args.voxel) if args.height is not None else calibrate_solid(raw, args.size, args.voxel)
    mesh, exposed = surface_mesh(solid, args.voxel)
    boxes = collision_boxes(solid, args.voxel)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    provenance = {'sourceSha256': hashlib.sha256(args.input.read_bytes()).hexdigest(), 'sourceFilename': args.input.name,
        'source': source, 'calibration': calibration, 'solidBlocks': int(solid.sum()), 'exposedUnitFaces': exposed,
        'quads': len(mesh[3]) // 6, 'triangles': len(mesh[3]) // 3, 'collisionBoxes': len(boxes)}
    write_glb(args.output, mesh, provenance)
    args.output.with_suffix('.collision.json').write_text(json.dumps({'schemaVersion': 1, 'units': 'metres', 'boxes': boxes}, separators=(',', ':')), encoding='utf-8')
    args.output.with_suffix('.provenance.json').write_text(json.dumps(provenance, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(provenance, ensure_ascii=False))


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
