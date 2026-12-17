import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
from environment_objects import compile_catalog,classify

class EnvironmentPipelineTest(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='changsha-environment-')
        self.addCleanup(self.temp.cleanup)
        self.path=Path(self.temp.name)
        self.boundary=self.path/'boundary.json'
        self.boundary.write_text(json.dumps({'type':'FeatureCollection','features':[{'type':'Feature','properties':{},'geometry':{'type':'Polygon','coordinates':[[[-.1,-.1],[.1,-.1],[.1,.1],[-.1,.1],[-.1,-.1]]]}}]}),'utf-8')
        self.pbf=self.path/'树木源.osm'
        nodes=[(-.001,.001,{'natural':'tree'}),(0,.001,{'amenity':'bench','backrest':'yes'}),(.001,.001,{'highway':'street_lamp'}),(.002,.001,{'tourism':'information','information':'guidepost','name':'North gate'}),(.003,.001,{'tourism':'information','information':'office'}),(1,1,{'natural':'tree'})]
        xml='<osm version="0.6">'
        for i,(lon,lat,tags) in enumerate(nodes,1):
            xml+=f'<node id="{i}" lon="{lon}" lat="{lat}" version="2" timestamp="2020-01-01T00:00:00Z">'+''.join(f'<tag k="{k}" v="{v}"/>' for k,v in tags.items())+'</node>'
        xml+='</osm>';self.pbf.write_text(xml,'utf-8')
        self.source=self.path/'source.json';self.source.write_text(json.dumps({'actualSha256':hashlib.sha256(self.pbf.read_bytes()).hexdigest(),'license':'ODbL-1.0'}),'utf-8')
        self.manifest={'origin':{'lon':0,'lat':0},'chunkSize':1024,'chunks':{'-1_0':'a','0_0':'b'},'productionScope':{'boundarySha256':hashlib.sha256(self.boundary.read_bytes()).hexdigest()}}
    def compile(self):
        return compile_catalog(self.manifest,self.boundary,self.pbf,self.source,lambda lon,lat:(lon*1000,lat*1000))
    def test_unicode_file_nodes_boundary_and_negative_chunk_ownership(self):
        c=self.compile();self.assertEqual(c['counts'],{'tree':1,'bench':1,'lamp':1,'guidepost':1});self.assertEqual(len(c['unresolved']),1)
        self.assertEqual(c['byChunk']['-1_0'],['node/1']);self.assertIn('node/2',c['byChunk']['0_0']);self.assertEqual(c['objects'][0]['x'],-1)
        self.assertIsNone(c['objects'][0]['source']['observedAt']);self.assertTrue(c['objects'][0]['source']['sourceEditedAt'].startswith('2020-01-01'))
        self.assertEqual(c['objects'][1]['tags']['backrest'],'yes');self.assertEqual(c['unresolved'][0]['tags']['information'],'office')
    def test_source_hash_mismatch_fails_closed(self):
        self.source.write_text('{"actualSha256":"wrong"}','utf-8')
        with self.assertRaisesRegex(ValueError,'PBF hash mismatch'): self.compile()
    def test_boundary_hash_mismatch_fails_closed(self):
        self.manifest['productionScope']['boundarySha256']='wrong'
        with self.assertRaisesRegex(ValueError,'boundary hash mismatch'): self.compile()
    def test_active_scope_conflict_is_not_reassigned_to_another_chunk(self):
        del self.manifest['chunks']['-1_0']
        with self.assertRaisesRegex(ValueError,'outside active chunk'): self.compile()
    def test_information_facilities_do_not_all_become_signs(self):
        for value in ['office','visitor_centre','board','yes','']:
            self.assertIsNone(classify({'tourism':'information','information':value}))
        self.assertEqual(classify({'tourism':'information','information':'guidepost'}),'guidepost')
        self.assertEqual(classify({'natural':'tree'}),'tree')

if __name__=='__main__': unittest.main()
