"""Attach source tenants to actual public-facing indoor walls.

Shop polygons identify the tenant; public/solid masks identify a visible front.
Never turn map drawing gaps into alleys or let a display pocket cut another shop.
"""
from pathlib import Path
from hashlib import sha256
from datetime import datetime, timezone
import argparse, json, math, sys, re
ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT/'.python-deps'))
from shapely import make_valid, set_precision
from shapely.geometry import Polygon, LineString, Point
from shapely.ops import unary_union, linemerge
from indoor_source import resolve_floor_sources, is_tenant_area
from source_registration import load_registration
parser=argparse.ArgumentParser()
parser.add_argument('--sources',default='data/authoring/indoor-network-r36')
parser.add_argument('--out',default='build/reports/indoor-retail')
parser.add_argument('--plan',default='src/wuyi-circulation-plan.mjs')
parser.add_argument('--output',default='src/wuyi-indoor-retail.mjs')
parser.add_argument('--registration',default='data/ifs-source-registration.json')
args=parser.parse_args();S=ROOT/args.sources;OUT=ROOT/args.out
load=lambda n:json.loads((S/n).read_text('utf-8'))
plan_path=ROOT/args.plan
plan=json.loads(plan_path.read_text('utf-8').split(' = ',1)[1].rstrip(';\n'))
labels=[f['level'] for f in plan['floors']]
owners=[h['hostId'] for h in plan['assemblyHosts'] if h['role']=='space-owner']
if owners!=[plan['buildingId']]:raise ValueError('Ambiguous indoor retail assembly owner')
# A display pocket belongs to its actual retail shell. Public shaft clearance
# propagates into intersecting towers; that does not grant a tenant permission
# to cut display rooms into those independently owned structural hosts.
owned_variants=[v for v in plan['variants'] if v.get('hostId',owners[0])==owners[0]]
if not owned_variants:raise ValueError('Missing indoor retail shell owner')
floors,version=resolve_floor_sources(load('official-building.json'),load('official-graph.json'),{k:load('official-areas-'+k+'.json') for k in labels},labels,project=58,building=115)
if version!=plan['mapVersion']:raise ValueError('Indoor plan and tenants have different map versions')
calibration_path=ROOT/args.registration
registration=load_registration(calibration_path)
registration.assert_source(58,115,version)
calibration=registration.report()
if plan.get('sourceRegistration',{}).get('sha256')!=registration.digest:
 raise ValueError('Indoor plan and tenants have different source registrations')
parent=Polygon(load('retail-shell-input.json')['polygon'])
inner=parent.buffer(-.7,join_style=2)
def parts(g,kind):
 if g.is_empty:return []
 if g.geom_type==kind:return [g]
 return [p for c in getattr(g,'geoms',[]) for p in parts(c,kind)]
def shape(a):return registration.geometry(make_valid(Polygon([tuple(map(float,p.split(','))) for p in a['Area'].split('|')])))
def record(p):
 ring=lambda r:[[round(x,3),round(z,3)] for x,z in list(r.coords)[:-1]]
 return dict(polygon=ring(p.exterior),holes=[ring(r) for r in p.interiors])
def profile(name):
 text=name.upper()
 if any(n in text for n in ['LONGINES','TIFFANY','CARTIER','BULGARI','IWC','ULYSSE','MOSER','PIAGET','珠宝','周大福','DR','AUDEMARS','ROLEX','BREITLING','TUDOR']):return 'accessories'
 if any(n in text for n in ['MONSTER','RAY-BAN']):return 'eyewear'
 if text=='APPLE':return 'electronics'
 return 'gallery'
