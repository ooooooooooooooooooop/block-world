"""Discover native-evidenced shared-deck assemblies without changing heights."""
import math
from shapely.geometry import Point


WALKING={'footway','cycleway','path','steps','pedestrian','bridleway'}


def component_topology(roads, ways, constraints, assemblies, roadbands=None):
    """Discover dependencies inside an explicitly authorized editing boundary.

    Ways outside the boundary provide fixed junction heights. A geometric
    crossing alone never produces a native-node equality.
    """
    from collections import defaultdict

    missing = ways - roads.keys()
    if missing:
        return {'status': 'missing-source', 'ways': sorted(missing)}
    if roadbands is not None and ways - roadbands:
        return {'status': 'missing-roadband', 'ways': sorted(ways - roadbands)}
    incidence = defaultdict(list)
    for way, road in roads.items():
        for position, (node, *_) in enumerate(road['sourceNodes']):
            incidence[node].append((way, position))

    def junction(a, b):
        ka, ia = a
        kb, ib = b
        if ka == kb:
            return True
        ra, rb = roads[ka], roads[kb]
        def layer(r):
            tunnel = r['tags'].get('tunnel') not in {None, '', 'no'}
            return float(r['tags'].get('layer', 1 if r['bridge'] else -1 if tunnel else 0))
        if layer(ra) == layer(rb):
            return True
        a_end = ia in (0, len(ra['sourceNodes'])-1)
        b_end = ib in (0, len(rb['sourceNodes'])-1)
        # At a deck abutment the other way may continue through the node.
        # Two explicitly stratified interiors never form a junction.
        return ((a_end and b_end) or
                (a_end and 'layer' not in rb['tags']) or
                (b_end and 'layer' not in ra['tags']))

    neighbours = {way: set() for way in ways}
    joins = []
    anchors = []
    stratified = set()
    for node, entries in incidence.items():
        for i, a in enumerate(entries):
            for b in entries[i+1:]:
                if not ({a[0], b[0]} & ways):
                    continue
                if not junction(a, b):
                    stratified.add(node)
                    continue
                if {a[0], b[0]} <= ways:
                    joins.append((node, a, b))
                    neighbours[a[0]].add(b[0])
                    neighbours[b[0]].add(a[0])
                else:
                    anchors.append((node, a, b) if a[0] in ways else (node, b, a))
    for way in ways:
        road = roads[way]
        for i in (0, len(road['sourceNodes'])-1):
            node = road['sourceNodes'][i][0]
            if not any(other != (way, i) and junction((way, i), other)
                       for other in incidence[node]):
                anchors.append((node, (way, i), None))
    for a, b in [(c['upper'], c['lower']) for c in constraints] + [
            (a, b) for assembly in assemblies for a, _, b, _ in assembly['ties']]:
        if {a, b} <= ways:
            neighbours[a].add(b)
            neighbours[b].add(a)
    seen = set()
    pending = [min(ways)]
    while pending:
        way = pending.pop()
        if way not in seen:
            seen.add(way)
            pending.extend(neighbours[way] - seen)
    if seen != ways:
        return {'status': 'disconnected-source', 'ways': sorted(ways - seen)}
    return {'status': 'ready', 'joins': joins, 'anchors': anchors,
            'stratified': {node: incidence[node] for node in sorted(stratified)}}


def resolve_declared_deck_offsets(declarations, roads, section):
    """Resolve a side path against the owner's finished sidewalk, not its base.

    Match roadCrossSection's kerb treatment. Keeping the role in the source
    declaration means a later section-default change reaches every binding.
    """
    out=[]
    for raw in declarations:
        item=dict(raw);role=item.get('verticalOffsetRole')
        if role is None:out.append(item);continue
        if role!='owner-sidewalk-rise' or 'verticalOffsetMetres' in item or item.get('host') not in roads:
            raise ValueError('Invalid shared deck height role: '+str(item.get('id')))
        side=item.get('side');tags=roads[item['host']]['tags']
        if side not in {'left','right'}:raise ValueError('Sidewalk rise requires a side: '+str(item.get('id')))
        kerb=tags.get('sidewalk:'+side+':kerb',tags.get('sidewalk:both:kerb'))
        value=0 if kerb in {'flush','no'} else .03 if kerb=='lowered' else section.get('kerbRise')
        if not isinstance(value,(int,float)) or not math.isfinite(value) or not 0<=value<=.5:
            raise ValueError('Invalid sidewalk rise: '+str(item.get('id')))
        item['verticalOffsetMetres']=value;out.append(item)
    return out


