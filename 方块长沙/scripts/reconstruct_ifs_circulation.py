"""Compile source public floors and named connectors, preserving source claims.

Uses captured public API data and the actual retail-shell assembler output.
All elevations are resolved at runtime by the shared named level schedule.
"""
from pathlib import Path
from datetime import datetime, timezone
from hashlib import sha256
import argparse, json, sys, math, heapq
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / '.python-deps'))
from shapely import make_valid, set_precision
from shapely.geometry import Polygon, LineString, Point
from shapely.ops import unary_union
from indoor_source import resolve_floor_sources, connector_access, is_tenant_area, is_unbound_facility
from indoor_boundaries import exposed_void_edges
from indoor_sections import compile_floor_section, compile_volume_stages, polygonal, compose_public_floor
from source_registration import load_registration

parser = argparse.ArgumentParser()
parser.add_argument('--sources', default='data/authoring/indoor-network-r36')
parser.add_argument('--input', required=True, help='Current retail-shell/assembly export from scripts/export_ifs_circulation_input.mjs')
parser.add_argument('--receipt', default=None)
parser.add_argument('--output', default='src/wuyi-circulation-plan.mjs')
parser.add_argument('--registration', default='data/ifs-source-registration.json')
args = parser.parse_args()
OUT = ROOT / args.sources
load = lambda name: json.loads((OUT / name).read_text('utf-8'))
LABELS = ['L1', 'L2', 'L3', 'L4']
TERMINAL_LEVEL = 'L5'
INDEX = {label: i for i, label in enumerate(LABELS)}
registration_path=ROOT/args.registration
registration=load_registration(registration_path)
def point(n):
    return registration.point([float(n['X']),float(n['Y'])])

def source_line(a,b):
    return registration.geometry(LineString([[float(n['X']),float(n['Y'])] for n in [a,b]]))
def polygons(g):
    if g.geom_type == 'Polygon': return [g] if g.area > .01 else []
    return [p for child in getattr(g, 'geoms', []) for p in polygons(child)]
def original(a):
    ps = [tuple(map(float, p.split(','))) for p in a['Area'].split('|')]
    return registration.geometry(make_valid(Polygon(ps))) if len(ps) >= 3 else Polygon()
def records(g, excluded=None):
    if excluded is not None:
        # Finished support meets raw, oblique tread ends. Independently snapping
        # that seam creates a real unsupported strip, not a display-only error.
        # Retain source Boolean vertices and the exact lease exclusion here.
        prepared=g.difference(excluded)
        ring=lambda r:[[x,z] for x,z in list(r.coords)[:-1]]
    else:
        prepared=set_precision(g.simplify(.006,preserve_topology=True),.001,mode='valid_output')
        ring=lambda r:[[round(x,4),round(z,4)] for x,z in list(r.coords)[:-1]]
    return [dict(polygon=ring(p.exterior), holes=[ring(r) for r in p.interiors]) for p in polygons(prepared)]

input_path=ROOT/args.input
inputs = json.loads(input_path.read_text('utf-8'))
parent = Polygon(inputs['polygon'])
source_labels = LABELS + [TERMINAL_LEVEL]
source_floors, map_version = resolve_floor_sources(load('official-building.json'), load('official-graph.json'),
    {label: load('official-areas-'+label+'.json') for label in source_labels},
    source_labels, project=58, building=115)
floors = {label: source_floors[label] for label in LABELS}
registration.assert_source(58,115,map_version)
nodes = {label: {p['PointID']: p for p in floors[label]['points']} for label in LABELS}
by_name = {}
for label in nodes:
    for n in nodes[label].values():
        if n.get('Code') == 'Escalator' and n.get('Name', '').strip():
            by_name.setdefault(n['Name'], {})[label] = n
