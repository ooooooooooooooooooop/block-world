"""Coupled, source-wide LP for a bounded set of editable roadways."""
from collections import Counter
from dataclasses import dataclass
import math
from time import monotonic
from bridge_networks import correction_at

IDENTITY_FIELDS = ('upper', 'lower', 'x', 'z', 'station', 'lowerStation', 'clearance')
PASS_TOLERANCE = .015


def sample_keys(samples):
    occurrences = Counter()
    for sample in samples:
        identity = tuple(sample[field] for field in IDENTITY_FIELDS)
        yield (*identity, occurrences[identity])
        occurrences[identity] += 1


def replay(before, after):
    if list(sample_keys(before)) != list(sample_keys(after)):
        raise ValueError('Clearance sample identities or ordering changed')
    return {
        'preserved': sum(a['passed'] and b['passed'] for a, b in zip(before, after)),
        'recovered': [i for i, (a, b) in enumerate(zip(before, after)) if not a['passed'] and b['passed']],
        'regressed': [i for i, (a, b) in enumerate(zip(before, after)) if a['passed'] and not b['passed']],
    }


@dataclass
class ComponentResult:
    evidence: dict
    profiles: dict = None
    nodes: dict = None


def solve_component(roads, profiles, nodes, samples, assemblies, request, options,
                    baseline_height, evaluate, roadbands=None, time_limit=60):
    """Return a verified staged profile or a certificate, without mutating inputs.

    baseline_height(way, station) represents the frozen shipped surface.
    evaluate(staged_profiles, staged_nodes) replays the entire sample catalogue.
    """
    import numpy as np
    from scipy.optimize import linprog
    from scipy.sparse import coo_matrix, csr_matrix, vstack
    from bridge_deck_links import component_topology
    from bridge_assemblies import component_deck_ties

    ways = set(request['ways'])
    targets = set(request['targetIndices'])
    evidence = {'id': request['id'], 'ways': sorted(ways), 'targetIndices': sorted(targets)}

    def failure(status, **details):
        return ComponentResult({**evidence, 'status': status, **details})

    if not ways or not targets or any(type(i) is not int or i < 0 or i >= len(samples) for i in targets):
        return failure('invalid-target')
    if any(samples[i]['passed'] or not ({samples[i]['upper'], samples[i]['lower']} & ways) for i in targets):
        return failure('invalid-target')
    topology = component_topology(roads, ways, samples, assemblies, roadbands)
    if topology['status'] != 'ready':
        return failure(topology['status'], blockedWays=topology['ways'])
    target_ways = {samples[i][side] for i in targets for side in ('upper', 'lower')}
    if target_ways - roads.keys():
        return failure('missing-source', blockedWays=sorted(target_ways - roads.keys()))
    if roadbands is not None and target_ways - roadbands:
        return failure('missing-roadband', blockedWays=sorted(target_ways - roadbands))

    def station(s):
        return round(s, 7)

    attached = [(i, c) for i, c in enumerate(samples) if {c['upper'], c['lower']} & ways]
    stations = {k: {station(s) for s in profiles[k]['cumulative']}
                | {station(s) for field in ('networkCorrection', 'deckProfile')
                   for s, _ in profiles[k].get(field, [])} for k in sorted(ways)}
    for i, c in attached:
        for k, s in ((c['upper'], c['station']), (c['lower'], c['lowerStation'])):
            if k in ways:
                stations[k].add(station(s))
    ties, controls = [], []
    for assembly in assemblies:
        for a, s, b, t in component_deck_ties(assembly, roads, stations):
            if {a, b} & ways:
                ties.append((a, station(s), b, station(t), assembly.get('verticalOffset', 0)))
                for k, d in ((a, s), (b, t)):
                    if k in ways:
                        stations[k].add(station(d))
        k = assembly['host']
        if k in ways:
            for control in assembly.get('heightControls', []):
                s = station(control['station'])
                stations[k].add(s)
                controls.append((k, s, control))
    stations = {k: sorted(ss) for k, ss in stations.items()}
    keys = [(k, s) for k, ss in stations.items() for s in ss]
    index = {key: i for i, key in enumerate(keys)}
    base = [baseline_height(k, s) for k, s in keys]
    if not all(math.isfinite(y) for y in base):
        return failure('missing-roadband')
    rows, limits, labels = [], [], []

    def row(terms, limit, kind, **details):
        rows.append(terms)
        limits.append(float(limit))
        labels.append({'kind': kind, **details})

    def difference(a, b):
        terms = Counter()
        if a in index:
            terms[index[a]] += 1
        if b in index:
            terms[index[b]] -= 1
        return dict(terms)

    def height(key):
        return base[index[key]] if key in index else baseline_height(*key)

    def absolute_difference(a, b, low, high, kind, **details):
        terms = difference(a, b)
        prior = height(a) - height(b)
        row(terms, high-prior, kind, **details)
        row({i: -v for i, v in terms.items()}, prior-low, kind, **details)

    def native(ref):
        k, i = ref
        return k, station(profiles[k]['cumulative'][i])

    for node, a, b in topology['joins']:
        absolute_difference(native(a), native(b), 0, 0, 'shared-native-node', node=node, ways=[a[0], b[0]])
    for node, a, b in topology['anchors']:
        k, s = native(a)
        y = height(native(b)) if b else height((k, s))
        delta = y-height((k, s))
        i = index[k, s]
        row({i: 1}, delta, 'frozen-anchor', node=node, way=k, station=s, elevation=y)
        row({i: -1}, -delta, 'frozen-anchor', node=node, way=k, station=s, elevation=y)
    # The shipped navigation graph has one height per native ID. Where the
    # source model is stratified, pin each ribbon to its own prior elevation.
    for node, refs in topology['stratified'].items():
        for ref in refs:
            if ref[0] in ways:
                i = index[native(ref)]
                row({i: 1}, 0, 'native-graph-anchor', node=node, way=ref[0])
                row({i: -1}, 0, 'native-graph-anchor', node=node, way=ref[0])
    for a, s, b, t, offset in ties:
        absolute_difference((a, s), (b, t), offset, offset, 'deck-offset', ways=[a, b], stations=[s, t])
    for k, s, control in controls:
        y = height((k, s))
        row({index[k, s]: 1}, control['maximumY']-y, 'height-control', way=k, station=s)
        row({index[k, s]: -1}, y-control['minimumY'], 'height-control', way=k, station=s)
    added_grade = min(.12, options['maximumAddedGrade'])
    finished_grade = options.get('maximumFinishedGrade', added_grade)
    # A fitted ground ramp also follows the shipped terrain between solver knots.
    # A component can reserve grade for that terrain and centimetre export rounding.
    ground_grade = request.get('groundFinishedGrade', finished_grade)
    if not 0 < ground_grade <= finished_grade:
        return failure('invalid-ground-grade')
    kinks = []
    for k, ss in stations.items():
        tags = roads[k]['tags']
        grade = ground_grade if not roads[k]['bridge'] and tags.get('tunnel') in {None, '', 'no'} else finished_grade
        previous = None
        for a, b in zip(ss, ss[1:]):
            prior = height((k, b))-height((k, a))
            span = b-a
            cap = max(grade*span, abs(prior))
            cap = min(cap, prior+added_grade*span)
            floor = max(-max(grade*span, abs(prior)), prior-added_grade*span)
            absolute_difference((k, b), (k, a), floor, cap, 'slope-segment',
                                way=k, stations=[a, b], minimumRise=floor, maximumRise=cap)
            slope = {index[k, a]: -1/span, index[k, b]: 1/span}
            if previous:
                terms, previous_grade = previous
                kink = Counter(slope)
                kink.subtract(terms)
                kinks.append((dict(kink), prior/span-previous_grade))
            previous = slope, prior/span
    sample_ids = list(sample_keys(samples))
    target_rows = {}
    for i, c in attached:
        if not c['passed'] and i not in targets:
            continue
        a, b = (c['upper'], station(c['station'])), (c['lower'], station(c['lowerStation']))
        # For fixed ground use the exact crossing footprint height already
        # recorded in the catalogue. A movable lower uses its fitted ribbon.
        lower = height(b) if b in index else c['requiredDeckY'] - (
            c['clearance'] + options['deckDepth'] + options['numericMargin'])
        required = lower + c['clearance'] + options['deckDepth'] + options['numericMargin']
        tolerance = 0 if i in targets else PASS_TOLERANCE - 1e-8
        if i in targets:
            target_rows[len(rows)] = i
        row(difference(b, a), height(a)-required+tolerance, 'clearance',
            sampleIndex=i, duplicateOrdinal=sample_ids[i][-1], protected=i not in targets)
    count = len(keys)
    for i, (k, s) in enumerate(keys):
        for direction in (-1, 1):
            row({i: direction}, options['maximumArch'], 'elevation-limit', way=k, station=s)

    def matrix(terms, width):
        r, c, v = [], [], []
        for i, coefficients in enumerate(terms):
            for j, value in coefficients.items():
                if value:
                    r.append(i)
                    c.append(j)
                    v.append(value)
        return coo_matrix((v, (r, c)), shape=(len(terms), width)).tocsr()

    deadline = monotonic() + time_limit

    def run(objective, **kwargs):
        return linprog(objective, method='highs',
                       options={'time_limit': max(.001, deadline-monotonic()),
                                'primal_feasibility_tolerance': 1e-9}, **kwargs)

    hard = matrix(rows, count)
    feasible = run(np.zeros(count), A_ub=hard, b_ub=limits, bounds=(None, None))
    if feasible.status == 2:
        # Farkas witness: nonnegative row weights with Aᵀλ=0 and bᵀλ<0.
        # Normalize to a one-metre allowance across the weighted target rows
        # where possible, via the dual of a common clearance slack.
        relax = csr_matrix(([1.0]*len(target_rows), (list(target_rows), [0]*len(target_rows))),
                           shape=(len(rows), 1))
        from scipy.sparse import hstack
        elastic = run(np.r_[np.zeros(count), 1], A_ub=hstack([hard, -relax]),
                      b_ub=limits, bounds=[(None, None)]*count+[(0, None)])
        if elastic.success:
            weights = -elastic.ineqlin.marginals
            shortfall = float(elastic.x[-1])
        else:
            dual = run(limits, A_eq=vstack([hard.T, np.ones((1, len(rows)))]),
                       b_eq=np.r_[np.zeros(count), 1])
            if not dual.success or dual.fun >= 0:
                return failure('timeout' if 1 in (elastic.status, dual.status) else 'certificate-unavailable',
                               elasticStatus=int(elastic.status), witnessStatus=int(dual.status),
                               witnessObjective=dual.fun)
            weights = dual.x
            shortfall = None
        return failure('infeasible', obstruction={
            'minimumCommonClearanceShortfallMetres': shortfall,
            'weightedContradiction': float(-np.dot(weights, limits)),
            'rows': [{**label, 'weight': float(w), 'rhs': limit,
                      'terms': [[*keys[j], v] for j, v in terms.items() if v]}
                     for w, label, limit, terms in zip(weights, labels, limits, rows) if w > 1e-10],
        })
    if not feasible.success:
        return failure('timeout' if feasible.status == 1 else 'solver-error', message=feasible.message)

    objective = np.r_[np.zeros(count), np.ones(count), np.full(len(kinks), .25)]
    fit_rows = list(rows)
    fit_limits = list(limits)
    penalties = [({i: 1}, 0) for i in range(count)] + kinks
    for i, (terms, offset) in enumerate(penalties, count):
        for sign in (-1, 1):
            fit_rows.append({**{j: sign*v for j, v in terms.items()}, i: -1})
            fit_limits.append(-sign*offset)
    fitted = run(objective, A_ub=matrix(fit_rows, len(objective)), b_ub=fit_limits,
                 bounds=[(None, None)]*count+[(0, None)]*len(penalties))
    if not fitted.success:
        return failure('timeout' if fitted.status == 1 else 'solver-error', message=fitted.message)
    values = fitted.x[:count]
    if np.max(hard @ values - limits) > 1e-7:
        return failure('constraint-replay')
    staged_profiles, staged_nodes = dict(profiles), dict(nodes)
    ground_ramps = {}
    for k, ss in stations.items():
        if not any(abs(values[index[k, s]]) > 1e-8 for s in ss):
            continue
        p = staged_profiles[k] = dict(profiles[k])
        if roads[k]['bridge'] or roads[k]['tags'].get('tunnel') not in {None, '', 'no'}:
            p['deckProfile'] = [[s, height((k, s))+float(values[index[k, s]])] for s in ss]
        else:
            p.pop('deckProfile', None)
            knots = [[s, correction_at(profiles[k], s)+float(values[index[k, s]])] for s in ss]
            for knot in knots:
                if abs(knot[1]) < 1e-8:
                    knot[1] = 0.0
            p['networkCorrection'] = knots
            p['componentGroundSpans'] = ground_ramps[str(k)] = [
                [a, b] for (a, da), (b, db) in zip(knots, knots[1:]) if da or db
            ]
        for i, (node, *_) in enumerate(roads[k]['sourceNodes']):
            key = native((k, i))
            if abs(values[index[key]]) > 1e-8:
                staged_nodes[node] = height(key)+float(values[index[key]])
    after = evaluate(staged_profiles, staged_nodes)
    delta = replay(samples, after)
    if delta['regressed'] or set(delta['recovered']) != targets or any(
            after[i]['adoptedDeckY'] < after[i]['requiredDeckY']-1e-6 for i in targets):
        return failure('merged-replay', **delta)
    return ComponentResult({**evidence, 'status': 'verified-profile', **delta, 'groundRampSpans': ground_ramps,
                            'changedWays': sorted(k for k in ways if staged_profiles[k] is not profiles[k])},
                           staged_profiles, staged_nodes)
