import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_PHOTO_FILTER,PHOTO_FILTERS,applyPhotoFilter,normalizePhotoFilter} from '../src/photo-filters.mjs';

function fixture(supported=true) {
  const draws=[],gradients=[];
  let allocations=0;
  const doc={createElement(){
    allocations++;
    const canvas={ownerDocument:doc};
    const context={
      filter:'none',
      drawImage(image){draws.push({canvas,image,tone:this.filter});},
      fillRect(){},
      getImageData(){return {data:[supported&&this.filter==='brightness(0)'?0:255,0,0,255]};},
      createRadialGradient(...geometry){
        const stops=[];
        gradients.push({geometry,stops,tone:this.filter});
        return {addColorStop:(...stop)=>stops.push(stop)};
      },
    };
    return Object.assign(canvas,{getContext:()=>context});
  }};
  return {source:{ownerDocument:doc,width:1920,height:1080},draws,gradients,get allocations(){return allocations;}};
}

test('原色与未知预设直接复用源画布，预设顺序与参数不可改写',()=>{
  const f=fixture();
  assert.deepEqual(PHOTO_FILTERS.find(p=>p.id===DEFAULT_PHOTO_FILTER),{id:'none',label:'原色',tone:'none',vignette:0});
  assert.deepEqual(PHOTO_FILTERS.map(p=>p.id),['none','changsha-film','xiangjiang-cool','misty-vintage','night-neon']);
  assert.ok(Object.isFrozen(PHOTO_FILTERS)&&PHOTO_FILTERS.every(Object.isFrozen));
  for(const id of ['none',undefined,'unknown','__proto__']){
    assert.equal(normalizePhotoFilter(id),'none');
    assert.equal(applyPhotoFilter(f.source,id),f.source);
  }
  assert.equal(f.allocations,0);
});

test('四套配方分别绘制等尺寸副本，暗角从 55% 半径线性加深到角落',()=>{
  const f=fixture();
  const recipes=[
    ['contrast(1.08) saturate(0.88) sepia(0.15)',.13],
    ['contrast(1.03) saturate(0.86) hue-rotate(12deg)',.10],
    ['brightness(1.06) contrast(0.88) saturate(0.74) sepia(0.21)',.09],
    ['brightness(1.05) contrast(1.10) saturate(1.13) sepia(0.12)',.12],
  ];
  for(const [index,preset] of PHOTO_FILTERS.slice(1).entries()){
    const result=applyPhotoFilter(f.source,preset.id);
    assert.notEqual(result,f.source);
    assert.deepEqual([result.width,result.height],[1920,1080]);
    assert.deepEqual(f.draws.at(-1),{canvas:result,image:f.source,tone:recipes[index][0]});
    const radius=Math.hypot(960,540);
    assert.deepEqual(f.gradients.at(-1),{
      geometry:[960,540,radius*.55,960,540,radius],
      stops:[[0,'rgba(0,0,0,0)'],[1,`rgba(0,0,0,${recipes[index][1]})`]],
      tone:'none',
    });
  }
  assert.equal(f.allocations,5);
});

test('无有效 Canvas2D 滤镜时只探测一次并回退, 即使浏览器允许设置 filter',()=>{
  const f=fixture(false);
  for(const preset of PHOTO_FILTERS.slice(1))assert.equal(applyPhotoFilter(f.source,preset.id),f.source);
  assert.equal(f.allocations,1);
  assert.equal(f.gradients.length,0);
});