stairs, shafts, rejected_connectors = [], [], []
landing = {label: [] for label in LABELS}
public_contacts = {label: [] for label in LABELS}
for name, pair in sorted(by_name.items()):
    if len(pair) != 2: continue
    lower, upper = sorted(pair, key=INDEX.get)
    a, b = point(pair[lower]), point(pair[upper])
    if not all(parent.covers(Point(p)) for p in [a,b]):
        rejected_connectors.append({'name':name,'reason':'Projected source endpoint lies outside the current architectural shell; alignment needs resolution',
            'endpoints':[dict(level=label,sourcePointId=pair[label]['PointID'],world=p,outsideMetres=parent.distance(Point(p))) for label,p in [(lower,a),(upper,b)]]})
        continue
    # The map icon is a schematic symbol. Width and tread dimensions are
    # authoring estimates; the endpoint identities/positions remain source data.
    width = 2.8
    access = connector_access(floors, [
        {'level': lower, 'sourcePointId': pair[lower]['PointID']},
        {'level': upper, 'sourcePointId': pair[upper]['PointID']}])
    shaft = LineString([a, b]).buffer(width/2+.18, cap_style=2)
    shafts.append({'shape': shaft, 'lower': INDEX[lower], 'upper': INDEX[upper], 'name': name})
    for label, p0, p1 in [(lower, a, b), (upper, b, a)]:
        length = math.dist(p0, p1); dx, dz = (p1[0]-p0[0])/length, (p1[1]-p0[1])/length
        patches = [LineString([[p0[0]-dx*1.8, p0[1]-dz*1.8],
                              [p0[0]+dx*1.5, p0[1]+dz*1.5]]).buffer(width/2, cap_style=2)]
        n=pair[label]
        for edge in n.get('Path',[]):
            approach=nodes[label].get(edge['ID'])
            if approach and not approach.get('Code'):
                patches.append(LineString([p0,point(approach)]).buffer(width/2,cap_style=2))
        landing[label].extend(patches)
        if access['publicNavigation']:
            named_drawing = unary_union([original(area) for area in floors[label]['areas']
                                         if area.get('Code') == 'Escalator' and area.get('Name') == name])
            public_contacts[label].append(unary_union(patches).intersection(named_drawing))
    stairs.append({'id': 'ifs-'+name.lower(), 'sourceName': name, 'kind': 'escalator',
        'from': {'x': a[0], 'z': a[1], 'level': lower, 'sourcePointId': pair[lower]['PointID']},
        'to': {'x': b[0], 'z': b[1], 'level': upper, 'sourcePointId': pair[upper]['PointID']},
        'width': width, 'landingLength': 1.4, 'maxRiser': .18,
        'dimensionsEstimated': True,
        'sourceAccess': access})
