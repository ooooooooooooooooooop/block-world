import test from 'node:test';
import assert from 'node:assert/strict';
import {eraScorecard,imageMetrics,metricResolution,resizeMetricImage} from '../scripts/lib/image-metrics.mjs';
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

test('benchmark metrics count Sobel edges, HSV saturation, vivid green and luma tones',()=>{
  const split=measure(x=>gray(x<48?16:128));
  assert.equal(split.edgeDensity,2/94);
  assert.equal(split.meanSaturation,0);
  assert.equal(split.darkToneRatio,.5);
  assert.equal(split.midToneRatio,.5);
  assert.equal(measure(()=>gray(255)).midToneRatio,0);
  const swatches=measure(x=>x<24?[0,255,0]:x<48?[0,150,0]:x<72?[100,200,100]:[0,255,255]);
  assert.equal(swatches.meanSaturation,.875);
  assert.equal(swatches.oversaturatedGreenRatio,.25);
});

test('the same composition on different source grids shares benchmark metrics',()=>{
  function stripes(scale) {
    const width=6*scale,height=4*scale,data=new Uint8ClampedArray(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++) {
      data.set(x<width/2?[8,8,8,255]:[64,220,32,255],4*(y*width+x));
    }
    return {width,height,data};
  }
  assert.deepEqual(metricResolution,{width:1344,height:756});
  const resolution={width:6,height:4};
  const reference=resizeMetricImage(stripes(1),resolution);
  assert.deepEqual(resizeMetricImage(stripes(2),resolution),reference);
  assert.deepEqual(imageMetrics(resizeMetricImage(stripes(2),resolution)),imageMetrics(reference));
});

test('era scoring applies inclusive targets to the matching lighting profile',()=>{
  const values={edgeDensity:.336,meanSaturation:.28,oversaturatedGreenRatio:.005,darkToneRatio:.40,midToneRatio:.45};
  const day=eraScorecard(values,'day'),night=eraScorecard(values,'night');
  assert.equal(day.eraGrade,'target-era');
  assert.equal(day.dimensions.darkToneRatio.inTargetBand,null);
  assert.equal(night.eraGrade,'target-era');
  assert.equal(night.dimensions.edgeDensity.inTargetBand,null);
  assert.equal(eraScorecard({...values,meanSaturation:.451},'day').eraGrade,'near-target-era');
  assert.equal(eraScorecard({...values,darkToneRatio:.401,midToneRatio:.449},'night').eraGrade,'below-target-era');
  assert.throws(()=>eraScorecard(values,'unknown'),RangeError);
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
