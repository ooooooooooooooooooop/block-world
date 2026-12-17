"""Source-wide bridge profiles constrained by real source crossing relations.

Layer establishes order, not height. Missing vertical measurements retain an
explicit reconstruction estimate; shared native nodes, rather than proximity,
carry the resulting profile into connected ramps.
"""
from bisect import bisect_right
from collections import defaultdict
import math
from shapely.geometry import Point
from shapely.strtree import STRtree
from shapely.ops import unary_union
from bridge_networks import correction_at, resolve_bridge_networks
from bridge_deck_links import discover_deck_assemblies, declared_deck_assemblies
from bridge_assemblies import installed_deck_assemblies, resolve_deck_assemblies
from stair_profiles import fit_area_stair_approaches


def deck_dependencies(roads, constraints, assemblies):
    """Shared structural nodes and crossings can transmit a deck change."""
    approaches={k for a in assemblies for k in a.get('approachWays',[])}
    structural={k for k,r in roads.items() if r['bridge'] or r['tags'].get('tunnel') not in {None,'','no'}}|approaches
    incidence=defaultdict(list);neighbours=defaultdict(set)
    for k in structural:
        for n,*_ in roads[k]['sourceNodes']:incidence[n].append(k)
    for c in constraints:
        a,b=c['upper'],c['lower']
        if b in structural:
            neighbours[a].add(b);neighbours[b].add(a)
    pending=list({a['host'] for a in assemblies}|{m['road'] for a in assemblies for m in a['members']}|approaches)
    seen=set();seen_nodes=set()
    while pending:
        k=pending.pop()
        if k in seen:continue
        seen.add(k);pending.extend(neighbours[k]-seen)
        for n,*_ in roads[k]['sourceNodes']:
            if n not in seen_nodes:
                pending.extend(incidence[n]);seen_nodes.add(n)
    return seen


def profile_height(profile, distance):
    t = min(1, max(0, distance / profile['length'])) if profile['length'] else 0
    if profile['bridge']:
        return profile['dem'][0] * (1-t) + profile['dem'][-1] * t + profile['arch'] * 4*t*(1-t)
    i = min(len(profile['dem'])-2, max(0, bisect_right(profile['cumulative'], distance)-1))
    span = profile['cumulative'][i+1]-profile['cumulative'][i]
    u = min(1, max(0, (distance-profile['cumulative'][i])/span)) if span else 0
    return profile['dem'][i]*(1-u)+profile['dem'][i+1]*u


def resolved_height(road, profile, distance, node_heights):
    knots=profile.get('deckProfile')
    if knots and knots[0][0]-1e-7<=distance<=knots[-1][0]+1e-7:
        i=min(len(knots)-2,max(0,bisect_right([k[0] for k in knots],distance)-1));a,b=knots[i:i+2]
        u=min(1,max(0,(distance-a[0])/(b[0]-a[0]))) if b[0]>a[0] else 0
        return a[1]*(1-u)+b[1]*u
    i = min(len(profile['dem'])-2, max(0, bisect_right(profile['cumulative'], distance)-1))
    span = profile['cumulative'][i+1]-profile['cumulative'][i]
    u = min(1, max(0, (distance-profile['cumulative'][i])/span)) if span else 0
    delta = [node_heights.get(road['sourceNodes'][j][0], profile['original'][j])-profile['original'][j] for j in [i, i+1]]
    # Node heights already include the shared correction. Subtract its native
    # endpoint interpolation before applying the full station field once.
    added = correction_at(profile, distance)
    endpoint = correction_at(profile, profile['cumulative'][i])*(1-u)+correction_at(profile, profile['cumulative'][i+1])*u
    return profile_height(profile, distance)+delta[0]*(1-u)+delta[1]*u+added-endpoint


