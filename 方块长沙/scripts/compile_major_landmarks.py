"""Author the two missing museum exteriors in metres, from retained references.

The source footprint is kept; height/form adoptions are explicitly estimates.
One occupied-cell field supplies both the visible shell and physical solids.
Photos are references only and are not embedded or redistributed as textures.
"""
from pathlib import Path
import hashlib
import json
import math
import struct

import numpy as np
from compile_litematic import rectangles, collision_boxes

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'assets/models/landmarks'
EVIDENCE = ROOT / 'build/reports/major-landmarks'
CELL = .5
PALETTE = [
    ('limestone', '#b9b3a6'), ('stone-light', '#c2bdaf'),
    ('stone-joint', '#a6a294'), ('zinc-roof', '#a9aaa5'),
    ('glazing', '#354c4e'), ('frame', '#d1cfc1'),
    ('dark-reveal', '#434c49'), ('water', '#536f70'),
    ('paving', '#aaa79e'), ('paving-joint', '#8e9088'),
]


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def inside(x, z, polygon):
    result = np.zeros(np.broadcast_shapes(x.shape, z.shape), dtype=bool)
    for a, b in zip(polygon, polygon[1:] + polygon[:1]):
        if abs(b[1] - a[1]) < 1e-10:
            continue
        result ^= ((a[1] > z) != (b[1] > z)) & (x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0])
    return result


def hull(points):
    points = sorted(set(map(tuple, points)))
    def cross(a, b, c):
        return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
    lower, upper = [], []
    for collection, sequence in ((lower, points), (upper, reversed(points))):
        for p in sequence:
            while len(collection) >= 2 and cross(collection[-2], collection[-1], p) <= 0:
                collection.pop()
            collection.append(p)
    return lower[:-1] + upper[:-1]