assert len(stairs)+len(rejected_connectors) == 25
public, openings, stage_masks, slab_masks, counts = {}, {}, {}, {}, {}
finished_openings = {}
floor_sections, section_bindings, tenant_masks = {}, [], {}
elevations = {p['id']:p['elevationMeters'] for p in inputs['levelSchedule']}
skin_interior=parent.buffer(-.3,join_style=2)
portals=[]
for label in LABELS:
    index = INDEX[label]
    source = floors[label]['areas']
    ground = unary_union([original(a) for a in source if a.get('Code') == 'ground'])
    blocked_areas = [a for a in source if a.get('Code') in
        {'shop', 'SHECHI', 'Engine room', 'Lifts', 'VIP', 'toilets', 'ServiceCenter', 'carport'}]
    blocked = unary_union([original(a) for a in blocked_areas])
    hard_occupied = unary_union([original(a) for a in blocked_areas if not is_unbound_facility(a)])
    facility_overlays = unary_union([original(a) for a in source if is_unbound_facility(a)]).difference(hard_occupied)
    openings[label] = unary_union([Polygon(r) for p in polygons(ground) for r in p.interiors]).intersection(parent)
    if label=='L1':
        envelope=unary_union([Polygon(p.exterior) for p in polygons(ground)])
        for pid,n in nodes[label].items():
            if n.get('Code'):continue
            for edge in n.get('Path',[]):
                other=nodes[label].get(edge['ID'])
                if not other or other.get('Code') or pid>=edge['ID']:continue
                a,b=point(n),point(other);line=LineString([a,b])
                if parent.covers(Point(a))==parent.covers(Point(b)):continue
                if envelope.covers(Point(a)) and envelope.covers(Point(b)):continue
                if line.intersection(blocked).length>.05:continue
                portals.append({'sourcePointIds':[pid,edge['ID']],'points':[a,b]})
    # Source graph entry approaches can sit outside the drawn floor envelope.
    # Extend those explicit public edges, never routes through mapped shops.
    approaches=[]
    for pid,n in nodes[label].items():
        if n.get('Code'): continue
        for edge in n.get('Path',[]):
            other=nodes[label].get(edge['ID'])
            if not other or other.get('Code') or pid>=edge['ID']: continue
            line=LineString([point(n),point(other)])
            if line.difference(ground).length>.1 and line.intersection(blocked).length<.05:
                approaches.append(line.buffer(1.4,cap_style=2))
    tenant_owned = unary_union([original(a) for a in source if is_tenant_area(a)])
    tenant_masks[label] = tenant_owned
    proposed_public = unary_union([ground.difference(blocked), *landing[label], *approaches])
    public[label] = compose_public_floor(ground.difference(blocked),
        [*landing[label], *approaches], tenant_owned).intersection(parent.buffer(3))
    tenant_overlap = proposed_public.intersection(parent.buffer(3)).intersection(tenant_owned).area
    # The photo-calibrated runtime storefront is the owner of its room. Map
    # projection residuals must not place a second public floor through it.
    elevation=next(p['elevationMeters'] for p in inputs['levelSchedule'] if p['id']==label)
    retail_rooms=unary_union([Polygon([r['start'],r['end'],r['backEnd'],r['backStart']])
        for r in inputs['frontages'] if r['record']['verticalSpan']['minHeightMeters']<=elevation<r['record']['verticalSpan']['maxHeightMeters']])
    overlap=public[label].intersection(retail_rooms).area
    public[label]=public[label].difference(retail_rooms.buffer(.012))
    # A two-storey connector cuts the intermediate slab too, but must not
    # remove a floor or wall on a level it never reaches.
    active_shafts = unary_union([s['shape'] for s in shafts if s['lower'] <= index < s['upper']])
    incoming_shafts = unary_union([s['shape'] for s in shafts if s['lower'] < index <= s['upper']])
    section=compile_floor_section(label,public[label],ground,blocked,openings[label],skin_interior,
        stairs,elevations,public_access=unary_union(public_contacts[label]),
        facility_overlays=facility_overlays,
        support_extent=parent.buffer(3) if index==0 else skin_interior,
        finish_offset=.1,slab_thickness=.22,clearance=2.4)
    floor_sections[label]=section
    section_bindings.extend(section['bindings'])
    finished_openings[label] = openings[label].difference(section['recovery'])
    slab_masks[label] = unary_union([finished_openings[label], section['void']]).intersection(skin_interior)
    stage_masks[label] = unary_union([public[label], openings[label], active_shafts, incoming_shafts]).intersection(skin_interior)
    counts[label] = {'publicSquareMetres': public[label].area,
        'tenantOwnershipPriority': True, 'authoredPublicRemovedFromTenantM2': tenant_overlap,
        'floorOpeningSquareMetres': openings[label].area, 'sourceAreas': len(source),
        'sourceGraphExteriorApproaches':len(approaches),'approachWidthEstimatedMetres':2.8,
        'projectedPublicFloorRemovedFromOwnedRetailM2':overlap,
        'identity':floors[label]['identity'],
        'activeConnectorNames':[s['name'] for s in shafts if s['lower'] <= index < s['upper']],
        'slabConnectorNames':[s['name'] for s in shafts if s['lower'] < index <= s['upper']],
        'restoredSourceFloorSquareMetres':section['restoredSquareMetres']}
    counts[label]['finishedSupportOutsideHostM2']=section['support'].difference(parent.buffer(3) if index==0 else skin_interior).area

