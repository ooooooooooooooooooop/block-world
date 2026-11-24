"""Simplified reference reconstruction; original official map images stay out of runtime.

Uses already captured public map evidence and the existing Shapely toolchain.
Official display depth/zero altitude never becomes an architectural height.
"""
from pathlib import Path
from hashlib import sha256
from datetime import datetime, timezone
import argparse,json,sys,math
ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT/'.python-deps'))
from shapely.geometry import Polygon,MultiPolygon,GeometryCollection,box
from shapely import make_valid
from shapely.ops import unary_union
from source_registration import load_registration

parser=argparse.ArgumentParser()
parser.add_argument('--receipt',default='build/reports/ifs-massing.json')
parser.add_argument('--output',default='src/wuyi-massing.mjs')
parser.add_argument('--registration',default='data/ifs-source-registration.json')
args=parser.parse_args()
registration_path=ROOT/args.registration
registration=load_registration(registration_path)

OUT=ROOT/'data/authoring/place-volumes-r31'
load=lambda p:json.loads(p.read_text('utf-8'))
def polygons(g):
 if isinstance(g,Polygon):return [g] if g.area>1e-6 else []
 return [p for child in getattr(g,'geoms',[]) for p in polygons(child)]
def areas(fid):return load(OUT/f'official-getAreaInfo-{fid}.json')['v'][0]['Building'][0]['Floor'][0]['Area']
def original(a):return make_valid(Polygon([tuple(map(float,p.split(','))) for p in a['Area'].split('|')]))
def serialize(poly):
 ring=lambda r:[[round(x,3),round(y,3)] for x,y in list(r.coords)[:-1]]
 return {'polygon':ring(poly.exterior),'holes':[ring(r) for r in poly.interiors]}

def point(p):return registration.point(p)
def world(g):return registration.geometry(g)
for fid in ['865','866']:
 registration.assert_source(58,115,load(OUT/f'official-getAreaInfo-{fid}.json')['mapVersion'])

source=next(b for b in load(ROOT/'data/chunks/-3_0.json')['buildings'] if str(b['id'])=='527545435')
parent=Polygon(source['polygon'],source.get('holes',[]));assert parent.is_valid
ground=next(a for a in areas('866') if a.get('Code')=='ground')
largest=max(polygons(original(ground)),key=lambda p:p.area)
# Only the outside envelope is reconstructed here. Ground-map interior loops
# describe floor openings, not evidence of full-height voids through the mall.
upper=world(Polygon(largest.exterior)).simplify(.8,preserve_topology=True).intersection(parent)
upper=unary_union(polygons(make_valid(upper)))
roof=areas('865');roof_rooms=[]
for a in roof:
 if a.get('Code') in {'Engine room','shop'} and a['id']!=149982:
  g=world(original(a)).simplify(.65,preserve_topology=True).intersection(upper)
  roof_rooms.extend(polygons(g))
rooms=unary_union(roof_rooms)
deck=upper.difference(rooms)
# SW dark exterior is visible in Benoy's completed photograph. Its exact
# transition, like all elevations below, is an explicit presentation estimate.
dark_corner=upper.intersection(box(-2830,481,-2772,550))
upper_pale=upper.difference(dark_corner)
upper_solids=[dict(id=f'upper-{kind}-{i}',material=material,**serialize(p))
 for kind,g,material in [('main',upper_pale,None),('southwest',dark_corner,'dark')]
 for i,p in enumerate(polygons(g))]
room_solids=[dict(id=f'roof-room-{i}',material='podiumStone',**serialize(p)) for i,p in enumerate(polygons(rooms)) if p.area>3]
plantings=[];planting_area_ids=[]
for a in roof:
 if a.get('Code')=='cao':
  planting_area_ids.append(a['id'])
  g=world(original(a)).simplify(.4,preserve_topology=True).intersection(deck)
  for i,p in enumerate(polygons(g)):
   if p.area>1:plantings.append(p)
