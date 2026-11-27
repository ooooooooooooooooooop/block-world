"""Fit native-evidenced complete deck sections with the existing HiGHS solver."""
from bridge_networks import correction_at


def installed_deck_assemblies(assemblies, evidence):
    """Expose only the fitted binding constraints to subsequent solvers."""
    fitted = {(r['sourceKey'], tuple(r['vehicleSourceKeys'])) for r in evidence['applied']}
    return [a for a in assemblies if ('way/'+str(a['connector']), ('way/'+str(a['host']),)) in fitted]


def component_deck_ties(assembly, roads, stations):
    """Tie new clearance knots to the same validated shared section."""
    host = assembly['host']
    line = roads[host]['worldLine']
    ties = list(assembly['ties'])
    for member in assembly['members']:
        way = member['road']
        if host not in stations and way not in stations:
            continue
        a, b = member['range']
        member_line = roads[way]['worldLine']

        def project(s):
            return line.project(member_line.interpolate(s))

        start, end = project(a), project(b)
        if abs(start-end) < 1e-7:
            continue
        for s in sorted(stations.get(way, ())):
            if a <= s <= b:
                ties.append((way, s, host, project(s)))
        for target in sorted(stations.get(host, ())):
            if not min(start, end) < target < max(start, end):
                continue
            lo, hi = a, b
            for _ in range(45):
                mid = (lo+hi)/2
                if (project(mid) < target) == (end > start):
                    lo = mid
                else:
                    hi = mid
            ties.append((way, (lo+hi)/2, host, target))
    return ties


