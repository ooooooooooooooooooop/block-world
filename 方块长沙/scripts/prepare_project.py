"""Rebuild the historical POI source ledger, or stage/apply the current urban world."""
from pathlib import Path
import argparse
import datetime
import math
import os
import shutil
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from urban_scope import build_boundary, digest, read
from shapely.geometry import Polygon
from water_bodies import validate_water_mask_payload, validate_water_continuity, validate_bank_continuation_payload
from terrain_grading import grading_may_affect


def validate_terrain_grids(terrains, allowed_resolutions, size):
    """Reject malformed arrays and cracks, including coarse/fine neighbours."""
    for key, terrain in terrains.items():
        r = terrain.get('resolution')
        if (not isinstance(r, int) or r < 2 or r not in allowed_resolutions or terrain.get('size') != size or
                len(terrain.get('heights', [])) != r*r or
                any(not isinstance(h, (int, float)) or not math.isfinite(h) for h in terrain['heights'])):
            raise ValueError('Invalid terrain grid: ' + key)
    def at(edge, i, count):
        t = i*(len(edge)-1)/(count-1)
        j = min(len(edge)-2, int(t))
        return edge[j] + (edge[j+1]-edge[j])*(t-j)
    for key, terrain in terrains.items():
        ix, iz = map(int, key.split('_'));r = terrain['resolution'];h = terrain['heights']
        for neighbour, edge, side in [(f'{ix+1}_{iz}', h[r-1::r], 'left'), (f'{ix}_{iz+1}', h[-r:], 'top')]:
            if neighbour not in terrains:
                continue
            other = terrains[neighbour];n = other['resolution'];g = other['heights']
            adjacent = g[::n] if side == 'left' else g[:n]
            count = max(r, n)
            if any(abs(at(edge, i, count)-at(adjacent, i, count)) > 1e-5 for i in range(count)):
                raise ValueError('Terrain seam mismatch: ' + key + ' / ' + neighbour)


def run(script, *args):
    print(f'PREPARE {script}', flush=True)
    subprocess.run([sys.executable, str(ROOT / 'scripts' / script), *map(str, args)], cwd=ROOT, check=True,
                   env={**os.environ, 'PYTHONUTF8': '1', 'PYTHONIOENCODING': 'utf-8'})