def declared_deck_assemblies(roads, profiles, declarations, sample_metres=3, height_at=None):
    """Bind an evidenced side path only where it actually follows its host.

    A declaration is required because proximity and OSM layer by themselves
    cannot establish deck ownership. The resulting spans exclude a clamped
    projection beyond the host end, so an approach is free to descend to its
    own ground anchor. Nothing here invents a navigation edge.
    """
    out=[];seen=set()
    for declaration in declarations:
        if 'clearanceModel' in declaration:
            raise ValueError('Unvalidated bridge clearance model cannot be applied: '+str(declaration.get('id')))
        ident=declaration.get('id');host_id=declaration.get('host');members=declaration.get('members')
        distance=declaration.get('maxDistanceMetres');minimum=declaration.get('minimumOverlapMetres')
        side=declaration.get('side');sources=declaration.get('evidence')
        member_kind=declaration.get('memberKind','public-path');margin=declaration.get('ownerEndMarginMetres',0)
        offset=declaration.get('verticalOffsetMetres',0)
        parallel_sidewalks=member_kind=='parallel-sidewalks'
        single=member_kind in {'single-footbridge','single-bridge'}
        if (not ident or ident in seen or host_id not in roads or not isinstance(members,list) or
            (bool(members) or any(k in declaration for k in ('side','maxDistanceMetres','minimumOverlapMetres'))
             if single else not members or not isinstance(distance,(int,float)) or not math.isfinite(distance) or
             not 0<distance<=(24 if parallel_sidewalks else 12) or not isinstance(minimum,(int,float)) or
             not math.isfinite(minimum) or minimum<=0 or side not in {'left','right'}) or
            member_kind not in {'public-path','parallel-carriageway','parallel-sidewalks','single-footbridge','single-bridge'} or
            not isinstance(margin,(int,float)) or not math.isfinite(margin) or not 0<=margin<=100 or
            not isinstance(offset,(int,float)) or not math.isfinite(offset) or abs(offset)>.5 or
            not isinstance(sources,list) or not sources or
            any(not isinstance(url,str) or not url.startswith(('https://','http://')) for url in sources)):
            raise ValueError('Invalid source-backed bridge deck binding: '+str(ident))
        seen.add(ident);host=roads[host_id]
        def mapped_sidewalk(r):
            return (r['tags'].get('highway')=='footway' and r['tags'].get('footway')=='sidewalk'
                    and r['tags'].get('layer')=='1')
        walking_host=(mapped_sidewalk(host) and len(members)==1 if parallel_sidewalks else
                      host['tags'].get('highway')=='footway' and host['tags'].get('layer')=='1')
        # Fit a mapped carriageway or cycleway independently. Adjacent
        # carriageways need no lateral ties when each has its own approaches.
        highway=host['tags'].get('highway')
        eligible_host=(highway is not None and (highway not in WALKING or highway=='cycleway')
                       if member_kind=='single-bridge' else walking_host)
        if (not host['bridge'] or (not eligible_host or declaration.get('isolatedClearanceRepair') is not True or
                offset!=0 or margin!=0 if parallel_sidewalks or single else host['tags'].get('highway') in WALKING)):
            raise ValueError('Invalid declared bridge host: '+str(ident))
        if len(set(members))!=len(members) or any(k not in roads for k in members):
            raise ValueError('Declared bridge member is missing or duplicated: '+str(ident))
        # Multiple side segments must be linked by native source identity.
        connected=set(members[:1]);todo=set(members[1:])
        while todo:
            native={n[0] for k in connected for n in roads[k]['sourceNodes']}
            joined={k for k in todo if native.intersection(n[0] for n in roads[k]['sourceNodes'])}
            if not joined:raise ValueError('Declared side segments are not source-connected: '+str(ident))
            connected.update(joined);todo.difference_update(joined)
        owner=host['worldLine'];spans=[];ties=[];node_ties=[]
        graph_joins=declaration.get('graphJoins',[])
        if not isinstance(graph_joins,list):raise ValueError('Invalid declared graph contacts: '+str(ident))
        if member_kind!='public-path' and graph_joins:raise ValueError('Vehicle deck cannot declare a pedestrian contact: '+str(ident))
        for join in graph_joins:
            member_id=join.get('member');member_node=join.get('memberNode');host_node=join.get('hostNode')
            if member_id not in members:raise ValueError('Graph contact uses an undeclared member: '+str(ident))
            mr=roads[member_id];mi=[i for i,n in enumerate(mr['sourceNodes']) if n[0]==member_node];hi=[i for i,n in enumerate(host['sourceNodes']) if n[0]==host_node]
            if len(mi)!=1 or mi[0] not in (0,len(mr['sourceNodes'])-1) or len(hi)!=1:
                raise ValueError('Graph contact must use an endpoint and an owner native node: '+str(ident))
            ms=profiles[member_id]['cumulative'][mi[0]];hs=profiles[host_id]['cumulative'][hi[0]]
            if mr['worldLine'].interpolate(ms).distance(owner.interpolate(hs))>distance:
                raise ValueError('Graph contact exceeds the declared deck width: '+str(ident))
            node_ties.append((member_id,ms,host_id,hs))
        for k in members:
            r=roads[k];p=profiles[k];line=r['worldLine']
            is_path=r['tags'].get('highway') in WALKING
            if not r['bridge'] or member_kind=='public-path' and not is_path:
                raise ValueError('Declared bridge member is not a public bridge path: '+str(ident))
            if member_kind=='parallel-carriageway' and (is_path or not host['tags'].get('name') or r['tags'].get('name')!=host['tags']['name']):
                raise ValueError('Declared carriageway lacks matching bridge identity: '+str(ident))
            if parallel_sidewalks and (not mapped_sidewalk(r) or k==host_id):
                raise ValueError('Declared pedestrian peer is not a mapped bridge sidewalk: '+str(ident))
            count=max(1,math.ceil(p['length']/sample_metres))
            samples=sorted({*p['cumulative'],*[p['length']*j/count for j in range(count+1)]})
            ranges=[];active=[]
            for s in samples:
                q=line.interpolate(s);at=owner.project(q);nearest=owner.interpolate(at)
                lo=max(0,s-.5);hi=min(p['length'],s+.5)
                pa=owner.project(line.interpolate(lo));pb=owner.project(line.interpolate(hi))
                forward=hi-lo>1e-7 and abs(pb-pa)>=.85*(hi-lo)
                oa=owner.interpolate(max(0,at-.5));ob=owner.interpolate(min(owner.length,at+.5))
                signed=(ob.x-oa.x)*(q.y-nearest.y)-(ob.y-oa.y)*(q.x-nearest.x)
                correct_side=signed>=-1e-7 if side=='right' else signed<=1e-7
                accepted=q.distance(owner)<=distance and forward and correct_side and margin<=at<=owner.length-margin
                if accepted:
                    if active and s-active[-1]>sample_metres*1.6:ranges.append(active);active=[]
                    active.append(s)
                elif active:ranges.append(active);active=[]
            if active:ranges.append(active)
            valid=[seq for seq in ranges if seq[-1]-seq[0]>=minimum]
            if not valid:raise ValueError('Declared bridge member lacks bounded same-side overlap: '+str(ident)+'/'+str(k))
            for _,s,_,_ in [tie for tie in node_ties if tie[0]==k]:
                closest=min(valid,key=lambda seq:min(abs(seq[0]-s),abs(seq[-1]-s)))
                endpoint_distance=min(abs(closest[0]-s),abs(closest[-1]-s))
                if endpoint_distance>sample_metres*1.6:
                    raise ValueError('Graph contact is outside the supported shared span: '+str(ident))
                if endpoint_distance<1e-7:continue
                if abs(closest[0]-s)<abs(closest[-1]-s):closest.insert(0,s)
                else:closest.append(s)
            for seq in valid:
                spans.append({'road':k,'range':[seq[0],seq[-1]]})
                ties.extend((k,s,host_id,owner.project(line.interpolate(s))) for s in seq)
        ties.extend(node_ties)
        raw_controls=declaration.get('heightControls',[])
        if not isinstance(raw_controls,list):
            raise ValueError('Invalid bridge height controls: '+str(ident))
        height_controls=[]
        owner_spans=[]
        if raw_controls:
            for member in spans:
                line=roads[member['road']]['worldLine']
                owner_spans.append(sorted(owner.project(line.interpolate(s)) for s in member['range']))
        for control in raw_controls:
            if not isinstance(control,dict):
                raise ValueError('Invalid estimated bridge height control: '+str(ident))
            ground=control.get('ground');deck=control.get('deck')
            low=control.get('minimumRiseMetres');high=control.get('maximumRiseMetres')
            if (height_at is None or not control.get('basis') or
                any(not isinstance(p,list) or len(p)!=2 or any(not isinstance(v,(int,float)) or not math.isfinite(v) for v in p) for p in (ground,deck)) or
                any(not isinstance(v,(int,float)) or not math.isfinite(v) for v in (low,high)) or
                not 0<=low<high or math.dist(ground,deck)>50):
                raise ValueError('Invalid estimated bridge height control: '+str(ident))
            station=owner.project(Point(deck));floor=height_at(*ground)
            if (not isinstance(floor,(int,float)) or not math.isfinite(floor) or
                Point(deck).distance(owner)>distance or
                not any(a<=station<=b for a,b in owner_spans) or
                any(abs(station-c['station'])<1e-6 for c in height_controls)):
                raise ValueError('Bridge height control is outside its shared section: '+str(ident))
            height_controls.append({'station':station,'minimumY':floor+low,'maximumY':floor+high,
                                    'groundReference':{'point':ground,'y':floor},'basis':control['basis']})
        approaches=declaration.get('approachWays',[])
        clearance_lowers=declaration.get('clearanceLowerWays',[])
        isolated=declaration.get('isolatedClearanceRepair',False)
        deck_nodes={n[0] for k in [host_id,*members] for n in roads[k]['sourceNodes']}
        if (not isinstance(approaches,list) or len(set(approaches))!=len(approaches) or
            not isinstance(clearance_lowers,list) or len(set(clearance_lowers))!=len(clearance_lowers) or
            not isinstance(isolated,bool) or isolated and (not clearance_lowers or height_controls) or
            (approaches or clearance_lowers) and not (height_controls or isolated)):
            raise ValueError('Approach fit requires controlled deck evidence: '+str(ident))
        for k in approaches:
            r=roads.get(k)
            if (r is None or r['bridge'] or r['tags'].get('tunnel') not in {None,'','no'} or
                sum(n[0] in deck_nodes for n in (r['sourceNodes'][0],r['sourceNodes'][-1]))!=1 or
                any(n[0] in deck_nodes for n in r['sourceNodes'][1:-1])):
                raise ValueError('Approach must join one native deck endpoint: '+str(ident))
        if any(k not in roads or k in [host_id,*members,*approaches] for k in clearance_lowers):
            raise ValueError('Invalid controlled lower road: '+str(ident))
        connector=host_id if single else members[0]
        out.append({'connector':connector,'parent':connector,'host':host_id,
                    'nativeJoin':None,'nativeTerminal':None,'ties':ties,'members':spans,
                     'nodeTies':node_ties,'verticalOffset':offset,'heightControls':height_controls,
                     'approachWays':approaches,'clearanceLowerWays':clearance_lowers,'isolatedClearanceRepair':isolated,
                    'sourceBinding':{'id':ident,'memberKind':member_kind,'verticalOffsetMetres':offset,
                                     'verticalOffsetRole':declaration.get('verticalOffsetRole'), 'evidence':sources,'estimated':True,
                                     'basis':declaration.get('basis','source-backed side path ownership')}})
    return out