def resolve_deck_assemblies(roads, profiles, node_heights, constraints, assemblies,
                            options, height, clearance_ok, stair_top_nodes=frozenset(), editable=None,
                            isolated=False):
    if not assemblies:
        return {'method':'native-complete-deck-assembly','applied':[],'rejected':[]}
    import numpy as np
    from scipy.optimize import linprog
    from scipy.sparse import coo_matrix
    structural=lambda r:r['bridge'] or r['tags'].get('tunnel') not in {None,'','no'}
    approaches={k for a in assemblies for k in a.get('approachWays',[])}
    members={k:r for k,r in roads.items() if (structural(r) or k in approaches) and (not isolated or k in editable)}
    if isolated:
        constraints=[c for c in constraints if c['upper'] in members or c['lower'] in members]
    stations={k:{round(s,7) for s in profiles[k]['cumulative']}
              | {round(s,7) for s,_ in profiles[k].get('networkCorrection',[])} for k in members}
    for c in constraints:
        if c['upper'] in members:stations[c['upper']].add(round(c['station'],7))
        if c['lower'] in members:stations[c['lower']].add(round(c['lowerStation'],7))
    for assembly in assemblies:
        for a,s,b,t in assembly['ties']:
            stations[a].add(round(s,7));stations[b].add(round(t,7))
        for control in assembly.get('heightControls',[]):
            stations[assembly['host']].add(round(control['station'],7))
    # Mirror every owner's physical breakpoint into each member, then tie
    # *every* source/clearance station directly to that single section. Merely
    # aligning a few samples leaves free vertices that can form lateral steps.
    for assembly in assemblies:
        owner=assembly['host'];owner_line=members[owner]['worldLine']
        owner_knots=sorted(stations[owner]);ties=list(assembly.get('nodeTies',[]))
        for member in assembly['members']:
            k=member['road'];a,b=member['range'];line=members[k]['worldLine']
            project=lambda s:owner_line.project(line.interpolate(s))
            sa,sb=project(a),project(b);forward=sb>sa
            for target in owner_knots:
                if not min(sa,sb)<target<max(sa,sb):continue
                lo,hi=a,b
                for _ in range(45):
                    mid=(lo+hi)/2
                    if (project(mid)<target)==forward:lo=mid
                    else:hi=mid
                stations[k].add(round((lo+hi)/2,7))
            for s in sorted(stations[k]):
                if a-1e-7<=s<=b+1e-7:
                    t=round(project(s),7);stations[owner].add(t);ties.append((k,s,owner,t))
        assembly['ties']=ties
    # Only declared bridge members may release a stair top; other native
    # anchors keep their previous behavior until their whole route is checked.
    anchors={n[0] for k,r in roads.items() if not structural(r) and k not in approaches for n in r['sourceNodes']
              if r['tags'].get('highway')!='steps' or n[0] not in stair_top_nodes}
    if isolated:
        # Even an omitted structural way may share an abutment. Do not hand
        # it a changed native node through the global node-height table.
        anchors.update(n[0] for k,r in roads.items() if k not in members for n in r['sourceNodes'])
    deck_nodes={n[0] for k,r in members.items() if k not in approaches for n in r['sourceNodes']}
    anchors.update(n[0] for k in approaches for n in (roads[k]['sourceNodes'][0],roads[k]['sourceNodes'][-1]) if n[0] not in deck_nodes)
    keys={};indices={};native={};adj=[];fixed=set();base=[]
    for k,r in members.items():
        source={round(s,7):n[0] for s,n in zip(profiles[k]['cumulative'],r['sourceNodes'])}
        for s in sorted(stations[k]):
            nid=source.get(s);key=('node',nid) if nid is not None else ('station',k,s)
            if key not in keys:
                keys[key]=len(adj);adj.append([]);base.append(height(r,profiles[k],s,node_heights))
            i=keys[key];indices[k,s]=i
            if nid is not None:native[nid]=i
            if nid in anchors or editable is not None and k not in editable:fixed.add(i)
        ss=sorted(stations[k])
        for a,b in zip(ss,ss[1:]):
            i,j=indices[k,a],indices[k,b];adj[i].append(j);adj[j].append(i)
    eligible=set();visited=set()
    for start in range(len(adj)):
        if start in visited:continue
        stack=[start];visited.add(start);component=[]
        while stack:
            i=stack.pop();component.append(i)
            for j in adj[i]:
                if j not in visited:visited.add(j);stack.append(j)
        if any(i in fixed for i in component):eligible.update(component)
    count=len(adj);tolerance=.015;rr=[];cc=[];vv=[];limits=[];accepted=[];rejected=[]
    def row(terms,limit):
        i=len(limits)
        for j,v in terms.items():
            if abs(v)>1e-12:rr.append(i);cc.append(j);vv.append(v)
        limits.append(limit)
    for i in range(count):
        row({i:1,count+i:-1},0);row({i:-1,count+i:-1},0)
    for k in members:
        ss=sorted(stations[k])
        for a,b in zip(ss,ss[1:]):
            i,j=indices[k,a],indices[k,b]
            # Bound finished slopes: cancelling an old kink can need a larger
            # gradient in the correction field itself.
            cap=max(options['maximumAddedGrade']*(b-a),abs(base[i]-base[j]))
            row({i:1,j:-1},cap-base[i]+base[j]);row({j:1,i:-1},cap-base[j]+base[i])
    def clearance_terms(c):
        terms={}
        if c['upper'] in members:terms[indices[c['upper'],round(c['station'],7)]]=-1
        if c['lower'] in members:
            lo=indices[c['lower'],round(c['lowerStation'],7)];terms[lo]=terms.get(lo,0)+1
        return terms
    for c in constraints:
        margin=c['adoptedDeckY']-c['requiredDeckY']
        # An isolated trial may spend surplus headroom, but cannot worsen an
        # existing deficit or consume the rounding tolerance of a prior pass.
        limit=max(0,margin)+tolerance-.001 if not isolated else max(0,margin)
        row(clearance_terms(c),limit)
    before_nodes=dict(node_heights);before_knots={k:profiles[k].get('networkCorrection') for k in members}
    before_fields={k:{s:correction_at(profiles[k],s) for s in stations[k]} for k in members}
    variable_bounds=[(0,0) if i in fixed or i not in eligible else (-options['maximumArch'],options['maximumArch']) for i in range(count)]+[(0,None)]*count
    objective=np.r_[np.zeros(count),np.ones(count)];solution=np.zeros(count);preferred={}
    def install(values):
        for k in members:
            if any(abs(values[indices[k,s]])>1e-7 for s in stations[k]):
                profiles[k]['networkCorrection']=[[s,before_fields[k][s]+float(values[indices[k,s]])] for s in sorted(stations[k])]
            elif before_knots[k] is None:profiles[k].pop('networkCorrection',None)
            else:profiles[k]['networkCorrection']=before_knots[k]
        node_heights.clear();node_heights.update(before_nodes)
        for nid,i in native.items():
            if nid in before_nodes or abs(values[i])>1e-7:
                node_heights[nid]=before_nodes.get(nid,base[i])+float(values[i])
    for assembly in assemblies:
        old_rows=len(limits);old_nnz=len(vv)
        offset=assembly.get('verticalOffset',0)
        for a,s,b,t in assembly['ties']:
            i,j=indices[a,round(s,7)],indices[b,round(t,7)]
            if i==j:continue
            row({i:1,j:-1},-base[i]+base[j]+offset);row({j:1,i:-1},-base[j]+base[i]-offset)
        controls=assembly.get('heightControls',[]);trial=preferred.copy()
        host=assembly['host']
        lower_ways=set(assembly.get('clearanceLowerWays',[]))
        owners={host,*(m['road'] for m in assembly['members'])}
        repair=[c for c in constraints if c['upper'] in owners and c['lower'] in lower_ways]
        if lower_ways-{c['lower'] for c in repair}:
            raise ValueError('Controlled lower road has no source crossing')
        for c in repair:
            row(clearance_terms(c),c['adoptedDeckY']-c['requiredDeckY'])
        for control in controls:
            i=indices[host,round(control['station'],7)]
            row({i:1},control['maximumY']-base[i]);row({i:-1},base[i]-control['minimumY'])
        if controls:
            # Use the source-backed estimates as a gentle reference between
            # abutments. Otherwise minimizing change to the old high arch
            # drives the solution back up immediately outside each control.
            owner_line=members[host]['worldLine'];length=round(profiles[host]['length'],7)
            reference=sorted([(0,base[indices[host,0]]),(length,base[indices[host,length]])]+
                             [(c['station'],(c['minimumY']+c['maximumY'])/2) for c in controls])
            distances,heights=zip(*reference)
            for k in {host,*(m['road'] for m in assembly['members'])}:
                line=members[k]['worldLine']
                for s in stations[k]:
                    i=indices[k,s];at=s if k==host else owner_line.project(line.interpolate(s))
                    trial[i]=float(np.interp(at,distances,heights))-base[i]
                    if approaches.intersection(assembly.get('approachWays',[])):
                        # A released abutment is an unknown in the reference
                        # section too. Referencing its old DEM height otherwise
                        # creates a descent immediately after the raised bank.
                        for endpoint,weight in (
                            (0,max(0,1-at/distances[1])),
                            (length,max(0,(at-distances[-2])/(length-distances[-2])))):
                            if weight<=0:continue
                            j=indices[host,endpoint]
                            rr.extend([2*i,2*i+1]);cc.extend([j,j]);vv.extend([-weight,weight])
        for i,target in trial.items():
            limits[2*i]=target;limits[2*i+1]=-target
        result=linprog(objective,A_ub=coo_matrix((vv,(rr,cc)),shape=(len(limits),2*count)).tocsr(),
                       b_ub=np.asarray(limits),bounds=variable_bounds,method='highs',options={'time_limit':60})
        reason=None if result.success else 'infeasible-or-bounded-solver-limit'
        candidate=result.x[:count] if result.success else solution
        if reason is None:
            install(candidate)
            if not clearance_ok():reason='protected-clearance'
        evidence={'sourceKey':'way/'+str(assembly['connector']),'parentSourceKey':'way/'+str(assembly['parent']),
                  'vehicleSourceKeys':['way/'+str(assembly['host'])],'nativeJoin':assembly['nativeJoin'],
                  'nativeTerminal':assembly['nativeTerminal'],'lateralTies':len(assembly['ties']),
                  'maximumRaise':float(max(candidate)),'maximumLowering':float(-min(candidate)),
                  'solverStatus':int(result.status),'estimated':True}
        if assembly.get('sourceBinding'):evidence['sourceBinding']=assembly['sourceBinding']
        if controls:evidence['heightControls']=controls
        if assembly.get('approachWays'):
            evidence['approachWays']=['way/'+str(k) for k in assembly['approachWays']]
        if assembly.get('approachWays') or isolated:
            evidence['clearanceRepairSamples']=len(repair)
        if isolated:
            evidence['isolatedClearanceRepair']=True
            evidence['editableWays']=['way/'+str(k) for k in sorted(editable)]
        if reason is None:solution=candidate;preferred=trial;accepted.append(evidence)
        else:
            del limits[old_rows:];del rr[old_nnz:];del cc[old_nnz:];del vv[old_nnz:]
            for i in trial:
                limits[2*i]=preferred.get(i,0);limits[2*i+1]=-preferred.get(i,0)
            install(solution);rejected.append({**evidence,'reason':reason,'solverMessage':result.message})
    return {'method':'native-complete-deck-assembly','solver':'scipy.optimize.linprog/HiGHS','estimated':True,
            'lateralTolerance':0,'maximumAddedGrade':options['maximumAddedGrade'],
            'longitudinalRule':'Finished grade bounded by the maximum of reconstruction grade limit and prior section grade',
            'changedNativeNodes':int(sum(abs(solution[i])>1e-7 for i in native.values())),
            'applied':accepted,'rejected':rejected}
