"""Coupled, source-wide LP for a bounded set of editable roadways."""
from bisect import bisect_right
from collections import Counter
from dataclasses import dataclass
import math
from time import monotonic
from bridge_networks import correction_at

IDENTITY_FIELDS = ('upper', 'lower', 'x', 'z', 'station', 'lowerStation', 'clearance')
PASS_TOLERANCE = .015
CERTIFICATE_TOLERANCE = 1e-7


def certificate_residual(matrix, limits, weights):
    """Check the full vector before serializing any witness rows."""
    import numpy as np

    if not len(weights) or not np.all(np.isfinite(weights)):
        return None
    residual = float(np.max(np.abs(matrix.T @ weights), initial=0))
    rhs = float(np.dot(limits, weights))
    minimum = float(np.min(weights))
    if minimum < 0 or not math.isfinite(rhs) or not residual <= CERTIFICATE_TOLERANCE or rhs >= 0:
        return None
    return dict(maximumColumnResidual=residual, minimumRowWeight=minimum, weightedRhs=rhs)


def conflict_spans(witness, baselines):
    """Project only a certified upper and lower bound on the same native rise."""
    slopes = [r for r in witness if r['kind'] in {'slope-segment', 'finished-ribbon-grade'}]
    others = [r for r in witness if r not in slopes]

    def combine(group):
        columns = {}
        for r in group:
            for way, station, coefficient in r['terms']:
                columns.setdefault((way, station), []).append(r['weight']*coefficient)
        coefficients = {key: math.fsum(values) for key, values in columns.items()}
        return ({k: v for k, v in coefficients.items() if abs(v) > CERTIFICATE_TOLERANCE},
                math.fsum(r['weight']*r['rhs'] for r in group))

    if not slopes:
        return [], 'no-witness-slope-rows'
    if len({(r['way'], r['direction']) for r in slopes}) != 1:
        return [], 'multiple-witness-ways-or-directions'
    upper, ub = combine(slopes)
    lower, lb = combine(others)
    if len(upper) != 2 or set(lower) != set(upper) or any(
            abs(upper[k]+lower[k]) > CERTIFICATE_TOLERANCE for k in upper):
        return [], 'witness-does-not-bound-a-single-rise'
    start, end = sorted(upper)
    way, direction = slopes[0]['way'], slopes[0]['direction']
    sign = 1 if direction == 'forward' else -1
    scale = sign*upper[end]
    if (start[0] != way or end[0] != way or scale <= CERTIFICATE_TOLERANCE or
            abs(upper[start]+upper[end]) > CERTIFICATE_TOLERANCE):
        return [], 'witness-does-not-bound-a-single-rise'

    # Ribbon rows can interpolate between distant LP columns. Use their
    # nonzero column intervals for continuity and retain the physical run in
    # each witness row.
    intervals = sorted((min(s for _, s, _ in r['terms']), max(s for _, s, _ in r['terms']))
                       for r in slopes if r['terms'])
    covered = start[1]
    for a, b in intervals:
        if a > covered + CERTIFICATE_TOLERANCE:
            return [], 'discontinuous-witness-columns'
        covered = max(covered, b)
    if covered < end[1]:
        return [], 'discontinuous-witness-columns'
    run = end[1]-start[1]
    prior = sign*(baselines[end]-baselines[start])
    required, allowed = prior-lb/scale, prior+ub/scale
    return [dict(wayId=way, startStation=start[1], endStation=end[1], direction=direction,
                 requiredRiseLowerBound=required, allowedRiseUpperBound=allowed,
                 requiredAverageGradeLowerBound=required/run, allowedAverageGradeUpperBound=allowed/run,
                 historicalFrozenAnchorIds=sorted({r['node'] for r in others
                                                  if r['kind'] == 'historical-frozen-anchor'}),
                 sampleIndices=sorted({r['sampleIndex'] for r in others if r['kind'] == 'clearance'}),
                 witnessRowIds=[r['rowId'] for r in witness])], None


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
                    baseline_height, evaluate, roadbands=None, time_limit=60,
                    ribbon_stations=None, terrain_breaks=None, frozen_anchors=()):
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
        labels.append({'rowId': len(rows)-1, 'kind': kind, **details})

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

    def slope_bounds(terms, low, high, a, b, ya, yb, kind, way, physical_stations):
        details = dict(way=way, stations=physical_stations,
                       actualRun=physical_stations[1]-physical_stations[0],
                       minimumRise=low, maximumRise=high,
                       elevationEndpoints=[a, b], baselineElevations=[ya, yb])
        rise = yb-ya
        row(terms, high-rise, kind, direction='forward', **details)
        row({j: -v for j, v in terms.items()}, rise-low, kind, direction='reverse', **details)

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
    locked = set()
    for k in stations:
        for i, (node, *_) in enumerate(roads[k]['sourceNodes']):
            if node not in frozen_anchors:
                continue
            key = native((k, i))
            j = index[key]
            locked.add(j)
            for sign in (1, -1):
                row({j: sign}, 0, 'historical-frozen-anchor',
                    node=node, way=k, station=key[1], elevation=base[j])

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
            slope_bounds(difference((k, b), (k, a)), floor, cap, a, b,
                         height((k, a)), height((k, b)), 'slope-segment', k, [a, b])
            slope = {index[k, a]: -1/span, index[k, b]: 1/span}
            if previous:
                terms, previous_grade = previous
                kink = Counter(slope)
                kink.subtract(terms)
                kinks.append((dict(kink), prior/span-previous_grade))
            previous = slope, prior/span
        if ribbon_stations is None:
            continue

        # The shipped ribbon contains display vertices between LP knots. Its
        # baseline chords (or ground triangles) determine the added grade.
        ground = not roads[k]['bridge'] and tags.get('tunnel') in {None, '', 'no'}
        display = set(ribbon_stations(roads[k]))
        baseline = sorted(display | {s for field in ('networkCorrection', 'deckProfile')
                                     for s, _ in profiles[k].get(field, [])})
        if not ground:
            exported_baseline = {round(s, 3): round(baseline_height(k, s), 2) for s in baseline}
            baseline = list(exported_baseline)
            baseline_y = list(exported_baseline.values())
        cuts = sorted(set(terrain_breaks(roads[k])) if ground and terrain_breaks else set(baseline))

        def shipped_height(s):
            if ground:
                return baseline_height(k, s)
            i = min(len(baseline)-2, max(0, bisect_right(baseline, s)-1))
            start, end = baseline[i:i+2]
            fraction = min(1, max(0, (s-start)/(end-start)))
            return baseline_y[i]*(1-fraction)+baseline_y[i+1]*fraction

        def ribbon_vertex(s):
            i = min(len(ss)-2, max(0, bisect_right(ss, s)-1))
            a, b = ss[i:i+2]
            fraction = min(1, max(0, (s-a)/(b-a)))
            weights = {index[k, a]: 1-fraction, index[k, b]: fraction}
            elevation = baseline_height(k, s) if ground else sum(base[j]*v for j, v in weights.items())
            return weights, elevation

        # An optional ground knot with zero correction on either side may
        # disappear from the export. Such intervals render on the terrain.
        exported = sorted({station(s) for s in display} | set(ss))
        for a, b in zip(exported, exported[1:]):
            if round(a, 3) == round(b, 3):
                continue
            start, end = (a, b) if ground else (round(a, 3), round(b, 3))
            span = round(b, 3)-round(a, 3)
            left, right = bisect_right(cuts, start), bisect_right(cuts, end)
            breaks = [start, *(s for s in cuts[left:right] if s < end), end]
            prior_grades = [(shipped_height(t)-shipped_height(s))/(t-s) for s,t in zip(breaks, breaks[1:])]
            # Centimetre export can shift the rise by 1 cm and shorten the
            # horizontal distance used for ground ramps by up to sqrt(2) cm.
            cap = max(0, grade*(min(span, b-a)-.01*math.sqrt(2) if ground else span)-.01)
            if not ground:
                # A pre-existing steep bridge chord may retain its grade, but
                # cannot transfer that exception to a gentler baseline chord.
                prior_grade = min(map(abs, prior_grades))
                if prior_grade > grade:
                    cap = prior_grade*span
            low = max(-cap, (max(prior_grades)-added_grade)*span)
            high = min(cap, (min(prior_grades)+added_grade)*span)
            wa, ya = ribbon_vertex(a)
            wb, yb = ribbon_vertex(b)
            if ground and not low-1e-8 <= yb-ya <= high+1e-8:
                # A ground interval whose unchanged triangles cannot be
                # replaced by a legal elevated chord must retain its surface.
                for weights in (wa, wb):
                    row(weights, 0, 'frozen-ground-triangles', way=k, stations=[start,end])
                    row({i:-v for i,v in weights.items()}, 0, 'frozen-ground-triangles', way=k, stations=[start,end])
                continue
            terms = Counter(wb)
            terms.subtract(wa)
            slope_bounds(dict(terms), low, high, a, b, ya, yb,
                         'finished-ribbon-grade', k, [start, end])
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
            upperWay=a[0], upperStation=a[1], lowerWay=b[0], lowerStation=b[1],
            requiredDeckY=required, lowerBaselineY=lower, upperBaselineY=height(a),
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
                return failure('certificate-timeout' if 1 in (elastic.status, dual.status) else 'certificate-unavailable',
                               elasticStatus=int(elastic.status), witnessStatus=int(dual.status),
                               witnessObjective=dual.fun)
            weights = dual.x
            shortfall = None
        residual = certificate_residual(hard, limits, weights)
        if residual is None:
            return failure('certificate-invalid')
        witness = [{**label, 'weight': float(w), 'rhs': limit,
                    'terms': [[*keys[j], v] for j, v in terms.items() if v]}
                   for w, label, limit, terms in zip(weights, labels, limits, rows) if w > 0]
        columns = {tuple(term[:2]) for record in witness for term in record['terms']}
        baselines = {key: base[index[key]] for key in sorted(columns)}
        spans, reason = conflict_spans(witness, baselines)
        return failure('infeasible', obstruction={
            'minimumCommonClearanceShortfallMetres': shortfall,
            'weightedContradiction': -residual['weightedRhs'],
            'residual': residual,
            'baselineColumns': [[*key, y] for key, y in baselines.items()],
            'rows': witness,
            'conflictSpans': spans,
            'conflictSpanReason': reason,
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
    for j in locked:
        values[j] = 0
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
    if any(staged_nodes.get(node) != nodes.get(node) for node in frozen_anchors):
        return failure('frozen-anchor-export')
    after = evaluate(staged_profiles, staged_nodes)
    delta = replay(samples, after)
    if delta['regressed'] or set(delta['recovered']) != targets or any(
            after[i]['adoptedDeckY'] < after[i]['requiredDeckY']-1e-6 for i in targets):
        return failure('merged-replay', **delta)
    return ComponentResult({**evidence, 'status': 'verified-profile', **delta, 'groundRampSpans': ground_ramps,
                            'changedWays': sorted(k for k in ways if staged_profiles[k] is not profiles[k])},
                           staged_profiles, staged_nodes)