class Model:
    def __init__(self, bounds):
        self.minimum = np.array([bounds[0], 0, bounds[2]], dtype=float)
        self.shape = (np.array([bounds[1]-bounds[0], bounds[4], bounds[3]-bounds[2]]) / CELL).astype(int)
        self.cells = np.zeros(self.shape, dtype=np.uint8)
        self.x = self.minimum[0] + (np.arange(self.shape[0]) + .5)[:, None] * CELL
        self.z = self.minimum[2] + (np.arange(self.shape[2]) + .5)[None, :] * CELL
        self.parts = [[] for _ in PALETTE]
        self.anchor = self.minimum + np.array([self.shape[0]*CELL/2, 0, self.shape[2]*CELL/2])

    def box(self, x0, y0, z0, x1, y1, z1, material):
        lo = np.rint((np.array([x0, y0, z0])-self.minimum)/CELL).astype(int)
        hi = np.rint((np.array([x1, y1, z1])-self.minimum)/CELL).astype(int)
        lo = np.maximum(lo, 0); hi = np.minimum(hi, self.shape)
        self.cells[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]] = material

    def quad(self, points, normal, material):
        self.parts[material-1].append((np.asarray(points)-self.anchor, normal))

    def paving(self, x0, z0, x1, z1):
        # Finish on the same graded ground; no raised unregistered slab.
        self.quad([[x0, .015, z0], [x0, .015, z1], [x1, .015, z1], [x1, .015, z0]], [0, 1, 0], 9)
        for x in np.arange(x0+4, x1, 4):
            self.quad([[x, .019, z0], [x, .019, z1], [x+.035, .019, z1], [x+.035, .019, z0]], [0, 1, 0], 10)
        for z in np.arange(z0+4, z1, 4):
            self.quad([[x0, .019, z], [x0, .019, z+.035], [x1, .019, z+.035], [x1, .019, z]], [0, 1, 0], 10)

    def shell(self):
        for axis in range(3):
            other = [a for a in range(3) if a != axis]
            empty = np.zeros(tuple(self.shape[a] for a in other), dtype=np.uint8)
            for plane in range(self.shape[axis]+1):
                before = np.take(self.cells, plane-1, axis=axis) if plane else empty
                after = np.take(self.cells, plane, axis=axis) if plane < self.shape[axis] else empty
                for sign, values, exposed in ((1, before, (before > 0) & (after == 0)), (-1, after, (after > 0) & (before == 0))):
                    for material in np.unique(values[exposed]):
                        for row, col, height, width in rectangles(exposed & (values == material)):
                            points = []
                            for du, dv in ((0, 0), (height, 0), (height, width), (0, width)):
                                p = np.zeros(3); p[axis] = plane; p[other[0]] = row+du; p[other[1]] = col+dv
                                points.append(p*CELL+self.minimum)
                            if np.cross(points[1]-points[0], points[2]-points[0])[axis]*sign < 0:
                                points = [points[i] for i in (0, 3, 2, 1)]
                            normal = [0, 0, 0]; normal[axis] = sign
                            self.quad(points, normal, int(material))

    def save(self, name, extras):
        self.shell()
        binary = bytearray(); views = []; accessors = []; primitives = []
        def add(array, kind):
            vi = len(views); views.append({'buffer': 0, 'byteOffset': len(binary), 'byteLength': array.nbytes}); binary.extend(array.tobytes())
            ai = len(accessors); a = {'bufferView': vi, 'componentType': 5125 if kind == 'SCALAR' else 5126, 'count': len(array), 'type': kind}
            if kind == 'VEC3': a.update(min=array.min(axis=0).tolist(), max=array.max(axis=0).tolist())
            accessors.append(a); return ai
        for mi, quads in enumerate(self.parts):
            if not quads: continue
            positions = np.asarray([p for q, _ in quads for p in q], dtype='<f4')
            normals = np.asarray([n for _, n in quads for _ in range(4)], dtype='<f4')
            index = np.asarray([j*4+i for j in range(len(quads)) for i in (0, 1, 2, 0, 2, 3)], dtype='<u4')
            primitives.append({'attributes': {'POSITION': add(positions, 'VEC3'), 'NORMAL': add(normals, 'VEC3')}, 'indices': add(index, 'SCALAR'), 'material': mi})
        def linear(c):
            n = c/255; return n/12.92 if n <= .04045 else ((n+.055)/1.055)**2.4
        materials = [{'name': n, 'pbrMetallicRoughness': {'baseColorFactor': [*[linear(int(h[i:i+2], 16)) for i in (1,3,5)], 1], 'roughnessFactor': .5 if n == 'glazing' else .88, 'metallicFactor': 0}} for n, h in PALETTE]
        doc = {'asset': {'version': '2.0', 'generator': 'Changsha source-footprint voxel authoring', 'extras': extras}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0}], 'meshes': [{'primitives': primitives}], 'materials': materials, 'buffers': [{'byteLength': len(binary)}], 'bufferViews': views, 'accessors': accessors}
        text = json.dumps(doc, ensure_ascii=False, separators=(',', ':')).encode(); text += b' '*(-len(text)%4)
        binary += b'\0'*(-len(binary)%4)
        (OUT/(name+'.glb')).write_bytes(struct.pack('<III', 0x46546c67, 2, 28+len(text)+len(binary))+struct.pack('<II', len(text), 0x4e4f534a)+text+struct.pack('<II', len(binary), 0x004e4942)+binary)
        solids = collision_boxes(self.cells > 0, CELL)
        # The solid field has the same centred XZ frame as the exported mesh.
        write_json(OUT/(name+'.collision.json'), {'schemaVersion': 1, 'units': 'metres', 'cell': CELL, 'boxes': solids})
        positions = np.concatenate([np.asarray(q) for ps in self.parts for q, _ in ps])
        minimum, maximum = positions.min(axis=0), positions.max(axis=0)
        if abs(minimum[0]+maximum[0]) > .0001 or abs(minimum[2]+maximum[2]) > .0001:
            raise ValueError('Authored asset bounds must preserve the bottom-centred compiler frame')
        return {'metres': (maximum-minimum).tolist(), 'triangles': sum(len(p)*2 for p in self.parts), 'colliderCount': len(solids), 'occupiedCells': int((self.cells>0).sum()), 'anchor': self.anchor.tolist()}