def fit_isolated_clearance(roads, profiles, node_heights, constraints, assembly,
                           options, height, required):
    """Run one bounded native assembly against the finished legacy profiles."""
    owners={assembly['host'],*(m['road'] for m in assembly['members'])}
    editable=owners|set(assembly['approachWays'])
    attached=[c for c in constraints if c['upper'] in editable or c['lower'] in editable]

    def deck(c):
        k=c['upper']
        return height(roads[k],profiles[k],c['station'],node_heights)

    before=[];repair=[]
    for c in attached:
        y,needed=deck(c),required(c)
        row={**c,'adoptedDeckY':y,'requiredDeckY':needed,'passed':y>=needed-.015}
        before.append(row)
        if c['upper'] in owners and c['lower'] in assembly['clearanceLowerWays']:
            repair.append(row)

    protected=[c for c in before if c['passed']]
    if not any(not c['passed'] for c in repair):
        raise ValueError('Isolated clearance batch contains no failed target samples')

    def valid():
        return (all(deck(c)>=required(c)-.015 for c in protected) and
                all(deck(c)>=required(c)-1e-6 for c in repair))

    verdict=resolve_deck_assemblies(roads,profiles,node_heights,before,[assembly],options,
                                    height,valid,editable=editable,isolated=True)
    if verdict['rejected']:
        raise ValueError('Isolated clearance batch rejected: '+str(verdict['rejected']))
    evidence=verdict['applied'][0]
    evidence['recoveredTargetSamples']=sum(not c['passed'] for c in repair)
    evidence['preservedAffectedSamples']=len(protected)
    return evidence


