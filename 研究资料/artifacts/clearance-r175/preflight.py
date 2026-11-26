"""Check local R174 ribbons with the production isolation solver; no city compile."""
import argparse
from collections import defaultdict
from functools import lru_cache
import json
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'clearance-r171'))
from audit import ROOT, load
from probe import world, declared_deck_assemblies, fit_isolated_clearance, correction_at
import numpy as np
from shapely.geometry import LineString


def preflight(decl, data, document, ways, chunk):
    owners = {decl['host'], *decl['members']}
    editable = owners | set(decl['approachWays'])
    rows = [(i, c) for i, c in enumerate(document['constraints']) if editable & {c['upper'], c['lower']}]
    nodes = {n[0] for k in editable for n in ways[k]['nodes']}
    roads, profiles, samples, baselines, node_heights = {}, {}, defaultdict(dict), {}, {}
    targets = set(decl['clearanceLowerWays'])
    for k, w in ways.items():
        if k not in targets and not any(n[0] in nodes for n in w['nodes']):
            continue
        tags = w['tags']
        roads[k] = dict(id=k, sourceNodes=w['nodes'], tags=tags, bridge=tags.get('bridge') not in (None, '', 'no'))
        if k not in editable:
            continue
        line = roads[k]['worldLine'] = LineString([world(lon, lat) for _, lon, lat in w['nodes']])
        stations = [0.]
        for a, b in zip(line.coords, list(line.coords)[1:]):
            stations.append(stations[-1]+math.dist(a,b))
        profiles[k] = dict(cumulative=stations, length=stations[-1])
        x0, z0, x1, z1 = line.bounds
        for ix in range(math.floor(x0/1024), math.floor(x1/1024)+1):
            for iz in range(math.floor(z0/1024), math.floor(z1/1024)+1):
                for road in chunk(ix, iz):
                    if int(road['id']) == k and 'stations' in road:
                        samples[k].update({s: y for s, (_,y,_) in zip(road['stations'], road['points'])})
        if not samples[k] or min(samples[k]) > .01 or max(samples[k]) < line.length-.01:
            raise ValueError(f'Incomplete released road ribbon: {k}')
        if any(note.get('sourceKey') == f'way/{k}' for note in document['deckLinks']['applied']):
            raise ValueError(f'Road {k} overlaps an earlier deck fit')
    for _, c in rows:
        if c['upper'] in editable:
            samples[c['upper']][c['station']] = c['adoptedDeckY']
        else:
            upper = c['upper']
            roads.setdefault(upper, dict(id=upper, sourceNodes=ways[upper]['nodes'], tags=ways[upper]['tags'], bridge=True))
            profiles[upper] = {}
    for k, vals in samples.items():
        baselines[k] = list(zip(*sorted(vals.items())))
        for s, n in zip(profiles[k]['cumulative'], roads[k]['sourceNodes']):
            node_heights.setdefault(n[0], np.interp(s, *baselines[k]))
    heights = {(c['upper'],c['station']): c['adoptedDeckY'] for _,c in rows}

    def height(r, p, s, _nodes):
        if r['id'] not in editable:
            return heights[r['id'],s]
        return np.interp(s, *baselines[r['id']])+correction_at(p,s)

    def required(c):
        correction = correction_at(profiles[c['lower']],c['lowerStation']) if c['lower'] in editable else 0
        return c['requiredDeckY']+correction

    # First-party declarations only; the same validation used in production.
    settings = load(data/'road-profiles.json')['bridge']
    assembly, = declared_deck_assemblies(roads, profiles, [decl], settings['sampleMetres'])
    evidence = fit_isolated_clearance(roads, profiles, node_heights, [c for _,c in rows], assembly, settings, height, required)
    target, recovered, regressed, off_target = [], [], [], []
    for i, c in rows:
        upper = c['upper']
        margin = height(roads[upper], profiles[upper], c['station'], node_heights)-required(c)
        is_target = upper in owners and c['lower'] in targets
        if is_target:
            target.append(margin)
        if c['passed'] and margin < -.015:
            regressed.append(i)
        if not c['passed'] and margin >= -.015:
            (recovered if is_target else off_target).append(i)
    if not target or min(target) < -1e-6 or regressed or off_target:
        raise ValueError(f'Local gate failed: {min(target)=}, {regressed=}, {off_target=}')
    return dict(attachedSamples=len(rows), targetSamples=len(target), recoveredIndices=recovered,
                regressed=regressed, offTargetRecovered=off_target, evidence=evidence)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('declarations', type=Path, help='JSON array of candidate bindings')
    parser.add_argument('--baseline', type=Path, default=ROOT/'data', help='R174 data root with catalogue and chunks')
    args = parser.parse_args()
    data = ROOT/'data'
    ways = {w['id']: w for w in load(data/'raw/changsha-world.osm.json')['ways'] if 'highway' in w['tags']}
    document = load(args.baseline/'bridge-elevations.json')

    @lru_cache(maxsize=32)
    def chunk(ix, iz):
        path = args.baseline/'chunks'/f'{ix}_{iz}.json'
        return load(path)['roads'] if path.exists() else []

    for decl in load(args.declarations):
        try:
            result = preflight(decl, data, document, ways, chunk)
        except ValueError as exc:
            result = {'error': str(exc)}
        print(json.dumps({'binding': decl['id'], **result}, ensure_ascii=False))


if __name__ == '__main__':
    main()