# Keep every actual shell variant. Cuts are compiled horizontally; varying the
# named storey heights or terrain later changes intervals, never these plans.
variants = []
for v in [*inputs['volumes'],*inputs.get('assemblyMembers',[])]:
    shape = Polygon(v['polygon'], v.get('holes', []))
    cuts = {}
    portal_mask=unary_union([LineString(p['points']).buffer(1.4,cap_style=2) for p in portals])
    masks = {key: mask for label in LABELS for key, mask in [(label, stage_masks[label]), (label+'Slab', slab_masks[label])]}
    masks['L1Entry'] = unary_union([stage_masks['L1'], portal_mask])
    # The lower wing is enclosed below its authored L5 roof. Its final slab
    # restores the host footprint including original host holes. Source floor
    # holes below are not roof/skylight identities. L7 terraces stay separate.
    masks[TERMINAL_LEVEL+'Slab'] = Polygon()
    for key, mask in masks.items():
        result = shape.difference(mask)
        assert result.is_valid
        cuts[key] = records(result)
    variant={'sourcePolygon': v['polygon'], 'cuts': cuts}
    if v.get('holes'):variant['sourceHoles']=v['holes']
    if v.get('hostId'):variant.update(hostId=v['hostId'],sourceKey=v['sourceKey'])
    variants.append(variant)

route_points, route_stops, rejected_edges = [], [], {}
def waypoint(label, pid):
    p = point(nodes[label][pid])
    return dict(x=p[0], z=p[1], level=label, sourcePointId=pid)

def append_route(label, start, goal):
    queue, seen, trail = [(0, start, [])], set(), None
    while queue:
        distance, pid, path = heapq.heappop(queue)
        if pid in seen: continue
        seen.add(pid); path = path+[pid]
        if pid == goal: trail = path; break
        n = nodes[label][pid]
        for edge in n.get('Path', []):
            p = nodes[label].get(edge['ID'])
            if not p or p.get('Code') and p['PointID'] != goal: continue
            line = source_line(n,p)
            unsupported = line.difference(public[label].buffer(.035)).length
            if unsupported > .05:
                rejected_edges[(label, pid, p['PointID'])] = round(unsupported, 4)
                continue
            heapq.heappush(queue, (distance+line.length, p['PointID'], path))
    if trail is None:
        raise ValueError(f'No supported public source route: {label} {start} -> {goal}')
    for pid in trail:
        p = waypoint(label, pid)
        if not route_points or p != route_points[-1]: route_points.append(p)

street = '204962'
current, level = street, 'L1'
for name, target in [('SF24', 'L2'), ('SF25', 'L3'), ('SF12', 'L4')]:
    append_route(level, current, by_name[name][level]['PointID'])
    current, level = by_name[name][target]['PointID'], target
    route_points.append(waypoint(level, current))
    route_stops.append({'name':name+' upper landing', 'index':len(route_points)-1, 'level':level})
upper_approach = next(e['ID'] for e in nodes[level][current]['Path'] if not nodes[level][e['ID']].get('Code'))
append_route(level, current, upper_approach)
turnaround = len(route_points)-1
route_stops.append({'name':'L4 public corridor', 'index':turnaround, 'level':'L4'})
append_route('L4', upper_approach, by_name['SF12']['L4']['PointID'])
route_points.append(waypoint('L3', by_name['SF12']['L3']['PointID']))
append_route('L3', by_name['SF12']['L3']['PointID'], by_name['SF36']['L3']['PointID'])
route_points.append(waypoint('L1', by_name['SF36']['L1']['PointID']))
route_stops.append({'name':'SF36 two-storey lower landing', 'index':len(route_points)-1, 'level':'L1'})
append_route('L1', by_name['SF36']['L1']['PointID'], street)
unsupported = []
for a,b in zip(route_points, route_points[1:]):
    if a['level'] != b['level']: continue
    gap=LineString([[a['x'],a['z']],[b['x'],b['z']]]).difference(public[a['level']].buffer(.035)).length
    if gap>.05:unsupported.append({'a':a,'b':b,'metres':gap})
assert not unsupported, unsupported