# Only these specific L1 wall segments have an estimated open doorway.
OPEN_ENTRIES={f'ifs-indoor-l1-{area}-0' for area in (145552,145593,145595,145599,145600)}
fronts=[];cuts=[];counts={};excluded=[]
for index,level in enumerate(labels):
 public=unary_union([Polygon(r['polygon'],r['holes']) for f in plan['floors'] if f['level']==level for r in f['regions']])
 solid=unary_union([Polygon(r['polygon'],r.get('holes',[])) for v in owned_variants for r in v['cuts'][level]])
 level_fronts=[];pockets=[]
 source_shops=[a for a in floors[level]['areas'] if is_tenant_area(a) and a.get('ShopName','').strip()]
 tenant_shapes={a['id']:shape(a) for a in source_shops}
 for a in source_shops:
  if a.get('Code') not in {'shop','SHECHI'} or not a.get('ShopName','').strip():continue
  if not re.match(r'^L[1-4](?:[0-9]|-)',a.get('Name','')):
   excluded.append(dict(level=level,sourceAreaId=a['id'],unit=a['Name'],tenant=a['ShopName'],reason='Source label is not a leased retail-unit identity; hotel/tower markers and kiosks need their own model type'))
   continue
  tenant=tenant_shapes[a['id']];candidates=tenant.boundary.intersection(public.buffer(.004)).intersection(solid.boundary.buffer(.004)).intersection(inner)
  # Boolean noding may split a continuous front at every registration sample.
  # Join its connected chains before deriving display bays from their shape.
  candidates=linemerge(parts(candidates,'LineString'))
  made=[]
  for chain in parts(candidates,'LineString'):
   # Registration samples curved drawing edges at sub-bay intervals. Recover
   # continuous near-straight bays within 3mm before applying the kit's minimum
   # width; segment density must not decide whether a real tenant has a front.
   chain=chain.simplify(.003,preserve_topology=True)
   for start,end in zip(list(chain.coords),list(chain.coords)[1:]):
    dx,dz=end[0]-start[0],end[1]-start[1];length=math.hypot(dx,dz)
    if length<2+.14*2:continue
    tx,tz=dx/length,dz/length;nx,nz=-tz,tx;mid=[(start[0]+end[0])/2,(start[1]+end[1])/2]
    if tenant.contains(Point(mid[0]+nx*.1,mid[1]+nz*.1)):nx,nz=-nx,-nz
    if not all(public.covers(Point(start[0]+dx*t+nx*d,start[1]+dz*t+nz*d)) for t in [.2,.5,.8] for d in [.3,.8,1.35]):continue
    # Inset ends preserve piers and protect corners of curved/angled units.
    depth=1.25
    rectangle=None
    for inset in [.14,.22,.32,.5,.75,1,depth]:
     if length-2*inset<2:continue
     # The chord may differ from its curved lease edge by the simplification
     # tolerance. Place its face that far inside the tenant; the existing 8mm
     # cutting lip still reaches the actual wall and the exact lease test below
     # continues to reject an unsafe pocket or another tenant's interior.
     p=[start[0]+tx*inset-nx*.003,start[1]+tz*inset-nz*.003]
     q=[end[0]-tx*inset-nx*.003,end[1]-tz*inset-nz*.003]
     candidate=Polygon([[p[0]+nx*.008,p[1]+nz*.008],[q[0]+nx*.008,q[1]+nz*.008],[q[0]-nx*depth,q[1]-nz*depth],[p[0]-nx*depth,p[1]-nz*depth]])
     if candidate.difference(tenant.buffer(.009)).area<.00003:rectangle=candidate;break
    # A complete rectangular pocket is required by the runtime showcase kit.
    if rectangle is None:continue
    if not inner.buffer(.02).covers(rectangle):continue
    if rectangle.intersection(solid).area<rectangle.area*.9:continue
    if any(other['id']!=a['id'] and other.get('ShopID')!=a.get('ShopID') and rectangle.intersection(tenant_shapes[other['id']]).area>.03 for other in source_shops):continue
    uid=f'ifs-indoor-{level.lower()}-{a["id"]}-{len(made)}'
    f=dict(id=uid,level=level,nextLevel=labels[index+1] if index+1<len(labels) else 'L5',unit=a['Name'],tenant=a['ShopName'].strip(),
      sourceAreaId=a['id'],sourcePointId=a.get('PointID'),sourceShopId=a.get('ShopID'),
      start=p,end=q,nx=nx,nz=nz,depth=depth,pocket=record(rectangle),profile=profile(a['ShopName']),sign=False,
      dimensionsEstimated=True,identityBasis='Current ShopName; AreaName is legacy and is not consumed')
    if uid in OPEN_ENTRIES:
     if depth<1.25 or math.dist(p,q)<5:raise ValueError(f'Unsafe open entry: {uid}')
     f.update(openEntry=True,doorWidth=2.4)
    made.append(f);pockets.append(rectangle)
  if made:
   max(made,key=lambda f:math.dist(f['start'],f['end']))['sign']=True
   level_fronts.extend(made)
  else:excluded.append(dict(level=level,sourceAreaId=a['id'],unit=a['Name'],tenant=a['ShopName'],reason='No sufficiently long public-facing private wall with valid inward pocket; no forced facade placement'))
 fronts.extend(level_fronts);mask=unary_union(pockets)
 # Preserve the exact original polygon identity. Runtime can safely detect a
 # stale structural plan instead of applying a cut to the wrong shell variant.
 seen=set()
 for variant in owned_variants:
  for stage in [level]+(['L1Entry'] if level=='L1' else []):
   for r in variant['cuts'][stage]:
    key=json.dumps(r,separators=(',',':'))
    if key in seen:continue
    seen.add(key);original=Polygon(r['polygon'],r.get('holes',[]))
    if original.intersection(mask).area<.001:continue
    result=set_precision(original.difference(mask),.001,mode='valid_output')
    if not result.is_valid:raise ValueError('Invalid showcase pocket result')
    cuts.append(dict(level=level,sourcePolygon=r['polygon'],sourceHoles=r.get('holes',[]),regions=[record(p) for p in parts(result,'Polygon') if p.area>.001]))
 counts[level]=dict(tenants=len({f['sourceAreaId'] for f in level_fronts}),fronts=len(level_fronts),metres=sum(math.dist(f['start'],f['end']) for f in level_fronts),pocketM2=mask.area)
