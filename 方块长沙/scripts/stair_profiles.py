"""Propagate a mapped elevated area's existing height into its approach stairs.

This fits only an already-connected approach. It does not determine the
elevated area's real elevation or alter independently shared source nodes.
"""
import math


def fit_area_stair_approaches(roads, profiles, node_heights, clearance_ok):
    owners = {}
    area_nodes = set()
    for key, road in roads.items():
        for node in road['sourceNodes']:
            owners.setdefault(node[0], set()).add(key)
        tags = road['tags']
        if road['bridge'] and tags.get('area') == 'yes' and tags.get('highway') in {'pedestrian', 'footway'}:
            area_nodes.update(node[0] for node in road['sourceNodes'])

    applied, rejected = [], []
    for key, road in roads.items():
        nodes = road['sourceNodes']
        tags = road['tags']
        if tags.get('highway') != 'steps' or road['bridge'] or tags.get('tunnel') not in {None, '', 'no'} or len(nodes) < 3:
            continue
        profile = profiles[key]
        ends = [i for i in (0, len(nodes)-1) if nodes[i][0] in area_nodes]
        if len(ends) != 1:
            continue
        top = ends[0]
        base = len(nodes)-1 if top == 0 else 0
        ids = [node[0] for node in nodes]
        reason = None
        if len(set(ids)) != len(ids) or not (owners.get(ids[base], set()) - {key}):
            reason = 'missing-independent-base'
        elif any(owners.get(node, set()) - {key} or node in node_heights for node in ids[1:-1]):
            reason = 'interior-source-node-is-shared'
        elif ids[base] in node_heights:
            reason = 'base-has-separate-structural-height'
        elif ids[top] not in node_heights or profile['length'] <= 0:
            reason = 'missing-area-height'
        elif any(b-a <= 1e-8 for a, b in zip(profile['cumulative'], profile['cumulative'][1:])):
            reason = 'zero-length-stair-segment'
        if reason:
            rejected.append({'sourceKey': f'way/{key}', 'reason': reason})
            continue
        delta = node_heights[ids[top]] - profile['dem'][top]
        # A negative delta would place an approach under the existing terrain;
        # it needs a separately evidenced cut or structural model instead.
        if delta <= .01:
            rejected.append({'sourceKey': f'way/{key}', 'reason': 'no-positive-height-to-propagate'})
            continue
        cum, length = profile['cumulative'], profile['length']
        candidate = [y + delta * (s/length if top else 1-s/length) for y, s in zip(profile['dem'], cum)]
        old = [node_heights.get(ids[i], profile['original'][i]) for i in range(len(ids))]
        grade = lambda values: max(abs(b-a)/(v-u) for a, b, u, v in zip(values, values[1:], cum, cum[1:]) if v-u > 1e-8)
        old_grade, new_grade = grade(old), grade(candidate)
        # Reject unstable or reversed transitions, including DEM spikes. This
        # is a quality check on the estimate, not a surveyed staircase grade.
        direction = 1 if candidate[-1] >= candidate[0] else -1
        if not all(math.isfinite(y) for y in candidate) or any(direction*(b-a) < -.02 for a, b in zip(candidate, candidate[1:])) or new_grade >= old_grade - 1e-6:
            rejected.append({'sourceKey': f'way/{key}', 'reason': 'no-monotone-grade-improvement'})
            continue
        for node, y in zip(ids[1:-1], candidate[1:-1]):
            node_heights[node] = y
        if not clearance_ok():
            for node in ids[1:-1]:
                node_heights.pop(node)
            rejected.append({'sourceKey': f'way/{key}', 'reason': 'would-regress-protected-clearance'})
            continue
        applied.append({'sourceKey': f'way/{key}', 'areaNode': ids[top], 'baseNode': ids[base],
                        'interiorNodes': ids[1:-1], 'endpointDelta': delta,
                        'priorMaximumGrade': old_grade, 'adoptedMaximumGrade': new_grade})
    return {'method': 'area-height-to-independent-stair-base', 'estimated': True,
            'basis': 'Existing area height and terrain are reconstruction estimates; source node identities and independently shared endpoints are preserved.',
            'applied': applied, 'rejected': rejected}