# Keep one supported same-floor patrol per level, in addition to the connected
# multi-floor journey. A single three-person path would leave most floors empty.
runs, run = [], [route_points[0]]
for p in route_points[1:]:
    if p['level'] != run[-1]['level']:
        runs.append(run); run = [p]
    else:
        # The L4 visit reverses direction at its real corridor node.
        if len(run)>1 and p==run[-2]:
            runs.append(run);run=[run[-1],p]
        else:run.append(p)
runs.append(run)
patrols=[]
for label in LABELS:
    candidates=[run for run in runs if run[0]['level']==label and len(run)>1]
    best=max(candidates,key=lambda run:sum(math.dist([a['x'],a['z']],[b['x'],b['z']]) for a,b in zip(run,run[1:])))
    patrols.append({'id':'ifs-public-'+label.lower()+'-walk','width':2.2,'points':best})

# Patrols select activities, not the extent of the public navigation network.
# Retain every supported public source edge independently, including approaches
# to all accepted named stairs. Runtime full-body traces still decide usability.
navigation, rejected_navigation = [], []
stair_points = {s[end]['sourcePointId'] for s in stairs for end in ['from', 'to']}
for label in LABELS:
    seen = set()
    for pid, n in nodes[label].items():
        if n.get('Code') and pid not in stair_points: continue
        for edge in n.get('Path', []):
            other = nodes[label].get(edge['ID'])
            if not other or other.get('Code') and other['PointID'] not in stair_points: continue
            pair = tuple(sorted([pid, other['PointID']]))
            if pair in seen or pair[0] == pair[1]: continue
            seen.add(pair)
            line = source_line(n,other)
            unsupported = line.difference(public[label].buffer(.035)).length
            if unsupported > .05:
                rejected_navigation.append(dict(level=label, fromPointId=pid,
                    toPointId=other['PointID'], unsupportedMetres=round(unsupported, 4)))
                continue
            reciprocal = any(e['ID'] == pid for e in other.get('Path', []))
            navigation.append({'id':f'ifs-public-edge:{label}:{pair[0]}:{pair[1]}',
                'width':2.2, 'oneWay':not reciprocal,
                'points':[waypoint(label, pid), waypoint(label, other['PointID'])],
                'layoutPoints':[dict(x=x,z=z,level=label) for x,z in line.simplify(.003).coords],
                'sourcePointIds':[pid, other['PointID']], 'dimensionsEstimated':True})

# Exterior source edges cross support domains. Preserve their registered curve
# and original endpoints instead of requiring an L1 slab under the whole edge.
# The runtime will prove actual ground and owned-floor support for each body.
candidates=[]
seen=set()
for pid,a in nodes['L1'].items():
    if a.get('Code'):continue
    for edge in a.get('Path',[]):
        b=nodes['L1'].get(edge['ID'])
        if not b or b.get('Code'):continue
        pair=tuple(sorted([pid,b['PointID']]))
        if pair in seen or pair[0]==pair[1]:continue
        seen.add(pair)
        a,b=[nodes['L1'][key] for key in pair]
        line=source_line(a,b)
        if line.difference(parent).length<.05:continue
        if line.intersection(tenant_masks['L1']).length>.05:continue
        if line.intersection(parent).difference(public['L1'].buffer(.035)).length>.05:continue
        candidates.append(dict(pair=list(pair),line=line,a=a,b=b,
            id=f'ifs-public-approach:L1:{pair[0]}:{pair[1]}'))
# Keep complete source exterior chains, not only individual wall crossings.
# A source lift/shop node is never an implicit bridge to the public graph.
contacts={pid for edge in navigation if edge['points'][0]['level']=='L1' for pid in edge['sourcePointIds']}
reachable=set(contacts)
while True:
    expanded=reachable|{pid for c in candidates if any(p in reachable for p in c['pair']) for pid in c['pair']}
    if expanded==reachable:break
    reachable=expanded