def compile_bridge_profiles(roads, height_at, to_world, options, deck_bindings=(),
                            component_adoptions=(), component_trials=(), roadbands=None,
                            ribbon_stations=None, terrain_breaks=None, frozen_anchors=(),
                            legacy_adoptions=()):
    for key in ['archEstimate','deckDepth','pedestrianClearance','roadClearance','bodyMargin','numericMargin','sampleMetres','maximumAddedGrade','maximumArch']:
        if not isinstance(options.get(key),(int,float)) or not math.isfinite(options[key]) or options[key]<=0:
            raise ValueError('Invalid bridge profile parameter: '+key)
    if not isinstance(options.get('maxIterations'),int) or options['maxIterations']<1:
        raise ValueError('Invalid bridge profile iteration bound')
    unique = {}
    for road in roads:
        if road['id'] not in unique:
            unique[road['id']] = dict(road)
        else:
            unique[road['id']]['geometry'] = unary_union([unique[road['id']]['geometry'],road['geometry']])
    bound_roads={k for b in deck_bindings if not b.get('isolatedClearanceRepair') for k in [b.get('host'),*b.get('members',[])]}
    stair_top_nodes={n[0] for k in bound_roads if k in unique and unique[k]['bridge'] for n in unique[k]['sourceNodes']}
    profiles = {}
    for key, road in unique.items():
        xy = [to_world(n[1], n[2]) for n in road['sourceNodes']]
        cumulative = [0.0]
        for a, b in zip(xy, xy[1:]):
            cumulative.append(cumulative[-1]+math.dist(a, b))
        dem = [height_at(*p) for p in xy]
        if len(dem)<2 or any(y is None or not math.isfinite(y) for y in dem):
            raise ValueError('Incomplete bridge/road source terrain: '+str(key))
        profiles[key] = {'cumulative': cumulative, 'dem': dem, 'length': cumulative[-1],
                         'bridge': road['bridge'], 'arch': options['archEstimate'] if road['bridge'] else 0}

    def resolve_nodes():
        heights, priorities = {}, {}
        for key, road in unique.items():
            p = profiles[key]
            p['original'] = [profile_height(p, d) for d in p['cumulative']]
            if road['bridge']:
                for node, y in zip(road['sourceNodes'], p['original']):
                    if p['length'] > priorities.get(node[0], -1):
                        priorities[node[0]], heights[node[0]] = p['length'], y
        return heights

    node_heights = resolve_nodes()
    records = list(unique.values())
    tree = STRtree([r['geometry'] for r in records])
    constraints = []
    walking = {'footway', 'cycleway', 'path', 'steps', 'pedestrian', 'bridleway'}
    tunnel = lambda r:r['tags'].get('tunnel') not in {None,'','no'}
    layer = lambda r: float(r['tags'].get('layer', 1 if r['bridge'] else -1 if tunnel(r) else 0))
    for upper in records:
        if not upper['bridge']:
            continue
        for j in tree.query(upper['geometry'].buffer(upper['renderMargin']+30)):
            lower = records[int(j)]
            if lower['id']==upper['id'] or layer(lower)>=layer(upper):
                continue
            crossing = upper['geometry'].intersection(lower['geometry'])
            if crossing.is_empty:
                continue
            shared = {n[0] for n in upper['sourceNodes']} & {n[0] for n in lower['sourceNodes']}
            shared_points = [Point(*to_world(n[1], n[2])) for n in upper['sourceNodes'] if n[0] in shared]
            # A mapped joint is a ramp/landing, not a grade-separated crossing.
            points = list(crossing.geoms) if crossing.geom_type=='MultiPoint' else [crossing] if crossing.geom_type=='Point' else []
            for point in points:
                if any(point.distance(p)<.1 for p in shared_points):
                    continue
                clearance = options['pedestrianClearance'] if lower['tags'].get('highway') in walking else options['roadClearance']
                reach = lower['width']/2+upper['width']/2+options['bodyMargin']
                overlap = upper['worldLine'].intersection(lower['geometry'].buffer(reach))
                lines = list(overlap.geoms) if overlap.geom_type=='MultiLineString' else [overlap] if overlap.geom_type=='LineString' else []
                for line in lines:
                    if line.distance(point)>.01:
                        continue
                    for i in range(max(1, math.ceil(line.length/options['sampleMetres']))+1):
                        q = line.interpolate(i/max(1, math.ceil(line.length/options['sampleMetres'])), normalized=True)
                        constraints.append({'upper': upper['id'], 'lower': lower['id'], 'x': q.x, 'z': q.y,
                                            'station': upper['worldLine'].project(q), 'lowerStation': lower['worldLine'].project(q), 'clearance': clearance})

    def required(c, fields=None, heights=None):
        fields = profiles if fields is None else fields
        heights = node_heights if heights is None else heights
        lower = unique[c['lower']]
        p = fields[lower['id']]
        # Ground-conforming roads follow the same triangulated terrain as play.
        joined = any(abs(heights.get(n[0], y)-y)>.01 for n,y in zip(lower['sourceNodes'],p['dem']))
        s = c['lowerStation']
        if 'componentGroundSpans' in p:
            y = height_at(c['x'], c['z']) + resolved_height(lower, p, s, heights) - profile_height(p, s)
        else:
            y = resolved_height(lower, p, s, heights) if lower['bridge'] or tunnel(lower) or joined else height_at(c['x'],c['z'])
        return y+c['clearance']+options['deckDepth']+options['numericMargin']

    for iteration in range(options['maxIterations']):
        changes = {}
        for c in constraints:
            p = profiles[c['upper']]
            current = resolved_height(unique[c['upper']], p, c['station'], node_heights)
            deficit = required(c)-current
            if deficit<=.005:
                continue
            t = c['station']/p['length'] if p['length'] else 0
            weight = 4*t*(1-t)
            candidate = p['arch']+deficit/weight if weight>1e-8 else math.inf
            if candidate<=options['maximumArch'] and 4*(candidate-options['archEstimate'])/p['length']<=options['maximumAddedGrade']:
                changes[c['upper']] = max(changes.get(c['upper'], p['arch']), candidate)
        if not changes:
            break
        for key, arch in changes.items():
            profiles[key]['arch'] = arch
        node_heights = resolve_nodes()

    for c in constraints:
        p = profiles[c['upper']]
        c['adoptedDeckY'] = resolved_height(unique[c['upper']], p, c['station'], node_heights)
        c['requiredDeckY'] = required(c)
        c['passed'] = c['adoptedDeckY']>=c['requiredDeckY']-.015
    network = resolve_bridge_networks(unique, profiles, node_heights, constraints, options, stair_top_nodes)
    protected=[c for c in constraints if resolved_height(unique[c['upper']],profiles[c['upper']],c['station'],node_heights)>=required(c)-.015]
    def clearance_ok():
        return all(resolved_height(unique[c['upper']],profiles[c['upper']],c['station'],node_heights)>=required(c)-.015 for c in protected)
    assemblies=discover_deck_assemblies(unique,profiles,options['sampleMetres'],options['bodyMargin'])
    declared=declared_deck_assemblies(unique,profiles,deck_bindings,options['sampleMetres'],height_at)
    isolated=[a for a in declared if a['isolatedClearanceRepair']]
    assemblies += [a for a in declared if not a['isolatedClearanceRepair']]
    def fit(assemblies, editable=None):
        deck_constraints=[]
        for c in constraints:
            y=resolved_height(unique[c['upper']],profiles[c['upper']],c['station'],node_heights)
            needed=required(c)
            deck_constraints.append({**c,'adoptedDeckY':y,'requiredDeckY':needed,'passed':y>=needed-.015})
        def preserves_clearance():
            return all(resolved_height(unique[c['upper']],profiles[c['upper']],c['station'],node_heights)>=required(c)-.015
                       for c in deck_constraints if c['passed'])
        return resolve_deck_assemblies(unique,profiles,node_heights,deck_constraints,assemblies,
                                      options,resolved_height,preserves_clearance,stair_top_nodes,editable)

    ordinary=[a for a in assemblies if not a.get('heightControls')]
    controlled=[a for a in assemblies if a.get('heightControls')]
    before_deck_nodes=dict(node_heights) if controlled else None
    deck_links=fit(ordinary)
    if controlled:
        # Build the legacy problem on its own knots first. Otherwise adding
        # stations to one bridge can choose another equally optimal profile
        # on an independent bridge. Keep accepted legacy ribbons fixed.
        accepted={(a['sourceKey'],tuple(a['vehicleSourceKeys'])) for a in deck_links['applied']}
        fixed={k for a in ordinary if ('way/'+str(a['connector']),('way/'+str(a['host']),)) in accepted
               for k in [a['host'],*(m['road'] for m in a['members'])]}
        editable=deck_dependencies(unique,constraints,controlled)-fixed
        extra=fit(controlled,editable)
        for status in ('applied','rejected'):deck_links[status].extend(extra[status])
        for key in ('solver','lateralTolerance','maximumAddedGrade','longitudinalRule'):deck_links[key]=extra[key]
        deck_links['changedNativeNodes']=sum(n not in before_deck_nodes or abs(y-before_deck_nodes[n])>1e-7 for n,y in node_heights.items())
        deck_links['heightControlledWays']=['way/'+str(k) for k in sorted(editable)]
    stair_approaches=fit_area_stair_approaches(unique,profiles,node_heights,clearance_ok)
    for assembly in isolated:
        deck_links['applied'].append(fit_isolated_clearance(unique,profiles,node_heights,constraints,assembly,
                                                            options,resolved_height,required))
    component_evidence = []
    if list(component_adoptions[:len(legacy_adoptions)]) != list(legacy_adoptions):
        raise ValueError('Historical component adoptions differ from the frozen release')
    if component_adoptions or component_trials:
        from bridge_components import PASS_TOLERANCE, replay, solve_component

        def evaluate(fields, heights):
            result = []
            for c in constraints:
                k = c['upper']
                y = resolved_height(unique[k], fields[k], c['station'], heights)
                needed = required(c, fields, heights)
                result.append({**c, 'adoptedDeckY': y, 'requiredDeckY': needed,
                               'passed': y >= needed-PASS_TOLERANCE})
            return result

        frozen = evaluate(profiles, node_heights)
        bindings = installed_deck_assemblies(assemblies+isolated, deck_links)
        requests = [(request, True) for request in component_adoptions]
        requests.extend((request, False) for request in component_trials)
        for ordinal, (request, adopted) in enumerate(requests):
            historical = adopted and ordinal < len(legacy_adoptions)
            if not historical and request.get('gradeModel', 'ribbon') != 'ribbon':
                raise ValueError('New clearance components must use the ribbon grade model')

            native_stations = {}

            def baseline_height(k, s):
                road, p = unique[k], profiles[k]
                if k not in native_stations:
                    native_stations[k] = {round(d, 7): i for i, d in enumerate(p['cumulative'])}
                i = native_stations[k].get(s)
                if i is not None:
                    # A rounded station is a lookup key. At a native node
                    # retain the exact graph datum, including frozen anchors.
                    if p.get('deckProfile'):
                        return resolved_height(road, p, p['cumulative'][i], node_heights)
                    n = road['sourceNodes'][i][0]
                    return node_heights.get(n, p['original'][i] if road['bridge'] or tunnel(road) else p['dem'][i])
                y = resolved_height(road, p, s, node_heights)
                if road['bridge'] or tunnel(road):
                    return y
                point = road['worldLine'].interpolate(s)
                return height_at(point.x, point.y)+y-profile_height(p, s)

            current = evaluate(profiles, node_heights)
            # Reproduce legacy release profiles with their original solver.
            finished_ribbon = not historical or request.get('gradeModel', 'knots') == 'ribbon'
            result = solve_component(unique, profiles, node_heights, current, bindings,
                                     request, options, baseline_height, evaluate, roadbands,
                                     ribbon_stations=ribbon_stations if finished_ribbon else None,
                                     terrain_breaks=terrain_breaks, frozen_anchors=() if historical else frozen_anchors)
            if result.profiles is not None:
                merged = replay(frozen, evaluate(result.profiles, result.nodes))
                expected = set(request['targetIndices'])
                expected.update(i for record in component_evidence for i in record.get('recovered', []))
                if merged['regressed'] or set(merged['recovered']) != expected:
                    raise ValueError('Coupled clearance merge changed the frozen catalogue')
                profiles, node_heights = result.profiles, result.nodes
                result.evidence['recovered'] = sorted(request['targetIndices'])
            elif adopted:
                raise ValueError('Adopted clearance component failed replay: '+str(result.evidence))
            component_evidence.append(result.evidence)
    for c in constraints:
        c['priorDeckY'], c['priorRequiredDeckY'], c['priorPassed'] = c['adoptedDeckY'], c['requiredDeckY'], c['passed']
        c['adoptedDeckY'] = resolved_height(unique[c['upper']], profiles[c['upper']], c['station'], node_heights)
        c['requiredDeckY'] = required(c)
        c['passed'] = c['adoptedDeckY']>=c['requiredDeckY']-.015
        if c['priorPassed'] and not c['passed']:
            raise ValueError('Bridge network correction regressed a prior crossing: '+str(c))
    evidence = {'schemaVersion': 1, 'units': 'metres', 'method': 'source-layer-crossings-with-shared-native-node-ramp-continuity',
                'estimated': True, 'basis': 'Missing deck surveys: retain DEM endpoint baseline; minimum clearance and permitted added grade are reconstruction parameters, not measurements or regulatory certification.',
                'references': ['https://wiki.openstreetmap.org/wiki/Key:layer'], 'parameters': options,
                'bridgeCount': sum(r['bridge'] for r in unique.values()), 'iterations': iteration+1,
                'adjusted': [{'sourceKey': 'way/'+str(k), 'priorArch': options['archEstimate'], 'adoptedArch': p['arch'], 'length': p['length']} for k,p in profiles.items() if p['bridge'] and p['arch']>options['archEstimate']+.005],
                'network': network, 'deckLinks':deck_links, 'areaStairApproaches':stair_approaches, 'constraints': constraints, 'unresolved': [c for c in constraints if not c['passed']]}
    if component_evidence:
        evidence['coupledComponents'] = component_evidence
    return profiles, node_heights, evidence
