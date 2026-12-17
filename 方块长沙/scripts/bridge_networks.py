"""Bounded elevation corrections across native bridge joins, not way ends.

This reconstructs missing heights; neither layer nor a source way boundary is
a height measurement. Ground joins remain fixed and already valid crossings
are hard constraints. Trial corrections are transactional.
"""
from bisect import bisect_right
import heapq
import math


def correction_at(profile, distance):
    knots = profile.get('networkCorrection')
    if not knots:
        return 0.0
    i = min(len(knots)-2, max(0, bisect_right([k[0] for k in knots], distance)-1))
    a, b = knots[i:i+2]
    t = min(1, max(0, (distance-a[0])/(b[0]-a[0]))) if b[0] > a[0] else 0
    return a[1]*(1-t)+b[1]*t


def resolve_bridge_networks(roads, profiles, node_heights, constraints, options, stair_top_nodes=frozenset()):
    # Navigation permission is independent of structural continuity. A covered
    # connector can join a bridge without touching terrain at either end.
    structural = lambda r:r['bridge'] or r['tags'].get('tunnel') not in {None,'','no'}
    bridges = {k:r for k,r in roads.items() if structural(r)}
    native = {}
    anchors = set()
    for k, r in roads.items():
        for i, n in enumerate(r['sourceNodes']):
            if structural(r):
                native.setdefault(n[0], []).append((k, profiles[k]['cumulative'][i]))
                node_heights.setdefault(n[0],profiles[k]['original'][i])
            elif r['tags'].get('highway')!='steps' or n[0] not in stair_top_nodes:
                # Release a stair top only for a declared structural assembly;
                # a separate ground-road join at that node still anchors it.
                anchors.add(n[0])
    # Canonical native identities, plus explicit stations along the same way.
    stations = {k:set(p['cumulative']) for k,p in profiles.items() if k in bridges}
    for c in constraints:
        stations[c['upper']].add(c['station'])
        if c['lower'] in bridges:
            stations[c['lower']].add(c['lowerStation'])
    nodes, keys, adj, fixed, owner = {}, {}, [], set(), []
    for k in bridges:
        source = {round(s,7):n[0] for s,n in zip(profiles[k]['cumulative'],bridges[k]['sourceNodes'])}
        for s in sorted(stations[k]):
            nid = source.get(round(s,7))
            key = ('node',nid) if nid is not None else ('station',k,s)
            if key not in keys:
                keys[key]=len(adj);adj.append([]);owner.append(set())
            i=keys[key];nodes[k,s]=i;owner[i].add(k)
            if nid in anchors:fixed.add(i)
        ss=sorted(stations[k])
        for a,b in zip(ss,ss[1:]):
            i,j=nodes[k,a],nodes[k,b];d=b-a
            adj[i].append((j,d));adj[j].append((i,d))
    component, eligible = {}, set()
    for start in range(len(adj)):
        if start in component:continue
        stack=[start];component[start]=start;members=[];ways=set();anchored=False
        while stack:
            i=stack.pop();members.append(i);ways.update(owner[i]);anchored |= i in fixed
            for j,_ in adj[i]:
                if j not in component:component[j]=start;stack.append(j)
        if anchored and len(ways)>1:eligible.update(members)
    lift=[0.0]*len(adj)
    grade=options['maximumAddedGrade'];ceiling=options['maximumArch']
    upper=[nodes[c['upper'],c['station']] for c in constraints]
    lower=[nodes.get((c['lower'],c['lowerStation'])) for c in constraints]
    deficits=[c['requiredDeckY']-c['adoptedDeckY'] for c in constraints]
    protected={i for i,c in enumerate(constraints) if c['passed']}
    attempted=[]

    def impose(values, index):
        target=upper[index];amount=deficits[index]+(values[lower[index]] if lower[index] is not None else 0)
        if amount <= values[target]+1e-7:return True
        if target not in eligible:return False
        queue=[(-amount,target)]
        while queue:
            negative,i=heapq.heappop(queue);h=-negative
            if h <= values[i]+1e-7:continue
            if i in fixed or h>ceiling+1e-7:return False
            values[i]=h
            for j,d in adj[i]:
                v=h-grade*d
                if v>values[j]+1e-7:heapq.heappush(queue,(-v,j))
        return True

    # Small feasible repairs first; impossible banks and self-crossing cycles
    # cannot poison independent bridge components or the existing valid city.
    candidates=sorted((i for i,c in enumerate(constraints) if not c['passed'] and upper[i] in eligible),key=lambda i:deficits[i])
    for i in candidates:
        if lift[upper[i]]-(lift[lower[i]] if lower[i] is not None else 0)>=deficits[i]-1e-7:continue
        trial=lift.copy();ok=impose(trial,i)
        if ok:
            for _ in range(options['maxIterations']):
                repairs=[j for j in protected if trial[upper[j]]-(trial[lower[j]] if lower[j] is not None else 0)<deficits[j]-.015+1e-7]
                if not repairs:break
                if not all(impose(trial,j) for j in repairs):ok=False;break
            else:ok=False
        attempted.append({'upper':constraints[i]['upper'],'lower':constraints[i]['lower'],'station':constraints[i]['station'],'accepted':ok})
        if ok:
            lift=trial
            protected.update(j for j in range(len(constraints)) if lift[upper[j]]-(lift[lower[j]] if lower[j] is not None else 0)>=deficits[j]-1e-7)
    changed=[]
    for k in bridges:
        knots=[[s,lift[nodes[k,s]]] for s in sorted(stations[k])]
        if max(v for _,v in knots)>1e-7:
            profiles[k]['networkCorrection']=knots
            changed.append({'sourceKey':'way/'+str(k),'maximumLift':max(v for _,v in knots),'knots':knots})
    # Update shared nodes only once; interpolation of the added field agrees
    # with every incident bridge and all untouched ground anchors.
    for nid,bindings in native.items():
        k,s=bindings[0]
        node_heights[nid]+=lift[nodes[k,s]]
    return {'method':'native-joined-bridge-lift-field','estimated':True,'fixedGroundJoins':len(fixed),
            'maximumCorrectionGrade':grade,'maximumLift':ceiling,'changed':changed,
            'attempts':attempted,'preservedPreviouslyPassed':len(protected.intersection(i for i,c in enumerate(constraints) if c['passed']))}