candidates=[c for c in candidates if any(pid in reachable for pid in c['pair'])]
public_approaches=[]
for candidate in candidates:
    pair,line,a,b=[candidate[key] for key in ['pair','line','a','b']]
    curve=list(line.coords)
    points=[]
    for i,(x,z) in enumerate(curve):
        role='indoor' if parent.covers(Point(x,z)) else 'exterior'
        points.append(dict(x=x,z=z,level='L1' if role=='indoor' else 'ground',supportRole=role,
            **({'sourcePointId':pair[0]} if i==0 else {'sourcePointId':pair[1]} if i==len(curve)-1 else {})))
    joins=[]
    for index,pid in [(0,pair[0]),(1,pair[1])]:
        for edge in navigation:
            if edge['points'][0]['level']=='L1' and pid in edge['sourcePointIds']:
                joins.append(dict(id=f'{pid}:{edge["id"]}',sourcePointId=pid,targetRecord=edge['id'],
                    targetSourcePointId=pid,maxDistance=2.1))
        for other in candidates:
            if other is not candidate and pid in other['pair']:
                joins.append(dict(id=f'{pid}:{other["id"]}',sourcePointId=pid,targetRecord=other['id'],
                    targetSourcePointId=pid,maxDistance=2.1))
    if not joins:raise ValueError('Public approach has no supported indoor source contact')
    public_approaches.append(dict(id=f'ifs-public-approach:L1:{pair[0]}:{pair[1]}',width=2.2,
        sourcePointIds=pair,sourceEndpoints=[waypoint('L1',pid) for pid in pair],points=[points[0],points[-1]],layoutPoints=points,
        oneWay=not any(e['ID']==pair[0] for e in b.get('Path',[])),joins=joins,
        supportDomain=dict(kind='indoor-outdoor',level='L1',host=dict(polygon=inputs['polygon'],holes=[])),
        dimensionsEstimated=True))

floor_supports={label:floor_sections[label]['support'] for label in LABELS}
guards=[]
for label in LABELS:
    index=INDEX[label]
    level_shafts=[s['shape'] for s in shafts if s['lower'] <= index <= s['upper']]
    # Derive edges on the shared 1mm source grid. Mixed raw/snapped overlays
    # otherwise expose two sides of a numerical sliver as a real guard.
    lines=exposed_void_edges(polygonal(unary_union([openings[label],floor_sections[label]['void']])),
        polygonal(floor_supports[label]),unary_union(landing[label]).buffer(.3))
    for line in getattr(lines,'geoms',[lines]):
        if line.geom_type!='LineString': continue
        points=list(line.coords)
        for a,b in zip(points,points[1:]):
            segment=LineString([a,b])
            if segment.length>.15 and public[label].distance(segment.interpolate(.5,normalized=True))<.3:
                guards.append({'level':label,'a':list(a),'b':list(b)})
stages=compile_volume_stages(LABELS,TERMINAL_LEVEL,terminal_kind='closed',entry_height=3.4)
terminal={'level':TERMINAL_LEVEL,'kind':'closed','sourceFloor':source_floors[TERMINAL_LEVEL]['identity'],
    'basis':'Enclosed lower-wing host terminates at the authored L5 roof; architect section/roof photos corroborate closure. Preserve original host holes; lower-floor symbols do not infer full-height roof apertures. Higher L7 garden remains separate massing.',
    'references':['https://www.wongtung.com/cn/projects/changsha-international-finance-square-2/',
                  'https://www.benoy.com/projects/changsha-ifs'],
    'dimensionsEstimated':True,'openingsBasis':'Original source host holes; no new skylight outline inferred'}
