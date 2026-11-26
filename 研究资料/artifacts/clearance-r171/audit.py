"""Read the released topology catalogue and OSM road metadata; emit JSON to stdout."""
import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3] / '方块长沙'
sys.path.insert(0, str(ROOT / '.python-deps'))
from shapely.geometry import Point, Polygon


def load(path):
    with Path(path).open(encoding='utf-8') as stream:
        return json.load(stream)


def key(row):
    return tuple(row[k] for k in ('upper', 'lower', 'x', 'z', 'station', 'lowerStation', 'clearance'))


def compare(before, after):
    def indexed(doc):
        rows = defaultdict(list)
        for r in doc['constraints']:
            rows[key(r)].append(r['passed'])
        return rows
    old, new = indexed(before), indexed(after)
    if (old.keys() != new.keys() or any(len(old[k]) != len(new[k]) for k in old) or
            before['parameters'] != after['parameters']):
        raise ValueError('Sample identities or clearance parameters changed')
    transitions = Counter((a, b) for k in old for a, b in zip(old[k], new[k]))
    return dict(preserved=transitions[True, True], recovered=transitions[False, True], regressed=transitions[True, False])


def audit(data, catalogue, source, public_areas=None):
    doc = load(catalogue)
    rows = doc['constraints']
    failed = [r for r in rows if not r['passed']]
    if failed != doc['unresolved']:
        raise ValueError('Inconsistent unresolved sample index')
    ids = {r[k] for r in rows for k in ('upper', 'lower')}
    ways = {w['id']: w['tags'] for w in load(source)['ways'] if w['id'] in ids}
    public = {k: [(p['sourceKey'], Polygon(p['polygon'], p.get('holes', []))) for p in v]
              for k, v in load(public_areas or data / 'public-areas.json')['chunks'].items()}
    size = load(data / 'world-manifest.json')['chunkSize']
    rendered, parks, groups, bridges, breakdown = {}, {}, defaultdict(list), defaultdict(set), defaultdict(Counter)
    totals = Counter((r['upper'], r['lower']) for r in rows)

    def direction(tags):
        v = tags.get('oneway')
        if v in ('yes', '1', 'true', '-1') or (v is None and
                (tags.get('junction') == 'roundabout' or tags.get('highway') in ('motorway', 'motorway_link'))):
            return 'one-way'
        if v in (None, 'no', '0', 'false') and tags:
            return 'no-one-way-restriction'
        return 'other-or-unknown'

    def name(ident):
        return ways.get(ident, {}).get('name') or f'way/{ident}'

    for r in failed:
        hi, lo = r['upper'], r['lower']
        tags = ways.get(lo, {})
        k = f'{math.floor(r["x"]/size)}_{math.floor(r["z"]/size)}'
        if k not in rendered:
            path = data / 'chunks' / (k + '.json')
            tile = load(path) if path.is_file() else {}
            rendered[k] = {int(p['id']) for p in tile.get('roads', [])}
            parks[k] = [(p['sourceKey'], Polygon(p['polygon'], p.get('holes', [])))
                        for p in tile.get('landuse', []) if p['kind'] in ('park', 'garden')]
        floor = r['requiredDeckY'] - r['clearance'] - doc['parameters']['deckDepth'] - doc['parameters']['numericMargin']
        soffit = r['adoptedDeckY'] - doc['parameters']['deckDepth']
        gap = soffit - floor
        depth = r['requiredDeckY'] - r['adoptedDeckY']
        cause = ('deck-at-or-below-lower-surface' if gap <= 0 else
                 'body-headroom-shortfall' if gap < 1.96 + .05 else
                 'reconstruction-envelope-shortfall')
        point = Point(r['x'], r['z'])
        area = [ident for ident, poly in public.get(k, []) if poly.covers(point)]
        park = [ident for ident, poly in parks[k] if poly.covers(point)]
        lower_type = ('bridge' if tags.get('bridge') not in (None, '', 'no') else
                      'tunnel' if tags.get('tunnel') not in (None, '', 'no') else 'other-lower-road')
        render = ('both' if {hi, lo} <= rendered[k] else 'upper-only' if hi in rendered[k]
                  else 'lower-only' if lo in rendered[k] else 'neither')
        depth_band = '≤0.25m' if depth <= .25 else '0.25–1m' if depth <= 1 else '1–3m' if depth <= 3 else '>3m'
        names = {'cause': cause, 'deficit': depth_band, 'lowerType': lower_type,
                 'lowerKind': tags.get('highway', 'unknown'), 'upperDirection': direction(ways.get(hi, {})),
                 'lowerDirection': direction(tags), 'renderedAtSample': render,
                 'publicAreaCoverage': ('in-public-walking-polygon' if area else 'in-mapped-park-or-garden'
                                        if park else 'outside-mapped-public-polygons'), 'tile': k}
        for dim, value in names.items():
            breakdown[dim][value] += 1
        groups[hi, lo].append((depth, names, area+park))
        bridges[name(hi)].add((hi, lo))

    def pair(item):
        (hi, lo), samples = item
        return dict(upper=hi, upperName=name(hi), lower=lo, lowerName=name(lo),
                    upperKind=ways.get(hi, {}).get('highway'), lowerKind=ways.get(lo, {}).get('highway'),
                    failed=len(samples), total=totals[hi, lo],
                    maximumDeficitMetres=round(max(s[0] for s in samples), 3),
                    minimumDeficitMetres=round(min(s[0] for s in samples), 3),
                    clusters={dim: dict(Counter(s[1][dim] for s in samples)) for dim in samples[0][1]},
                    publicAreaIds=sorted({area for _, _, ids in samples for area in ids}))

    return dict(total=len(rows), passed=len(rows)-len(failed), failed=len(failed), pairs=len(groups),
                upperWays=len({hi for hi, _ in groups}), lowerWays=len({lo for _, lo in groups}),
                breakdown={dim: dict(counts.most_common()) for dim, counts in breakdown.items()},
                bridges=sorted([dict(name=n, failed=sum(len(groups[p]) for p in ps), pairs=len(ps))
                                for n, ps in bridges.items()], key=lambda b: (-b['failed'], b['name'])),
                crossings=[pair(item) for item in sorted(groups.items(), key=lambda it: (-len(it[1]), it[0]))])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data', type=Path, default=ROOT / 'data')
    parser.add_argument('--source', type=Path, default=ROOT / 'data/raw/changsha-world.osm.json')
    parser.add_argument('--public-areas', type=Path, help='catalogue to use when auditing a staging directory')
    parser.add_argument('--baseline', type=Path, help='compare per-sample identity against an earlier catalogue')
    parser.add_argument('--top', type=int, help='limit detailed group listing in stdout')
    args = parser.parse_args()
    catalogue = args.data / 'bridge-elevations.json'
    report = audit(args.data, catalogue, args.source, args.public_areas)
    if args.baseline:
        report['delta'] = compare(load(args.baseline), load(catalogue))
    if args.top is not None:
        for field in ('bridges', 'crossings'):
            report[field] = report[field][:args.top]
    sys.stdout.reconfigure(encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