# Map layers may overlap for display. Runtime surfaces share one elevation, so
# union these patches before triangulation rather than drawing coplanar grass.
plantings=[dict(id=f'lawn-{i}',**serialize(p)) for i,p in enumerate(polygons(unary_union(plantings)))]

vertical_anchors={'lowerWingTop':'L5','roofDeck':'L7','roofRoomsTop':'ROOF'}
layers=[[parent],polygons(upper),polygons(rooms)]
for ps in layers:
 assert all(p.is_valid and parent.buffer(.002).covers(p) for p in ps)
 for i,p in enumerate(ps):
  assert all(p.intersection(q).area<1e-6 for q in ps[i+1:])
assert .35<upper.area/parent.area<.9
assert all(deck.buffer(.002).covers(Polygon(p['polygon'],p['holes'])) for p in plantings)
meta={'source':'https://www.csifs.cn/cn/directory','mapVersion':load(OUT/'official-getAreaInfo-865.json')['mapVersion'],
 'floorPlanFiles':{'L1':'floor_20261001_QLNW3UbDDQ.svg','L5':'floor_20260715_F4DuWnShWQ.svg','L7':'floor_20260821_FN6slWJPVv.svg'},
 'photoSource':'https://www.benoy.com/projects/changsha-ifs',
 'basis':'Simplified original reference reconstruction, calibrated against source outline; not a measured architectural model. No official map texture or brand image embedded.',
 'dimensionsEstimated':True,'positionAccuracyProven':False,'sourceHeightMeters':60,'metricElevationsVerified':False,'referencePlantedAreaIds':planting_area_ids,
 'heightBasis':'Plan reconstruction references shared named levels L5/L7/ROOF in wuyi-levels.mjs; raw 60m is a retained source claim. Official zero altitude/display ThreeDDepth ignored.',
 'calibration':registration.report(),
 'roofAccess':'visual reconstruction only; no public roof route established'}
model={'buildingId':'527545435','reference':meta,'verticalAnchors':vertical_anchors,'upperSolids':upper_solids,'roofSolids':room_solids,
 'deck':[serialize(p) for p in polygons(deck)],'plantings':plantings}
text='// Generated simplified IFS reference reconstruction. Edit scripts/reconstruct_ifs_massing.py, then regenerate.\nexport const IFS_MASSING = '+json.dumps(model,ensure_ascii=False,separators=(',',':'))+';\n'
(ROOT/args.output).write_text(text,encoding='utf-8')
receipt={'at':datetime.now(timezone.utc).isoformat(),'passed':True,'reference':meta,'areasSquareMetres':{'source':parent.area,'upper':upper.area,'roofRooms':rooms.area,'openDeck':deck.area},
 'upperSolids':len(upper_solids),'roofSolids':len(room_solids),'plantings':len(plantings),'referencePlantedAreas':len(planting_area_ids),'originalGroundValid':Polygon([tuple(map(float,p.split(','))) for p in ground['Area'].split('|')]).is_valid,
 'sourcePreserved':True,'solidsValid':True,'noSharedIntervalOverlaps':True,'allWithinSource':True,
 'inputHashes':{name:sha256((OUT/name).read_bytes()).hexdigest() for name in ['official-GetMapBuildingInfo.json','official-getAreaInfo-865.json','official-getAreaInfo-866.json','official-getAreaInfo-873.json']},
 'registrationInput':{'path':args.registration,'sha256':registration.digest},
 'output':{'path':args.output,'sha256':sha256((ROOT/args.output).read_bytes()).hexdigest()}}
(ROOT/args.receipt).parent.mkdir(parents=True,exist_ok=True)
(ROOT/args.receipt).write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({k:v for k,v in receipt.items() if k in ['passed','areasSquareMetres','upperSolids','roofSolids','plantings']},ensure_ascii=False))