model = {'id': 'ifs-public-l1-l4', 'buildingId': '527545435', 'name':'长沙IFS',
    'source': 'https://www.csifs.cn/cn/directory',
    'mapVersion': map_version,
    'sourceFloors':[dict(projectId=f['identity'][0],buildingId=f['identity'][1],name=f['identity'][2],floorId=f['identity'][3]) for f in floors.values()],
    'basis': 'Catalog/area/graph floor identity verified; official public graph and named connectors; shared source registration for points and rings. Inconsistent source edges excluded.',
    'dimensionsEstimated': True, 'metricElevationsVerified': False,
    'sourceCalibrationRmsMetres': registration.report()['rmsMetres'],
    'sourceRegistration': registration.report(),
    'finishOffset': .1, 'slabThickness': .22,
    'exteriorShell':{'thicknessMetres':.3,'portalWidthMetres':2.8,'portalHead':{'id':'L1','offset':3.4},'portals':portals,'dimensionsEstimated':True},
    'volumeStages':stages,
    'terminalBoundary':terminal,
    'assemblyHosts':[{'hostId':str(inputs['buildingId']),'role':'space-owner'},*[{'hostId':v['hostId'],'sourceKey':v['sourceKey'],'role':'intersecting-source-volume'} for v in inputs.get('assemblyMembers',[])]],
    'clearanceBasis':{'method':'Shared public/shaft/slab masks across source assembly hosts; named level intervals transformed from space-owner datum. Conservative stage extrusions, not a surveyed structural section.','dimensionsEstimated':True},
    'spaceOwnership':{'basis':'Source tenant footprints take precedence after authored public floor unions; actual flight clearance remains separate',
        'sourceVersion':map_version,'floors':[{'level':label,'sourceAreaIds':[a['id'] for a in floors[label]['areas'] if is_tenant_area(a)]} for label in LABELS]},
    'levelSections':{'basis':'Source public floor ownership plus current stepped-flight/slab vertical separation',
        'dimensionsEstimated':True,'clearanceMetres':2.4,'treadThicknessMetres':.16,
        'bindings':section_bindings,
        'restorations':[{'level':label,'regions':records(floor_sections[label]['recovery']),
            'squareMetres':floor_sections[label]['restoredSquareMetres']} for label in LABELS]},
    'floors': [dict(id='ifs-public-'+label.lower(), level=label,
                    regions=records(floor_supports[label], excluded=tenant_masks[label]),
                    openings=records(finished_openings[label])) for label in LABELS],
    'stairs': stairs, 'guards':guards, 'variants': variants, 'paths':patrols,
    'navigation':navigation,'approaches':public_approaches,
    'route': {'id': 'ifs-four-level-public-route', 'width': 2.2, 'points': route_points,
              'stops':route_stops,'turnaroundIndex':turnaround}}
dest = ROOT / args.output
dest.write_text('// Generated from official source data; edit scripts/reconstruct_ifs_circulation.py.\nexport const IFS_CIRCULATION = '+json.dumps(model, ensure_ascii=False, separators=(',', ':'))+';\n', encoding='utf-8')
receipt = {'at': datetime.now(timezone.utc).isoformat(), 'passed': True, 'floors': counts,
    'terminalBoundary':terminal,
    'stairs': len(stairs), 'exteriorPublicApproaches':portals,'routeSourcePointIds': [p['sourcePointId'] for p in route_points],
    'rejectedConnectors':rejected_connectors,
    'navigation':{'connections':len(navigation), 'publicApproaches':len(public_approaches), 'oneWay':sum(n['oneWay'] for n in navigation),
        'rejectedSourceEdges':rejected_navigation},
    'routeLengthMetres':sum(math.dist([a['x'],a['z']],[b['x'],b['z']]) for a,b in zip(route_points,route_points[1:])),
    'routeUnsupportedMetres':0,
    'rejectedSourceEdges':[dict(level=k[0],fromPointId=k[1],toPointId=k[2],unsupportedMetres=v) for k,v in rejected_edges.items()],
    'inputHashes': {name: sha256((OUT/name).read_bytes()).hexdigest() for name in
        ['official-building.json','official-graph.json']+['official-areas-'+label+'.json' for label in source_labels]},
    'assemblyInput':{'path':str(input_path.relative_to(ROOT)),'sha256':sha256(input_path.read_bytes()).hexdigest()},
    'registrationInput':{'path':args.registration,'sha256':registration.digest},
    'assemblyHosts':model['assemblyHosts'],
    'output': {'path': str(dest.relative_to(ROOT)), 'sha256': sha256(dest.read_bytes()).hexdigest()}}
(ROOT/args.receipt if args.receipt else OUT/'circulation-compilation.json').write_text(json.dumps(receipt, indent=2)+'\n', encoding='utf-8')
print(json.dumps(receipt, ensure_ascii=True))