def discover_deck_assemblies(roads, profiles, sample_metres=3, margin=.6):
    """Native connector evidence admits a deck assembly, never proximity alone.

    Return lateral station ties, leaving all elevation changes to the shared
    bounded graph solver. Updating just the connector's terminal native node
    can otherwise pull a deep notch into its long vehicle host.
    """
    native={}
    for k,r in roads.items():
        if r['bridge']:
            for n in r['sourceNodes']:native.setdefault(n[0],set()).add(k)
    layer=lambda r:float(r['tags'].get('layer',1))
    out=[];seen=set()
    for k,r in roads.items():
        if not r['bridge'] or r['tags'].get('highway') not in WALKING:continue
        p=profiles[k]
        for end in [0,len(r['sourceNodes'])-1]:
            terminal=r['sourceNodes'][end][0]
            hosts=[h for h in native[terminal] if roads[h]['tags'].get('highway') not in WALKING and layer(roads[h])==layer(r)]
            for i,n in enumerate(r['sourceNodes']):
                if i==end:continue
                length=abs(p['cumulative'][end]-p['cumulative'][i])
                if length<1e-4:continue
                for parent_id in native[n[0]]-{k}:
                    parent=roads[parent_id];pp=profiles[parent_id]
                    if parent['tags'].get('highway') not in WALKING or layer(parent)!=layer(r) or pp['length']<4*length:continue
                    for host_id in hosts:
                        host=roads[host_id];reach=host['width']/2+parent['width']/2+r['width']/2+margin
                        a,b=sorted([p['cumulative'][end],p['cumulative'][i]])
                        count=max(1,math.ceil(length/sample_metres))
                        ds=sorted({a,b,*[a+(b-a)*j/count for j in range(count+1)]})
                        qs=[r['worldLine'].interpolate(d) for d in ds]
                        ss=[parent['worldLine'].project(q) for q in qs]
                        if max(q.distance(parent['worldLine']) for q in qs)>reach or abs(ss[-1]-ss[0])<length*.85:continue
                        owner_stations=[host['worldLine'].project(q) for q in qs]
                        if max(q.distance(host['worldLine']) for q in qs)>reach or abs(owner_stations[-1]-owner_stations[0])<length*.85:continue
                        key=(k,parent_id,host_id,a,b)
                        if key in seen:continue
                        seen.add(key)
                        ties=[(k,d,host_id,s) for d,s in zip(ds,owner_stations)]
                        # Restrict the lateral binding to genuine longitudinal
                        # overlap. Clamped projections past an owner's end do
                        # not flatten its neighbor's remaining approach.
                        count=max(1,math.ceil(pp['length']/sample_metres))
                        pd=sorted({*pp['cumulative'],*[pp['length']*j/count for j in range(count+1)]})
                        spans=[];span=[]
                        for d in pd:
                            q=parent['worldLine'].interpolate(d);s=host['worldLine'].project(q)
                            if q.distance(host['worldLine'])>reach:continue
                            lo=max(0,d-.5);hi=min(pp['length'],d+.5)
                            projected=[host['worldLine'].project(parent['worldLine'].interpolate(t)) for t in [lo,hi]]
                            if hi-lo>1e-7 and abs(projected[1]-projected[0])<.85*(hi-lo):continue
                            if span and d-span[-1]>sample_metres*1.6:
                                spans.append(span);span=[]
                            span.append(d)
                            ties.append((parent_id,d,host_id,s))
                        if span:spans.append(span)
                        if not any(t[0]==parent_id and t[2]==host_id for t in ties):continue
                        member_spans=[{'road':k,'range':[a,b]}]+[{'road':parent_id,'range':[s[0],s[-1]]} for s in spans if s[-1]-s[0]>1e-4]
                        out.append({'connector':k,'parent':parent_id,'host':host_id,'nativeJoin':n[0],'nativeTerminal':terminal,'ties':ties,'members':member_spans})
    return out
