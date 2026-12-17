"""Recover source environment nodes without changing the existing city chunks."""
from __future__ import annotations
import argparse
import hashlib
import json
import math
from pathlib import Path
import sys
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.python-deps'))
import osmium
from shapely.geometry import Point,shape
from shapely.ops import unary_union

def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def classify(tags):
    if tags.get('natural')=='tree': return 'tree'
    if tags.get('amenity')=='bench': return 'bench'
    if tags.get('highway')=='street_lamp': return 'lamp'
    if tags.get('tourism')=='information' and tags.get('information')=='guidepost': return 'guidepost'
    return None

def compile_catalog(manifest,boundary_path,pbf_path,source_path,project):
    boundary_json=json.loads(Path(boundary_path).read_text('utf-8-sig'))
    boundary=unary_union([shape(f['geometry']) for f in boundary_json['features']])
    source=json.loads(Path(source_path).read_text('utf-8-sig'))
    pbf_hash=digest(pbf_path)
    if source.get('actualSha256',source.get('sha256'))!=pbf_hash: raise ValueError('Environment source PBF hash mismatch')
    if digest(boundary_path)!=manifest['productionScope']['boundarySha256']: raise ValueError('Environment boundary hash mismatch')
    rows=[];unresolved=[];chunks={};size=manifest['chunkSize']
    # Python handles Unicode paths; libosmium's Windows narrow-path reader does not.
    # FileBuffer also keeps this working when the pipeline is run outside ROOT.
    source_buffer=osmium.io.FileBuffer(Path(pbf_path).read_bytes(),Path(pbf_path).suffix.lstrip('.'))
    fp=osmium.FileProcessor(source_buffer,osmium.osm.NODE).with_filter(osmium.filter.TagFilter(
        ('natural','tree'),('amenity','bench'),('highway','street_lamp'),('tourism','information')))
    for node in fp:
        if not node.location.valid(): continue
        lon,lat=float(node.lon),float(node.lat)
        if not boundary.covers(Point(lon,lat)): continue
        tags=dict(node.tags);kind=classify(tags);x,z=project(lon,lat)
        key=f'{math.floor(x/size)}_{math.floor(z/size)}'
        record={'id':f'node/{node.id}','kind':kind,'x':x,'z':z,'chunkKey':key,'tags':tags,
                'source':{'state':'source-claim','url':f'https://www.openstreetmap.org/node/{node.id}',
                          'longitude':lon,'latitude':lat,'version':node.version,
                          'sourceEditedAt':node.timestamp.isoformat(),'observedAt':tags.get('check_date'),
                          'positionBasis':'OSM node position; not independent survey'}}
        if key not in manifest['chunks']: raise ValueError(f'Source point outside active chunk set: {record["id"]}')
        if not kind:
            record['reason']='information facility is not an identified sign; no substitute geometry'
            unresolved.append(record);continue
        rows.append(record);chunks.setdefault(key,[]).append(record['id'])
    rows.sort(key=lambda r:int(r['id'].split('/')[1]));unresolved.sort(key=lambda r:int(r['id'].split('/')[1]))
    counts={kind:sum(r['kind']==kind for r in rows) for kind in ['tree','bench','lamp','guidepost']}
    return {'schemaVersion':1,'units':'metres','axes':'+X east, +Z south, +Y up','origin':manifest['origin'],
            'source':source,'sourceSha256':pbf_hash,'boundarySha256':digest(boundary_path),
            'activeChunkKeys':sorted(manifest['chunks']),'objects':rows,'byChunk':chunks,'unresolved':unresolved,
            'counts':counts,'limits':['Node position/type are source claims; dimensions, appearance and missing directions are explicit estimates.',
            'OSM edit timestamps are not field observation dates. Unmapped objects are not evidence of absence.',
            'WorldCover procedural canopy representatives remain separate from individual mapped trees.']}

def write_catalog(data_dir,manifest_path,project,boundary_path=None):
    """Used by both staged CLI adoption and the existing urban production pipeline."""
    data_dir=Path(data_dir);manifest_path=Path(manifest_path);m=json.loads(manifest_path.read_text('utf-8-sig'))
    catalog=compile_catalog(m,boundary_path or ROOT/m['productionScope']['boundaryFile'],ROOT/'data/raw/hunan-latest.osm.pbf',ROOT/'data/raw/hunan-latest.osm.source.json',project)
    path=data_dir/'environment-objects.json';path.write_text(json.dumps(catalog,ensure_ascii=False,separators=(',',':')),'utf-8')
    m['environmentObjects']={'schemaVersion':1,'catalogFile':'data/environment-objects.json','catalogSha256':digest(path),
                             'sourceSha256':catalog['sourceSha256'],'boundarySha256':catalog['boundarySha256']}
    manifest_path.write_text(json.dumps(m,ensure_ascii=False,separators=(',',':')),'utf-8')
    return catalog

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output-dir',type=Path,required=True);args=parser.parse_args()
    out=args.output_dir.resolve()
    if not out.is_relative_to(ROOT.resolve()): raise ValueError('Output must stay in workspace')
    out.mkdir(parents=True,exist_ok=True)
    import shutil
    from prepare_data import to_world
    shutil.copy2(ROOT/'data/world-manifest.json',out/'world-manifest.json')
    catalog=write_catalog(out,out/'world-manifest.json',to_world)
    print(json.dumps({'counts':catalog['counts'],'unresolved':len(catalog['unresolved']),'chunks':len(catalog['byChunk'])}))
if __name__=='__main__': main()