def compile_museum(kind):
    hunan = kind == 'hunan-museum'
    key, chunk = ('269856520', '-2_-2') if hunan else ('466202947', '-3_-5')
    source = next(b for b in json.loads((ROOT/f'data/chunks/{chunk}.json').read_text(encoding='utf-8'))['buildings'] if str(b['id']) == key)
    footprint = source['polygon'][:-1]
    # Hunan's public front faces Dongfeng Road to the west; Changsha's
    # southern public approach uses the native footprint, without a PCA turn.
    origin = [source['baseDatum']['x'], source['baseDatum']['z']]
    yaw = -math.pi/2 if hunan else 0
    c, s = math.cos(yaw), math.sin(yaw)
    local = [[c*(x-origin[0])-s*(z-origin[1]), s*(x-origin[0])+c*(z-origin[1])] for x,z in footprint]
    lo = np.floor(np.min(local, axis=0)/CELL)*CELL; hi = np.ceil(np.max(local, axis=0)/CELL)*CELL
    if hunan:
        bounds = [min(lo[0], -62), max(hi[0], 62), lo[1], 180, 38.5]
        # Symmetric X bounds guarantee the loader and physical field share a frame.
        bounds[0], bounds[1] = -max(abs(bounds[0]), abs(bounds[1])), max(abs(bounds[0]), abs(bounds[1]))
        court = [-55, 77, 55, 180]; observation = [0, 168]
    else:
        bounds = [min(lo[0], -50), max(hi[0], 50), lo[1], 126, 20]
        bounds[0], bounds[1] = -max(abs(bounds[0]), abs(bounds[1])), max(abs(bounds[0]), abs(bounds[1]))
        court = [-50, 75, 50, 126]; observation = [12, 117]
    m = Model(bounds); mask = inside(m.x, m.z, local)
    for iy in range(m.shape[1]):
        y = (iy+.5)*CELL
        if hunan:
            occupied = mask & (y < 22)
            colours = np.full(mask.shape, 1+(iy%6 == 0), dtype=np.uint8)
            # Wide three-part front: stone wings, continuous central glass hall.
            glass = (abs(m.x)<27) & (m.z>15) & (m.z<80)
            colours[np.broadcast_to(glass, mask.shape)] = 5
            occupied &= ~((abs(m.x)<5) & (m.z>60) & (y<5))
            occupied |= (abs(m.x)<22) & (abs(m.z-35)<44) & (y>=22) & (y<31)
            if y>=22: colours[:] = 5
            layer = m.cells[:,iy,:]; layer[occupied] = colours[occupied]
            # Quantized, shallow hipped metal canopy with a narrow central crown.
            inset = max(0, (y-30.5)/8)
            canopy = (abs(m.x)<(38-19*inset)) & (abs(m.z-38)<(50-19*inset))
            if 30.5<=y<38.5: layer[canopy] = 4
        else:
            roof = 16 + 4*np.clip((m.x-lo[0])/(hi[0]-lo[0]), 0, 1)
            scale = .83 + .17*np.clip((y-4)/9, 0, 1)
            occupied = inside(m.x/scale, m.z/scale, local) & (y<roof)
            colours = np.full(mask.shape, 1+(iy%7 == 0), dtype=np.uint8)
            colours[(np.broadcast_to((m.z>45), mask.shape)) & (y<12)] = 5
            occupied &= ~((m.x>-12) & (m.x<7) & (m.z>55) & (y<5))
            layer=m.cells[:,iy,:]; layer[occupied]=colours[occupied]
    if hunan:
        for x in (-19, 19):
            m.box(x-1,0,78,x+1,32,80,6)
            for y in (6,13,20,27): m.box(x-3,y,78,x+3,y+.5,80,6)
        for x in np.arange(-26,27,4): m.box(x,5,79.5,x+.5,25,80,7)
        for y in np.arange(5,25,2): m.box(-27,y,79.5,27,y+.5,80,7)
        m.box(-30,0,104,30,.5,145,8)
        # Actual reference has a pool and a central observation island. Retain
        # an open public bridge and side approaches, not one giant solid slab.
        m.box(-10,0,119,10,.5,136,0)
        m.box(-3,0,136,3,.5,145,0)
        m.paving(-10,119,10,136);m.paving(-3,136,3,145)
    else:
        # Faceted stone outer contour, deep glazed recess and regular mullions.
        for x in np.arange(-12,8,2): m.box(x,5,68,x+.5,14,68.5,7)
        m.box(-12,14,67,8,16,70,1)
        for x in (-12,7): m.box(x,0,67,x+.5,14,70,1)
    m.paving(*court)
    # A thin, continuous outer finish deliberately spans the author's complete
    # bounds. It is a ground finish, while only occupied cells collide.
    m.paving(bounds[0], bounds[2], bounds[1], bounds[3])
    official = 'https://whhlyt.hunan.gov.cn/whhlyt/news/mtjj/201711/t20171130_5421790.html' if hunan else 'https://whhlyt.hunan.gov.cn/whhlyt/Museum/202205/t20220527_24655309.html'
    photo = 'https://www.hunantoday.cn/news/xhn/201802/14553101.html' if hunan else official
    provenance = {'schemaVersion': 1, 'authoring': 'Self-authored from primary published photos and the existing source footprint; not an acquired exact model', 'sourceKey': 'way/'+key, 'sourceChunk': 'data/chunks/'+chunk+'.json', 'sourceFootprintSha256': hashlib.sha256(json.dumps(source['polygon'],separators=(',',':')).encode()).hexdigest(), 'references': [official, photo], 'voxelMetres': CELL, 'height': {'metres': 38.5 if hunan else 20, 'basis': 'Photographic form/proportion estimate; 38.5m published height claim, not independent measurement' if hunan else 'Existing OSM height tag 20m, not independent measurement', 'rawSourceHeightRetained': source['height']}, 'publicApproach': 'Primary photograph form; precise public finish, pool extent and ground datum are authored estimates', 'colour': 'Primary colour photo stone/glass/roof relationship, palette values estimated; no photographic texture', 'knownRemaining': ['Full interior and precise surveyed frontage/ground levels', 'All-direction proportion and material refinement against more recent imagery']}
    stats = m.save(kind, provenance); provenance.update(stats)
    write_json(OUT/(kind+'.provenance.json'), provenance)
    ax,_,az = stats['anchor']; wx=origin[0]+c*ax+s*az; wz=origin[1]-s*ax+c*az
    def shifted(p): return [p[0]-ax,p[1]-az]
    px,pz=observation
    site={'id':kind,'modelId':kind+'-exterior','objectId':'osm:way/'+key,'sourceKey':'way/'+key,'name':'湖南省博物馆' if hunan else '长沙博物馆','poiIds':['cs-a-2025-0023' if hunan else 'osm-way-466202947'],'x':wx,'z':wz,'yaw':yaw,'sourceFootprint':source['polygon'],'supportPolygon':[shifted(p) for p in [[bounds[0],bounds[2]],[bounds[1],bounds[2]],[bounds[1],bounds[3]],[bounds[0],bounds[3]]]],'ground':{'blend':16 if hunan else 3},'observation':{'x':origin[0]+c*px+s*pz,'z':origin[1]-s*px+c*pz,'source':photo,'basis':'Authored public forecourt observation; exact photo station unmeasured'},'source':{'url':official,'photos':photo,'representation':'self-authored source-footprint exterior','dimensionsEstimated':hunan,'provenance':'/assets/models/landmarks/'+kind+'.provenance.json'},'poseBasis':'Native OSM footprint in the existing world projection; Hunan west-facing entrance; authored component geometry, no axis stretch','replaces':{'buildings':['way/'+key],'pois':['cs-a-2025-0023' if hunan else 'osm-way-466202947']},'inspection':{'origin':origin,'yaw':yaw,'frameAnchor':[ax,az],'entryLocal':[0,80 if hunan else 68],'walkLocal':[[-42,165],[-42,95],[-20,90],[0,90],[0,70]] if hunan else [[-30,117],[-18,96],[0,94],[0,68]],'geometryBasis':'Footprint/source-bound exterior and approximate public approach; no claim of full place fidelity'}}
    approach_points = [('street-observation','observation',True,[[0,205],[0,168]]),('forecourt',None,False,[[0,168],[-42,168],[-42,95],[0,90]]),('entry','entrance',False,[[0,90],[0,70]])] if hunan else [('street-observation','observation',True,[[95,117],[12,117]]),('forecourt',None,False,[[12,117],[0,94]]),('entry','entrance',False,[[0,94],[0,68]])]
    site['approaches']=[{'id':pid,'role':role,'street':street,'width':4,'points':[shifted(p) for p in pts]} for pid,role,street,pts in approach_points]
    site['observation']['connectionId']=kind+':street-observation'
    site['assemblyVersion']='major-attractions-r115'
    definition={'id':site['modelId'],'url':'/assets/models/landmarks/'+kind+'.glb','sha256':digest(OUT/(kind+'.glb')),'unitsPerMetre':1,'metres':stats['metres'],'license':'Project-authored geometry and palette; primary photographs used only as visual references','source':site['source'],'collisionUrl':'/assets/models/landmarks/'+kind+'.collision.json'}
    return definition,site,stats


if __name__ == '__main__':
    EVIDENCE.mkdir(parents=True,exist_ok=True)
    catalog=json.loads((OUT/'catalog.json').read_text(encoding='utf-8'))
    ids={'hunan-museum-exterior','changsha-museum-exterior'}
    catalog['models']=[m for m in catalog['models'] if m['id'] not in ids]
    catalog['sites']=[s for s in catalog['sites'] if s['modelId'] not in ids]
    catalog['dependencies']=[d for d in catalog['dependencies'] if not d['path'].startswith(('hunan-museum.','changsha-museum.'))]
    results=[]
    for name in ('hunan-museum','changsha-museum'):
        definition,site,stats=compile_museum(name);catalog['models'].append(definition);catalog['sites'].append(site)
        for suffix in ('collision.json','provenance.json'):catalog['dependencies'].append({'path':name+'.'+suffix,'sha256':digest(OUT/(name+'.'+suffix))})
        results.append({'id':name,**stats});print(json.dumps(results[-1]),flush=True)
    catalog['version']='major-attractions-r115';write_json(OUT/'catalog.json',catalog);write_json(EVIDENCE/'compiled-models.json',results)
