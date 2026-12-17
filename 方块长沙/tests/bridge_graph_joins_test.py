import unittest
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
from bridge_graph_joins import declared_deck_graph_joins


class DeckGraphJoinsTests(unittest.TestCase):
    def setUp(self):
        self.binding={'id':'documented-side','host':1,'members':[2],'maxDistanceMetres':6.5,
                      'graphJoins':[{'member':2,'memberNode':20,'hostNode':10}]}
        self.roads={1:{'walkable':True,'sourceNodes':[[10,0,0],[11,1,0]]},
                    2:{'walkable':True,'sourceNodes':[[20,0,1],[21,1,1]]}}
        self.nodes={10:[10,0,12,0],20:[20,0,12.02,2.5]}
        self.accepted=[{'sourceBinding':{'id':'documented-side'}}]

    def test_explicit_accepted_contact_has_provenance_and_requires_runtime_trace(self):
        rows=declared_deck_graph_joins([self.binding],self.accepted,self.roads,self.nodes)
        self.assertEqual(rows[0][:2],[20,10]);self.assertEqual(rows[0][4]['sourceBinding'],'documented-side')
        self.assertEqual(rows[0][4]['physicalValidation'],'required-at-runtime')
        raised={**self.binding,'verticalOffsetMetres':.14}
        rows=declared_deck_graph_joins([raised],self.accepted,self.roads,{**self.nodes,20:[20,0,12.14,2.5]})
        self.assertAlmostEqual(rows[0][2],(2.5**2+.14**2)**.5)

    def test_rejects_unaccepted_wrong_identity_layer_distance_and_no_permission(self):
        with self.assertRaisesRegex(ValueError,'unaccepted'):declared_deck_graph_joins([self.binding],[],self.roads,self.nodes)
        with self.assertRaisesRegex(ValueError,'source nodes'):declared_deck_graph_joins([{**self.binding,'graphJoins':[{'member':2,'memberNode':21,'hostNode':20}]}],self.accepted,self.roads,self.nodes)
        with self.assertRaisesRegex(ValueError,'shared section'):declared_deck_graph_joins([self.binding],self.accepted,self.roads,{**self.nodes,20:[20,0,13,2.5]})
        with self.assertRaisesRegex(ValueError,'shared section'):declared_deck_graph_joins([self.binding],self.accepted,self.roads,{**self.nodes,20:[20,0,12,9]})
        with self.assertRaisesRegex(ValueError,'not open to walking'):declared_deck_graph_joins([self.binding],self.accepted,{**self.roads,1:{**self.roads[1],'walkable':False}},self.nodes)


if __name__=='__main__':unittest.main()
