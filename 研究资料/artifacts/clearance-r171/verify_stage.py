"""Verify an isolated clearance stage against the installed baseline."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
from struct import pack

from audit import ROOT, audit, compare, key, load


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify(stage, live, binding_id='yuanda-east-binhe-underpass', predecessor=None):
    profile = load(live / 'road-profiles.json')
    binding, = (b for b in profile['deckBindings'] if b.get('isolatedClearanceRepair') and b['id'] == binding_id)
    decks = {binding['host'], *binding['members']}
    ways = decks | set(binding['approachWays'])
    lowers = set(binding['clearanceLowerWays'])
    names = {'bridge-elevations.json', 'graph.json', 'building-exteriors.json', 'world-manifest.json'}
    old_catalogue, new_catalogue = (p/'bridge-elevations.json' for p in (live, stage))
    before, after = load(old_catalogue), load(new_catalogue)
    old, new = before['constraints'], after['constraints']
    delta = compare(before, after)
    expected = 16020 if predecessor is None else predecessor['after']['passed']
    if predecessor is not None:
        require(digest(old_catalogue) == predecessor['candidateCatalogueSha256'], 'Unexpected installed baseline')
    require(delta['preserved'] == expected and delta['recovered'] > 0 and not delta['regressed'], str(delta))
    require(all(key(a) == key(b) for a, b in zip(old, new)), 'Sample ordering changed')
    def is_target(row):
        return row['upper'] in decks and row['lower'] in lowers

    def is_affected(row):
        return row['upper'] in ways or row['lower'] in ways

    require(all(a == b or is_affected(a) for a, b in zip(old, new)), 'Unrelated clearance evidence changed')
    require(all(a['passed'] == b['passed'] or is_target(a) for a, b in zip(old, new)),
            'Non-target sample changed pass status')
    target = [r for r in new if is_target(r)]
    require(target and all(r['passed'] for r in target), 'Target batch has failing rows')
    old_links, new_links = before['deckLinks'], after['deckLinks']
    require(old_links['applied'] == new_links['applied'][:-1], 'Legacy deck fit changed')
    require(new_links['applied'][-1]['sourceBinding']['id'] == binding_id, 'Unexpected new deck fit')
    require({k:v for k,v in old_links.items() if k != 'applied'} ==
            {k:v for k,v in new_links.items() if k != 'applied'}, 'Legacy solver evidence changed')
    preserved_affected = sum(r['passed'] and is_affected(r) for r in old)
    require(new_links['applied'][-1]['preservedAffectedSamples'] == preserved_affected,
            'Affected sample count differs from solver evidence')

    manifests = [load(p/'world-manifest.json') for p in (live, stage)]
    require(all({k:v for k,v in m.items() if k not in {'roadSections', 'buildingExteriors'}} ==
                {k:v for k,v in manifests[0].items() if k not in {'roadSections', 'buildingExteriors'}}
                for m in manifests), 'Unrelated manifest fields changed')
    chunks = manifests[0]['chunks']
    require(len(chunks) == 515, 'Unexpected chunk coverage')
    require((live/'road-profiles.json').read_bytes() == (stage/'road-profiles.json').read_bytes(), 'Stale staging config')
    for field, filename, hash_key in [('roadSections', 'road-profiles.json', 'profilesSha256'),
                                      ('roadSections', 'bridge-elevations.json', 'elevationsSha256'),
                                      ('buildingExteriors', 'building-exteriors.json', 'catalogSha256')]:
        require(manifests[1][field][hash_key] == digest(stage/filename), 'Bad manifest checksum: '+filename)
    exteriors = [load(p/'building-exteriors.json') for p in (live,stage)]
    require({k:v for k,v in exteriors[0].items() if k!='chunksSha256'} ==
            {k:v for k,v in exteriors[1].items() if k!='chunksSha256'}, 'Building exterior assets changed')

    changed_chunks, changed_ways, native = {}, set(), set()
    staged_chunks_digest = sha256()
    for tile, logical in sorted(chunks.items()):
        relative = logical.removeprefix('data/')
        old_file, new_file = live/relative, stage/relative
        old_bytes, new_bytes = old_file.read_bytes(), new_file.read_bytes()
        staged_chunks_digest.update(f'{tile}:{sha256(new_bytes).hexdigest()}\n'.encode())
        if old_bytes == new_bytes:
            continue
        a,b = map(json.loads, (old_bytes,new_bytes))
        old_roads,new_roads = a.pop('roads'),b.pop('roads')
        require(a == b, 'Non-road chunk content changed: '+tile)
        require([r['id'] for r in old_roads] == [r['id'] for r in new_roads], 'Road windows changed: '+tile)
        require(all(int(x['id']) in ways for x,y in zip(old_roads,new_roads) if x != y), 'Unrelated road changed: '+tile)
        tile_ways = set()
        for x,y in zip(old_roads,new_roads):
            if x == y:
                continue
            def positions(r):
                return {(n,p[0],p[2]) for n,p in zip(r['nativeNodeIds'],r['points']) if n is not None}
            old_nodes = positions(x)
            require(old_nodes == positions(y), 'Native road coordinates changed: '+x['id'])
            native.update(n for n,_,_ in old_nodes)
            tile_ways.add(int(x['id']))
        changed_ways.update(tile_ways)
        changed_chunks[tile] = sorted(tile_ways)
        names.add(relative)
    require(staged_chunks_digest.hexdigest() == manifests[1]['buildingExteriors']['chunksSha256'] ==
            exteriors[1]['chunksSha256'], 'Broken chunk checksum chain')
    require(changed_ways == ways, 'Not all intended roads changed')

    graphs = [load(p/'graph.json') for p in (live,stage)]
    a,b = (g.pop('nodes') for g in graphs)
    require(graphs[0] == graphs[1] and len(a)==len(b), 'Graph connectivity changed')
    require(all(x[:2] == y[:2] and x[3] == y[3] for x,y in zip(a,b)), 'Native graph coordinates changed')
    changed_nodes = [x[0] for x,y in zip(a,b) if x!=y]
    require(set(changed_nodes) <= native, 'Unrelated graph nodes moved')

    def compact(data, catalogue):
        result = audit(data, catalogue, live/'raw/changsha-world.osm.json', live/'public-areas.json')
        result.pop('crossings')
        result['bridges'] = result['bridges'][:12]
        return result

    return dict(baselineCatalogueSha256=digest(old_catalogue), candidateCatalogueSha256=digest(new_catalogue),
                before=compact(live, old_catalogue), after=compact(stage,new_catalogue), delta=delta,
                sampleIdentitySha256=sha256(b''.join(pack('<7d',*key(r)) for r in old)).hexdigest(),
                passingIndexSha256=sha256('\n'.join(map(str,(i for i,r in enumerate(old) if r['passed']))).encode()).hexdigest(),
                recoveredIndices=[i for i,(a,b) in enumerate(zip(old,new)) if not a['passed'] and b['passed']],
                 targetSamples=len(target), preservedAffectedSamples=preserved_affected,
                 evaluatedChunks=len(chunks), changedChunks=changed_chunks,
                changedGraphNodes=changed_nodes, unchangedGraphEdges=len(graphs[0]['edges']),
                candidateChunkAggregateSha256=staged_chunks_digest.hexdigest(), installedFiles=sorted(names))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', type=Path)
    parser.add_argument('--binding', default='yuanda-east-binhe-underpass')
    parser.add_argument('--predecessor', type=Path)
    parser.add_argument('--report', type=Path)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    if args.apply and args.predecessor and (not args.report or args.report.resolve() == args.predecessor.resolve()):
        parser.error('Applying a successor requires a separate report path')
    live = ROOT / 'data'
    evidence = verify(args.stage, live, args.binding, load(args.predecessor) if args.predecessor else None)
    if args.apply:
        for name in evidence['installedFiles']:
            shutil.copyfile(args.stage/name, live/name)
        report = args.report or Path(__file__).with_name('verification.json')
        report.write_text(json.dumps(evidence, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({k:v for k,v in evidence.items() if k not in ('before', 'after')}, indent=2))