missing=OPEN_ENTRIES-{f['id'] for f in fronts}
if missing:raise ValueError(f'Missing open entries: {sorted(missing)}')
model=dict(id='ifs-indoor-retail-l1-l4',buildingId=plan['buildingId'],mapVersion=version,source=plan['source'],
 sourcePlanSha256=sha256(plan_path.read_bytes()).hexdigest(),calibration=calibration,
 appearanceReference='https://www.benoy.com/wp-content/uploads/2026/07/L3799_N48.jpg',
 appearanceBasis='Photo-informed neutral showcase construction; current tenant identity and plan position are source data. Exact private fit-outs are not surveyed.',
 finishOffset=plan['finishOffset'],headerFraction=.28,slabThickness=plan['slabThickness'],fronts=fronts,cuts=cuts)
dest=ROOT/args.output
dest.write_text('// Generated by scripts/compile_indoor_retail.py from validated source tenants and current structural plan.\nexport const IFS_INDOOR_RETAIL = '+json.dumps(model,ensure_ascii=False,separators=(',',':'))+';\n','utf-8')
receipt=dict(at=datetime.now(timezone.utc).isoformat(),passed=True,floors=counts,excluded=excluded,
 cutAssemblyHosts=owners,
 inputHashes={str(p.relative_to(ROOT)):sha256(p.read_bytes()).hexdigest() for p in [plan_path,calibration_path,S/'official-building.json',S/'official-graph.json',S/'retail-shell-input.json']+[S/('official-areas-'+k+'.json') for k in labels]},
 output=dict(path=str(dest.relative_to(ROOT)),sha256=sha256(dest.read_bytes()).hexdigest()),cuts=len(cuts))
(OUT/'retail-compilation.json').write_text(json.dumps(receipt,ensure_ascii=False,indent=2),'utf-8')
print(json.dumps({k:v for k,v in receipt.items() if k not in ['inputHashes','excluded']},ensure_ascii=True))
