import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {filterPlacesForVisit,placeComponents,productionPlaces} from '../src/city-experience.mjs';

const records=JSON.parse(readFileSync(new URL('../data/pois.json',import.meta.url),'utf8')).records;

test('urban district filters preserve real geometry and exclude county production records',()=>{
  const d=(text,district)=>filterPlacesForVisit(records,text,district);
  assert.ok(d('都正街','芙蓉区').some(p=>p.id==='cs-prd-738ac9ea06'));
  assert.ok(d('都正街','天心区').some(p=>p.id==='cs-prd-738ac9ea06'));
  assert.equal(records.find(p=>p.id==='cs-prd-738ac9ea06').district,null);
  assert.deepEqual(records.find(p=>p.id==='cs-prd-738ac9ea06').districts,['芙蓉区','天心区']);
  const pendingGroup=records.find(p=>p.id==='cs-prd-edd95303a5');
  assert.equal(pendingGroup.productionScope.status,'scope-review');
  for(const district of ['芙蓉区','天心区'])assert.ok(pendingGroup.districts.includes(district));
  for(const district of ['芙蓉区','天心区','岳麓区','开福区','雨花区','望城区']){
    assert.deepEqual(new Set(d('',district).map(p=>p.id)),new Set(productionPlaces(records).filter(p=>p.district===district||p.districts?.includes(district)).map(p=>p.id)),district);
  }
  assert.ok(records.some(p=>p.productionScope?.status==='excluded-county'));
  assert.ok(productionPlaces(records).every(p=>p.productionScope?.status!=='excluded-county'));
  assert.ok(!productionPlaces(records).some(p=>p.id==='cs-museum-2025-0003'));
  assert.ok(productionPlaces(records).every(p=>['included-urban','included-components'].includes(p.productionScope.status)));
  assert.ok(!productionPlaces(records).some(p=>p.name.includes('靖港古镇')));
  assert.ok(productionPlaces(records).some(p=>p.name==='梅溪湖'));
});

test('groups expose actual components without assigning an invented route destination',()=>{
  const group=records.find(p=>p.id==='cs-a-2025-0006');
  assert.equal(group.world,null);
  assert.deepEqual(new Set(placeComponents(group,records).map(p=>p.id)),new Set(['cs-prd-7e7dbeef49','cs-prd-04272c9c79']));
  const pair=records.find(p=>p.id==='cs-prd-edd95303a5');
  assert.deepEqual(new Set(placeComponents(pair,records).map(p=>p.id)),new Set(['cs-a-2025-0241','cs-prd-884c9c0cc8']));
  assert.ok(filterPlacesForVisit(records,'云麓道宫').some(p=>p.id==='cs-prd-d54d76d804'));
});
