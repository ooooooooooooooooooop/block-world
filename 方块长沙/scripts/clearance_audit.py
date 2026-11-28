"""Read-only catalogue, graph and chunk audit for an isolated clearance rebuild."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
from struct import pack
import subprocess
import sys

from bridge_components import IDENTITY_FIELDS, replay


def load(path):
    return json.loads(path.read_bytes())


def load_frozen_anchors():
    root = Path(__file__).resolve().parents[1]
    return load(root/'tests/fixtures/r182-frozen-anchors.json')


def frozen_roadbands(roads, nodes):
    return [list(point) for point in sorted({
        (int(r['id']), n, *point)
        for r in roads for n, point in zip(r['nativeNodeIds'], r['points']) if n in nodes
    })]


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def classify(catalogue):
    samples = catalogue['constraints']
    failures = Counter((r['upper'], r['lower']) for r in samples if not r['passed'])
    return {'total': len(samples), 'passed': sum(r['passed'] for r in samples),
            'failed': sum(failures.values()),
            'failingPairs': [{'upper': a, 'lower': b, 'samples': count}
                             for (a, b), count in sorted(failures.items())]}


def audit(live, stage, request):
    """Inspect the exact files emitted by prepare_data's staged simulation."""
    before, after = [load(root/'bridge-elevations.json') for root in (live, stage)]
    delta = replay(before['constraints'], after['constraints'])
    target = request['targetIndices']
    ways = set(map(str, request['ways']))
    manifests = [load(root/'world-manifest.json') for root in (live, stage)]
    problems = []

    def check(condition, reason):
        if not condition:
            problems.append(reason)

    old_chunks, new_chunks = (m['chunks'] for m in manifests)
    check(old_chunks == new_chunks, 'chunk coverage')
    check(before['parameters'] == after['parameters'], 'clearance parameters')
    check({k:v for k,v in manifests[0].items() if k not in {'roadSections', 'buildingExteriors'}} ==
          {k:v for k,v in manifests[1].items() if k not in {'roadSections', 'buildingExteriors'}}, 'manifest metadata')
    for key, filename, field in [('roadSections', 'road-profiles.json', 'profilesSha256'),
                                  ('roadSections', 'bridge-elevations.json', 'elevationsSha256'),
                                  ('buildingExteriors', 'building-exteriors.json', 'catalogSha256')]:
        check(manifests[1][key][field] == digest(stage/filename), f'{filename} checksum')
    frozen = load_frozen_anchors()
    frozen_nodes = {node[0]: node for node in frozen['nodes']}
    check(set(frozen['roadbands']) <= new_chunks.keys(), 'historical frozen roadband coverage')
    changed = {}
    editable_native = {}
    aggregate = sha256()
    for tile, logical in sorted(new_chunks.items()):
        relative = logical.removeprefix('data/')
        new = (stage/relative).read_bytes()
        new_hash = sha256(new).hexdigest()
        aggregate.update(f'{tile}:{new_hash}\n'.encode())
        if tile not in old_chunks:
            continue
        old = (live/old_chunks[tile].removeprefix('data/')).read_bytes()
        if old != new or tile in frozen['roadbands']:
            check(frozen_roadbands(json.loads(new)['roads'], frozen_nodes) ==
                  frozen['roadbands'].get(tile, []), f'{tile} historical frozen roadbands')
        if old == new:
            continue
        a, b = map(json.loads, (old, new))
        old_roads, new_roads = a.pop('roads'), b.pop('roads')
        check(a == b, f'{tile} non-road content')
        check(list(dict.fromkeys(r['id'] for r in old_roads)) ==
              list(dict.fromkeys(r['id'] for r in new_roads)), f'{tile} road order')
        altered = set()
        for way in dict.fromkeys(r['id'] for r in old_roads+new_roads):
            old_windows, new_windows = ([r for r in rows if r['id'] == way]
                                        for rows in (old_roads, new_roads))
            if old_windows == new_windows:
                continue
            altered.add(way)
            def native(windows):
                return {(n, p[0], p[2]) for r in windows
                        for n, p in zip(r['nativeNodeIds'], r['points']) if n is not None}
            check(native(old_windows) == native(new_windows), f'{tile} way/{way} native coordinates')
            if way in ways:
                for r in new_windows:
                    for n, p in zip(r['nativeNodeIds'], r['points']):
                        if n is not None:
                            editable_native.setdefault(n, []).append(p[1])
        check(altered <= ways, f'{tile} unrelated roads')
        changed[tile] = {'ways': sorted(altered), 'beforeSha256': sha256(old).hexdigest(),
                         'afterSha256': new_hash}
    check(aggregate.hexdigest() == manifests[1]['buildingExteriors']['chunksSha256'] ==
          load(stage/'building-exteriors.json')['chunksSha256'], 'aggregate chunk checksum')
    a, b = [load(root/'graph.json') for root in (live, stage)]
    old_nodes, new_nodes = a.pop('nodes'), b.pop('nodes')
    check(a == b, 'graph edges or metadata')
    check(len(old_nodes) == len(new_nodes) and
          all(x[:2] == y[:2] and x[3] == y[3] for x, y in zip(old_nodes, new_nodes)), 'native graph coordinates')
    check({n[0]: n for n in new_nodes if n[0] in frozen_nodes} ==
          frozen_nodes, 'historical frozen graph nodes')
    changed_nodes = [x[0] for x,y in zip(old_nodes,new_nodes) if x != y]
    check(set(changed_nodes) <= editable_native.keys(), 'unrelated graph node elevations')
    check(all(all(abs(y-v) <= .00501 for v in editable_native.get(n, ()))
              for n, _, y, _ in new_nodes if n in changed_nodes), 'graph to roadband elevation')
    record = next((r for r in after.get('coupledComponents', []) if r['id'] == request['id']), {})
    check(record.get('status') == 'verified-profile', 'component has no verified profile')
    check(set(changed) == set(request.get('affectedChunks', request['chunks'])), 'exact affected chunks')
    before_passed = sum(r['passed'] for r in before['constraints'])
    check(delta['preserved'] == before_passed and not delta['regressed'] and delta['recovered'] == target,
          'protected set or targets')
    check(all(after['constraints'][i]['adoptedDeckY'] >= after['constraints'][i]['requiredDeckY']-1e-6
              for i in target), 'target numerical margin')
    identity = sha256()
    for row in before['constraints']:
        identity.update(pack('<7d', *(row[field] for field in IDENTITY_FIELDS)))
    return {'id': request['id'], 'passed': not problems, 'problems': problems,
            'beforePassed': before_passed,
            'afterPassed': sum(r['passed'] for r in after['constraints']),
            'totalSamples': len(before['constraints']), 'clearance': delta,
            'component': record, 'affectedChunks': changed,
            'sampleIdentitySha256': identity.hexdigest(), 'changedGraphNodes': changed_nodes,
            'unchangedChunks': len(new_chunks)-len(changed), 'graphNodes': len(new_nodes),
            'graphEdges': len(b['edges'])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('live', type=Path)
    parser.add_argument('--stage', type=Path)
    parser.add_argument('--request', type=Path)
    parser.add_argument('--simulate', action='store_true', help='build the trial from the frozen live road profiles first')
    args = parser.parse_args()
    if bool(args.stage) != bool(args.request):
        parser.error('--stage and --request must be supplied together')
    requests = load(args.request) if args.request else []
    if args.stage and len(requests) != 1:
        parser.error('Audit one isolated component per staging directory')
    if args.simulate:
        if not args.stage:
            parser.error('--simulate requires --stage and --request')
        root = Path(__file__).resolve().parents[1]
        if args.stage.resolve() == args.live.resolve() or args.live.resolve() in args.stage.resolve().parents:
            parser.error('Simulation output must be separate from the baseline')
        subprocess.run([sys.executable, '-B', '-X', 'utf8', str(root/'scripts/prepare_data.py'),
                        '--skip-extract', '--no-fetch-dem', '--production-boundary', str(root/'data/urban-boundary.geojson'),
                        '--clearance-trial', str(args.request.resolve()), '--output-dir', str(args.stage.resolve()),
                        '--road-profile-source', str((args.live/'road-profiles.json').resolve())],
                       cwd=root, stdout=sys.stderr, check=True)
    if args.stage:
        result = [audit(args.live, args.stage, requests[0])]
    else:
        result = classify(load(args.live/'bridge-elevations.json'))
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
