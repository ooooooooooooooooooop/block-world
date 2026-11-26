"""Approximate candidate fit against released road ribbons without city recompilation."""
import math
import sys
import argparse
from pathlib import Path

from audit import ROOT, load
from shapely.geometry import LineString, Point
import numpy as np

sys.path.insert(0, str(ROOT / 'scripts'))
from bridge_deck_links import declared_deck_assemblies
from bridge_profiles import fit_isolated_clearance
from bridge_networks import correction_at


def world(lon, lat):
    radius = 6371008.8
    return (math.radians(lon-113)*radius*math.cos(math.radians(28.2)),
            -math.radians(lat-28.2)*radius)


def main():
    data = ROOT / 'data'
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('baseline', type=Path, help='R170 data directory (catalogue and affected chunks)')
    parser.add_argument('--binding', default='yuanda-east-binhe-underpass')
    args = parser.parse_args()
    config = load(data / 'road-profiles.json')
    decl = next(d for d in config['deckBindings'] if d.get('isolatedClearanceRepair') and d['id'] == args.binding)
    ids = {decl['host'], *decl['members'], *decl['approachWays']}
    document = load(args.baseline / 'bridge-elevations.json')
    rows = [c for c in document['constraints'] if ids.intersection((c['upper'], c['lower']))]
    ways = load(data / 'raw/changsha-world.osm.json')['ways']
    roads, profiles, baselines, node_heights, samples = {}, {}, {}, {}, {}
    nodes = {n[0] for w in ways if w['id'] in ids for n in w['nodes']}
    for w in ways:
        ident, pts, tags = w['id'], w['nodes'], w['tags']
        if 'highway' not in tags or ident not in decl['clearanceLowerWays'] and not any(n[0] in nodes for n in pts):
            continue
        bridge = tags.get('bridge') not in (None, '', 'no')
        roads[ident] = dict(id=ident, sourceNodes=pts, tags=tags, bridge=bridge)
        if ident not in ids:
            continue
        line = LineString([world(lon, lat) for _, lon, lat in pts])
        cumulative = [0.]
        for a, b in zip(line.coords, list(line.coords)[1:]):
            cumulative.append(cumulative[-1]+math.dist(a,b))
        roads[ident]['worldLine'] = line
        profiles[ident] = dict(cumulative=cumulative, length=line.length)
        samples[ident] = {}
        x0, z0, x1, z1 = line.bounds
        for ix in range(math.floor(x0/1024), math.floor(x1/1024)+1):
            for iz in range(math.floor(z0/1024), math.floor(z1/1024)+1):
                for road in load(args.baseline / 'chunks' / f'{ix}_{iz}.json')['roads']:
                    if int(road['id']) == ident:
                        for s, (_, y, _) in zip(road['stations'], road['points']):
                            samples[ident][s] = y

    for c in rows:
        if c['upper'] in samples:
            samples[c['upper']][c['station']] = c['adoptedDeckY']
    for k, vals in samples.items():
        baselines[k] = list(zip(*sorted(vals.items())))
        for s, n in zip(profiles[k]['cumulative'], roads[k]['sourceNodes']):
            node_heights.setdefault(n[0], np.interp(s, *baselines[k]))
    for c in rows:
        if c['upper'] not in profiles:
            upper = c['upper']
            roads.setdefault(upper,dict(id=upper, sourceNodes=[], tags={}, bridge=True))
            profiles[upper] = {}

    heights = {(c['upper'], c['station']): c['adoptedDeckY'] for c in rows}

    def height(r, p, s, nodes):
        return (np.interp(s, *baselines[r['id']])+correction_at(p,s)
                if r['id'] in baselines else heights[r['id'], s])

    def required(c):
        return c['requiredDeckY'] + (correction_at(profiles[c['lower']], c['lowerStation']) if c['lower'] in ids else 0)

    host, member = [roads[k]['worldLine'] for k in (decl['host'], decl['members'][0])]
    print('Cross-deck orientation/offset:', [(f, round(member.interpolate(f, normalized=True).distance(host), 2)) for f in (.1,.5,.9)])
    for assembly in declared_deck_assemblies(roads, profiles, [decl]):
        print('Shared station range:', assembly['members'])
        print(fit_isolated_clearance(roads, profiles, node_heights, rows, assembly, config['bridge'], height, required))
        print('Native changes:', {k: [(round(s, 2), round(correction_at(p, s), 3)) for s in p['cumulative']]
                                  for k,p in profiles.items() if p.get('networkCorrection')})


if __name__ == '__main__':
    main()