def native_authoring_updates(staged):
    """Refresh unchanged native identities, retaining prior registration evidence."""
    nodes = {n[0]: n for n in read(staged/'graph.json')['nodes']}
    boundary_sha = digest(staged/'urban-boundary.geojson')
    updates = {}
    for path in (ROOT/'data/authoring').glob('*/layout.json'):
        layout = read(path); old = layout.get('nativeNode')
        if not old:
            continue
        new = nodes.get(old[0])
        if not new or len(old)!=4 or max(abs(a-b) for a,b in zip(old[1:],new[1:])) > .02:
            raise ValueError('Native authoring binding moved or disappeared: '+str(path))
        if old != new:
            def rebind(value):
                if isinstance(value,list):
                    if value==[old[1],old[3]]:return [new[1],new[3]]
                    if value==old[1:]:return new[1:]
                    return [rebind(v) for v in value]
                if isinstance(value,dict):return {k:v if k.endswith('History') else rebind(v) for k,v in value.items()}
                return value
            layout=rebind(layout)
            layout.setdefault('nativeBindingHistory',[]).append({'priorNode':old,'reason':'Same source identity refreshed after graph regeneration'})
            layout['nativeNode']=new; updates[path]=layout
        evidence = path.with_name('resolved-source.json')
        if evidence.exists():
            doc=read(evidence)
            if 'urbanBoundarySha256' in doc and doc['urbanBoundarySha256']!=boundary_sha:
                doc.setdefault('scopeHistory',[]).append({'priorUrbanBoundarySha256':doc['urbanBoundarySha256']})
                doc['urbanBoundarySha256']=boundary_sha;updates[evidence]=doc
    return updates


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pois-only', action='store_true', help='rebuild the historical source catalog from cached facts')
    parser.add_argument('--output-dir', default='build/staging/urban-data', help='workspace-contained staging directory')
    parser.add_argument('--apply', action='store_true', help='after validation, back up and apply staged urban data')
    parser.add_argument('--fetch-dem', action='store_true', help='fetch raw HGT DEM cache; default uses existing source tiles only')
    args = parser.parse_args()
    if args.pois_only:
        if args.apply:
            parser.error('--apply is for urban world production, not --pois-only')
        for script in ['prepare_pois.py', 'extract_named_pois.py', 'link_pois.py', 'reconcile_pois.py']:
            run(script)
        return
    staged = (ROOT / args.output_dir).resolve()
    if ROOT not in staged.parents or staged == ROOT / 'data' or ROOT / 'data' in staged.parents:
        raise ValueError('Urban production must stage outside the live data directory and inside the workspace')
    boundary_path = staged / 'urban-boundary.geojson'
    build_boundary(output_path=boundary_path)
    run('prepare_data.py', '--production-boundary', boundary_path,
        '--skip-extract', *([] if args.fetch_dem else ['--no-fetch-dem']), '--output-dir', staged)
    run('optimize_map.py', '--data-dir', staged)
    run('compile_public_areas.py', '--data-dir', staged)
    manifest = read(staged / 'world-manifest.json')
    report = read(staged / 'data-report.json')
    bridge_evidence = read(staged/'bridge-elevations.json')
    if manifest['roadSections']['elevationsSha256'] != digest(staged/'bridge-elevations.json'):
        raise ValueError('Bridge elevation evidence differs from staged manifest')
    if not manifest['start'] or report['coverage']['skippedDemChunks'] or not manifest['chunks']:
        raise ValueError('Urban output is incomplete; live data not changed')
    expected = digest(boundary_path)
    for name in ['world-manifest.json', 'graph.json', 'map.json']:
        if read(staged / name)['productionScope']['boundarySha256'] != expected:
            raise ValueError(f'Urban boundary identity differs in {name}')
    for name in read(ROOT / 'data/poi-curation.json')['deliveryScope']['corePlaces']:
        place = next(p for p in read(ROOT / 'data/pois.json')['records'] if p['name'] == name)
        x, z = place['world']['x'], place['world']['z']
        if f'{int(x // 1024)}_{int(z // 1024)}' not in manifest['chunks']:
            raise ValueError(f'Urban output has no core ground: {name}')
    # Re-slicing a city must preserve the height catalog's source identity.
    shutil.copy2(ROOT / 'data/building-height-evidence.json', staged / 'building-height-evidence.json')
    if read(staged / 'building-assets.json')['sourceSha256'] != read(staged / 'building-height-evidence.json')['sourceSha256']:
        raise ValueError('Building facts and reused height evidence have different source identities')
    water_catalog = read(staged / 'water-bodies.json')
    validate_water_continuity(water_catalog)
    water_definitions = {body['sourceKey']: body for body in water_catalog['bodies']}
    if len(water_definitions) != len(water_catalog['bodies']) or water_catalog['sourceSha256'] != read(staged / 'building-assets.json')['sourceSha256']:
        raise ValueError('Water source identities are duplicated or differ from the city source')
    if digest(staged / 'water-bodies.json') != manifest['waterBodies']['catalogSha256']:
        raise ValueError('Water catalog identity differs from manifest')
    exterior_catalog = read(staged / 'building-exteriors.json')
    if (digest(staged / 'building-exteriors.json') != manifest['buildingExteriors']['catalogSha256'] or
            exterior_catalog['sourceSha256'] != read(staged / 'building-assets.json')['sourceSha256']):
        raise ValueError('Building exterior plan differs from the active source/manifest')
    environment = read(staged / 'environment-objects.json')
    if water_catalog.get('hydrology', {}).get('sourcePbfSha256') != environment['sourceSha256']:
        raise ValueError('Water control nodes and environment objects have different PBF sources')
    binding = manifest['environmentObjects']
    if (binding['catalogFile'] != 'data/environment-objects.json' or
            digest(staged / 'environment-objects.json') != binding['catalogSha256'] or
            environment['sourceSha256'] != binding['sourceSha256'] or
            environment['boundarySha256'] != expected or
            environment['activeChunkKeys'] != sorted(manifest['chunks'])):
        raise ValueError('Environment objects differ from the active source/boundary/manifest')
    terrains = {}
    grading = manifest['terrain'].get('grading')
    grade_padding = manifest['chunkSize']/(manifest['terrain'].get('sourceResolution',17)-1)
    for key, path in manifest['chunks'].items():
        chunk = read(staged / path.removeprefix('data/'))
        terrains[key] = chunk['terrain']
        if grading:
            for building in chunk.get('buildings', []):
                datum=building.get('baseDatum')
                if datum and grading_may_affect(grading['fields'],datum['x'],datum['z'],grade_padding):
                    correction=datum.get('terrainGrading',{})
                    if correction.get('datum')!=grading['datum'] or not isinstance(correction.get('correction'),(int,float)) or not math.isfinite(correction['correction']):
                        raise ValueError(f'Building ground grading missing or mismatched: {key}/{building["id"]}')
        if chunk['water'] and 'dryGround' not in chunk:
            raise ValueError(f'Water chunk has no dry-ground mask: {path}')
        for water in chunk['water']:
            if water['surface'] != water_definitions[water['sourceKey']]['surface']:
                raise ValueError(f'Chunk changed a source-wide water surface: {path}')
        for kind in ['water', 'dryGround', 'landuse']:
            if any(not Polygon(area['polygon'], area.get('holes', [])).is_valid for area in chunk.get(kind, [])):
                raise ValueError(f'Invalid {kind} polygon after serialization: {path}')
        validate_water_mask_payload(chunk)
        validate_bank_continuation_payload(chunk, water_catalog)
    validate_terrain_grids(terrains, manifest['terrain'].get('resolutions', [manifest['terrain']['resolution']]), manifest['chunkSize'])
    if args.apply:
        authoring_updates = native_authoring_updates(staged)
        names = ['world-manifest.json', 'graph.json', 'map.json', 'data-report.json', 'bridge-elevations.json', 'public-areas.json',
                 'building-assets.json', 'building-assemblies.json', 'building-height-evidence.json', 'building-exteriors.json', 'urban-boundary.geojson', 'road-profiles.json', 'water-bodies.json', 'environment-objects.json']
        chunk_names = [f'chunks/{key}.json' for key in manifest['chunks']]
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
        backup = staged.parent / f'before-apply-{stamp}.zip'
        with zipfile.ZipFile(backup, 'w', zipfile.ZIP_DEFLATED) as archive:
            for path in authoring_updates:
                archive.write(path,str(path.relative_to(ROOT)))
            for name in [*names, *chunk_names]:
                path = ROOT / 'data' / name
                if path.exists():
                    archive.write(path, 'data/' + name)
        for name in [*chunk_names, *names[1:], names[0]]:
            shutil.copy2(staged / name, ROOT / 'data' / name)
        for path, document in authoring_updates.items():
            import json
            path.write_text(json.dumps(document,ensure_ascii=False,indent=2),encoding='utf-8')
        run('reconcile_pois.py')
        run('compile_scenic_routes.py')
        run('compile_scenic_architecture.py')
        print(f'APPLIED urban chunks={len(manifest["chunks"])} backup={backup.relative_to(ROOT)}', flush=True)
    else:
        print(f'STAGED urban chunks={len(manifest["chunks"])}; add --apply to back up and adopt', flush=True)


if __name__ == '__main__':
    main()
