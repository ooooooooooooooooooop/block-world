import test from 'node:test';
import assert from 'node:assert/strict';
import {imageMetrics} from '../scripts/lib/image-metrics.mjs';
function measure(sample,masks){
  const width=96,height=16,data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)data.set([...sample(x,y),255],4*(y*width+x));
  return imageMetrics({data,width,height},masks);
}
const gray=v=>[v,v,v];
test('Michelson, RMS and colourfulness match constant and two-level images',()=>{
  const neutral=measure(()=>gray(120));
  assert.equal(neutral.michelson,0);assert.ok(neutral.rms<1e-6);assert.equal(neutral.colorfulness,0);
  const split=measure(x=>gray(x<48?64:192),{lit:[.6,0,.9,1],shade:[.1,0,.4,1]});
  assert.ok(Math.abs(split.michelson-.5)<1e-6);assert.ok(Math.abs(split.rms-64/255)<1e-6);
  assert.ok(Math.abs(split.facadeLitShadeRatio-3)<1e-6);
  assert.ok(Math.abs(measure(()=>[255,0,0]).colorfulness-.3*Math.hypot(255,127.5))<1e-7);
});
test('high frequency energy and half-prominence highlight width',()=>{
  const grid=measure((x,y)=>gray((x+y)%2?32:192),{flat:[0,0,1,1]});
  assert.ok(grid.laplacianVariance>1 && grid.flatLaplacianVariance>1);
  assert.equal(measure(()=>gray(128)).laplacianVariance,0);
  assert.equal(measure(x=>gray(x===48?240:Math.abs(x-48)<=4?180:32)).highlightFwhmPx,9);
});
test('clipped luminance and channel saturation trigger fraud flags',()=>{
  assert.equal(measure(()=>gray(128)).clipping.flag,false);
  assert.equal(measure(x=>gray(Math.min(255,x*8))).clipping.flag,true);
  assert.equal(measure(()=>[255,0,0]).clipping.flag,true);
  assert.equal(measure(()=>[255,120,80]).clipping.flag,true);
  assert.equal(measure(()=>gray(0)).clipping.black,1);
});
