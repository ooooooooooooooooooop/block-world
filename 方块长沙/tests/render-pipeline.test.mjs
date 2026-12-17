import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createRenderPipeline,hdrSamples} from '../src/render-pipeline.mjs';

function fixture({float=true,failMSAA=false,failAll=false,timer=false}={}) {
  let active=null, width=1281, height=801, activeQuery, queries=0;
  const targets=new Set(), draws=[], halo=[];
  const render={calls:0};
  const info={render,autoReset:true,reset(){render.calls=0;}};
  const gl={
    FRAMEBUFFER:1,FRAMEBUFFER_COMPLETE:2,CURRENT_QUERY:3,QUERY_RESULT_AVAILABLE:4,
    getExtension:()=>timer ? {TIME_ELAPSED_EXT:5,GPU_DISJOINT_EXT:6} : null,
    getParameter:()=>false,getQuery:()=>activeQuery,getQueryParameter:(_,key)=>key===4 ? true : 250_000,
    createQuery:()=>{queries++;return {};},deleteQuery:()=>{queries--;},
    beginQuery:(_,q)=>{activeQuery=q;},endQuery:()=>{activeQuery=null;},
    finish:()=>assert.fail('GPU timing must never block with finish'),
    checkFramebufferStatus:()=>failAll || (failMSAA && active?.samples) ? 0 : 2,
  };
  const renderer={
    info,autoClear:true,toneMapping:THREE.AgXToneMapping,toneMappingExposure:1.1,
    capabilities:{maxSamples:4},extensions:{has:()=>float},
    getRenderTarget:()=>active,getContext:()=>gl,getDrawingBufferSize:size=>size.set(width,height),
    setRenderTarget(value){
      active=value;
      if (value && !targets.has(value)) {
        targets.add(value);
        value.addEventListener('dispose',()=>assert.ok(targets.delete(value)));
      }
    },
    render(scene,camera){
      if (info.autoReset) info.reset();
      render.calls++;
      const material=scene.children[0]?.material;
      draws.push({scene,camera,target:active,clear:this.autoClear,tone:this.toneMapping,
        source:material?.uniforms?.source?.value,weight:material?.uniforms?.coarseWeight?.value,
        fxaa:material?.uniforms?.fxaa?.value,
        blend:[material?.blendSrc,material?.blendDst],fragment:material?.fragmentShader});
    },
  };
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const pipeline=createRenderPipeline(renderer);
  return {gl,renderer,scene,camera,pipeline,draws,targets,halo,get queries(){return queries;},
    frame:options=>pipeline.render(scene,camera,{quality:'high',hour:23,...options},value=>halo.push(value)),
    resize(w,h){width=w;height=h;pipeline.resize();},
  };
}

test('HDR draws scene once, resolves RGBA and depth, and runs six down and five up draws',()=>{
  const f=fixture();
  assert.equal(f.frame(),true);
  assert.equal(f.draws.filter(draw=>draw.scene===f.scene).length,1);
  const [main,...mips]=f.targets;
  assert.equal(main.texture.type,THREE.HalfFloatType);
  assert.equal(main.texture.colorSpace,THREE.LinearSRGBColorSpace);
  assert.equal(main.samples,4);
  assert.ok(main.depthTexture.isDepthTexture && main.resolveDepthBuffer);
  assert.deepEqual(mips.map(({width,height})=>[width,height]),[[641,401],[321,201],[161,101],[81,51],[41,26],[21,13]]);
  assert.ok(mips.every(mip=>!mip.depthBuffer));
  assert.equal(f.draws.length,13);
  assert.ok(f.draws.slice(1,-1).every(draw=>!draw.clear));
  const up=f.draws.slice(7,12);
  assert.deepEqual(up.map(draw=>draw.source),mips.slice(1).reverse().map(mip=>mip.texture));
  assert.deepEqual(up.map(draw=>draw.target),mips.slice(0,-1).reverse());
  assert.ok(up.every(draw=>draw.weight>0 && draw.weight<1));
  assert.ok(up.every(draw=>draw.blend[0]===THREE.SrcAlphaFactor && draw.blend[1]===THREE.OneMinusSrcAlphaFactor));
  assert.doesNotMatch(f.draws.at(-1).fragment,/extractBloom/);
  assert.equal(f.draws.at(-1).tone,THREE.ACESFilmicToneMapping);
  assert.deepEqual(f.halo,[true]);
  const {passes,msaa,bloomMips,gpuMs,redrawTriangles,extraDrawCalls}=f.pipeline.evidence();
  assert.deepEqual(passes,['scene','bloomDown','bloomUp','composite']);
  assert.deepEqual({msaa,bloomMips,gpuMs,redrawTriangles,extraDrawCalls},
    {msaa:4,bloomMips:6,gpuMs:null,redrawTriangles:0,extraDrawCalls:12});
  assert.equal(f.pipeline.bytes,1281*801*12*5+mips.reduce((sum,mip)=>sum+8*mip.width*mip.height,0));
  assert.ok(f.renderer.info.autoReset);
  assert.equal(f.renderer.getRenderTarget(),null);
  f.pipeline.dispose();
  assert.equal(f.targets.size,0);
});

test('out-of-order pass queries publish a single frame and never replace a newer result',()=>{
  const f=fixture({timer:true}),submitted=[];
  const {gl}=f;
  const create=gl.createQuery;
  gl.createQuery=()=>{
    const query=Object.assign(create(),{ready:false,ms:(submitted.length+1)/4});
    submitted.push(query);
    return query;
  };
  gl.getQueryParameter=(query,key)=>{
    if (key===gl.QUERY_RESULT_AVAILABLE) return query.ready;
    assert.ok(query.ready,'Read before query availability');
    return query.ms*1e6;
  };
  f.pipeline.addPass('afterScene',()=>{},'gtao');
  f.pipeline.addPass('afterScene',()=>{},'planarReflection');
  f.frame();
  f.frame();
  const [first,second]=[submitted.slice(0,6),submitted.slice(6,12)];
  assert.equal(second.length,6);
  for (const query of [...first.slice(1),...second.slice(0,-1)].reverse()) query.ready=true;
  f.frame();
  assert.equal(f.pipeline.evidence().gpuTiming,null);
  second.at(-1).ready=true;
  f.frame();
  const timing={frameId:2,gpuMs:{scene:1.75,'afterScene:gtao':2,'afterScene:planarReflection':2.25,
    bloomDown:2.5,bloomUp:2.75,composite:3}};
  assert.deepEqual(f.pipeline.evidence().gpuTiming,timing);
  first[0].ready=true;
  f.frame();
  assert.deepEqual(f.pipeline.evidence().gpuTiming,timing);
  assert.deepEqual(f.pipeline.evidence().gpuMs,timing.gpuMs);
  f.pipeline.dispose();
  assert.equal(f.queries,0);
});

test('disjoint and external elapsed queries discard pending pass data safely',()=>{
  const f=fixture({timer:true});
  f.frame();
  f.frame();
  assert.equal(f.pipeline.evidence().gpuTiming.frameId,1);
  const {gl}=f;
  const getResult=gl.getQueryParameter;
  gl.getParameter=()=>true;
  gl.getQueryParameter=()=>assert.fail('Disjoint query was inspected');
  f.frame();
  assert.equal(f.pipeline.evidence().gpuTiming,null);
  assert.equal(f.queries,4);
  const outer=gl.createQuery();
  gl.beginQuery(5,outer);
  gl.getParameter=()=>assert.fail('Pipeline consumed outer disjoint flag');
  f.frame();
  assert.equal(f.queries,1);
  gl.endQuery(5);
  gl.deleteQuery(outer);
  gl.getParameter=()=>false;
  gl.getQueryParameter=getResult;
  f.frame();
  f.frame();
  assert.equal(f.pipeline.evidence().gpuTiming.frameId,5);
  f.pipeline.dispose();
  assert.equal(f.queries,0);
});

test('tier routing, mobile FXAA, inline LUT and compatibility fallback',()=>{
  assert.deepEqual(['ultra','high','medium','low'].map(quality=>hdrSamples({quality})),[4,4,2,0]);
  assert.equal(hdrSamples({quality:'ultra',mobile:true}),0);
  const f=fixture({failMSAA:true});
  assert.equal(f.frame(),true);
  assert.equal(f.pipeline.evidence().msaa,0);
  assert.ok(f.pipeline.evidence().fxaa && f.pipeline.evidence().msaaFallback);
  assert.equal(f.frame({quality:'low',lutEnabled:true,toneMapping:'neutral'}),false);
  assert.equal(f.targets.size,0);
  assert.equal(f.draws.at(-1).tone,THREE.CustomToneMapping);
  assert.equal(f.pipeline.bytes,32**3*8*5);
  assert.equal(f.frame({enabled:false,toneMapping:'aces'}),false);
  assert.equal(f.draws.at(-1).tone,THREE.ACESFilmicToneMapping);
  assert.equal(f.pipeline.bytes,0);
  assert.deepEqual(f.halo,[true,false,false]);
  assert.equal(f.frame({quality:'low',toneMapping:'agx'}),false);
  assert.equal(f.draws.at(-1).tone,THREE.CustomToneMapping);
  assert.equal(f.frame({toneMapping:'agx'}),true);
  assert.equal(f.draws.at(-1).tone,THREE.CustomToneMapping);
  assert.equal(f.frame({hour:8.5,lutEnabled:true}),false);
  assert.equal(f.pipeline.evidence().bloomMips,0);
  assert.equal(f.pipeline.bytes,32**3*8*5);
  assert.equal(f.draws.at(-1).tone,THREE.CustomToneMapping);
  const m=fixture();
  assert.equal(m.frame({mobile:true}),true);
  assert.equal(m.pipeline.evidence().msaa,0);
  assert.ok(m.pipeline.evidence().fxaa && !m.pipeline.evidence().msaaFallback);
  const unsupported=fixture({failAll:true});
  assert.equal(unsupported.frame(),false);
  assert.equal(unsupported.pipeline.evidence().reason,'unavailable');
  assert.equal(unsupported.targets.size,0);
  const noFloat=fixture({float:false});
  assert.equal(noFloat.frame(),false);
  assert.equal(noFloat.targets.size,0);
});

test('passes receive resolved textures, may replace colour and can unregister',()=>{
  const f=fixture({timer:true}), events=[];
  const replacement=new THREE.WebGLRenderTarget(1281,801);
  const remove=f.pipeline.addPass('afterScene',context=>{
    assert.equal(context.colorTexture,context.mainColorTexture);
    assert.ok(context.depthTexture.isDepthTexture);
    assert.equal(context.camera,f.camera);
    assert.deepEqual(context.resolution.toArray(),[1281,801]);
    context.resolution.set(1,1);
    events.push('afterScene');
    return replacement;
  });
  f.pipeline.addPass('beforeBloom',context=>{
    assert.equal(context.colorTexture,events.includes('afterScene') ? replacement.texture : context.mainColorTexture);
    assert.deepEqual(context.resolution.toArray(),[context.mainTarget.width,context.mainTarget.height]);
    events.push('beforeBloom');
  },'reflection');
  f.pipeline.addPass('beforeComposite',context=>{
    assert.ok(context.bloomTexture.isTexture);
    events.push('beforeComposite');
  });
  f.frame();
  assert.equal(f.pipeline.evidence().gpuMs,null);
  assert.deepEqual(events,['afterScene','beforeBloom','beforeComposite']);
  assert.equal(remove(),true);
  assert.equal(remove(),false);
  events.length=0;
  f.frame();
  assert.deepEqual(f.pipeline.evidence().gpuMs,{
    scene:.25,'beforeBloom:reflection':.25,bloomDown:.25,bloomUp:.25,'beforeComposite:0':.25,composite:.25,
  });
  assert.deepEqual(events,['beforeBloom','beforeComposite']);
  f.resize(640,400);
  assert.equal(f.targets.size,0);
  f.frame();
  f.pipeline.release();
  assert.equal(f.queries,0);
  assert.equal(f.targets.size,0);
  f.pipeline.contextLost();
  assert.equal(f.frame(),false);
  f.pipeline.contextRestored();
  assert.equal(f.frame({quality:'medium',lutEnabled:true}),true);
  assert.equal(f.pipeline.evidence().msaa,2);
  f.pipeline.dispose();
  f.pipeline.dispose();
  assert.equal(f.pipeline.bytes,0);
  assert.equal(f.queries,0);
  assert.equal(f.targets.size,0);
  replacement.dispose();
});

test('taaActive forces samples=0, disables FXAA, and exposes taa/fxaa evidence across options, setter, and pass hook',()=>{
  const f=fixture();
  // 1. options.taaActive on ultra tier replaces MSAA 4x and keeps FXAA off
  assert.equal(f.frame({quality:'ultra',taaActive:true,jitter:{pixelOffsetX:0.25,pixelOffsetY:-0.125}}),true);
  const ev1=f.pipeline.evidence();
  assert.equal(ev1.msaa,0);
  assert.equal(ev1.msaaFallback,false);
  assert.equal(ev1.fxaa,false);
  assert.equal(ev1.taa,true);
  assert.equal(f.draws.at(-1).fxaa,false);
  assert.deepEqual(ev1.jitter,{pixelOffsetX:0.25,pixelOffsetY:-0.125});

  // 2. Disabling TAA restores MSAA 4x on ultra
  assert.equal(f.frame({quality:'ultra',taaActive:false}),true);
  const ev2=f.pipeline.evidence();
  assert.equal(ev2.msaa,4);
  assert.equal(ev2.fxaa,false);
  assert.equal(ev2.taa,false);

  // 3. setTaaActive(true) also forces samples=0 && fxaa=false
  f.pipeline.setTaaActive(true);
  assert.equal(f.frame({quality:'high'}),true);
  assert.equal(f.pipeline.evidence().msaa,0);
  assert.equal(f.pipeline.evidence().fxaa,false);
  assert.equal(f.pipeline.evidence().taa,true);
  assert.equal(f.draws.at(-1).fxaa,false);
  f.pipeline.setTaaActive(false);

  // 4. Mounted pass with wantsMsaaDisabled() triggers TAA mode automatically
  const passFn=()=>{};
  passFn.wantsMsaaDisabled=()=>true;
  const remove=f.pipeline.addPass('beforeComposite',passFn,'mock-taa');
  assert.equal(f.frame({quality:'high'}),true);
  assert.equal(f.pipeline.evidence().msaa,0);
  assert.equal(f.pipeline.evidence().fxaa,false);
  assert.equal(f.pipeline.evidence().taa,true);
  remove();

  // 5. Mobile without TAA keeps samples=0 && fxaa=true
  assert.equal(f.frame({quality:'high',mobile:true}),true);
  assert.equal(f.pipeline.evidence().msaa,0);
  assert.equal(f.pipeline.evidence().fxaa,true);
  assert.equal(f.pipeline.evidence().taa,false);
  assert.equal(f.draws.at(-1).fxaa,true);

  f.pipeline.dispose();
  assert.equal(f.targets.size,0);
});

test('g4AllocatedBytes aggregates all seven G4 providers, sets includesG4Bytes=false, and zeroes on dispose',()=>{
  const f=fixture();
  let state={gi:1024,volumetric:2048,taa:4096,cloudShadows:512,contactShadows:64,waterMicro:256,cityLife:128};
  f.pipeline.setG4MemoryProviders({
    gi:()=>state.gi,
    volumetric:()=>({allocatedBytes:state.volumetric}),
    taa:{evidence:()=>({allocatedBytes:state.taa})},
    cloudShadows:()=>state.cloudShadows,
    contactShadows:()=>state.contactShadows,
    waterMicro:()=>state.waterMicro,
    cityLife:()=>state.cityLife,
  });
  assert.equal(f.frame({quality:'ultra',taaActive:true}),true);
  const ev=f.pipeline.evidence();
  assert.equal(ev.includesG4Bytes,false);
  assert.deepEqual(ev.g4AllocatedBytes,{
    gi:1024,
    volumetric:2048,
    taa:4096,
    cloudShadows:512,
    contactShadows:64,
    waterMicro:256,
    cityLife:128,
    total:1024+2048+4096+512+64+256+128,
  });
  for (const val of Object.values(ev.g4AllocatedBytes)) {
    assert.ok(Number.isInteger(val) && val>=0);
  }

  f.pipeline.dispose();
  assert.deepEqual(f.pipeline.evidence().g4AllocatedBytes,{
    gi:0,volumetric:0,taa:0,cloudShadows:0,contactShadows:0,waterMicro:0,cityLife:0,total:0,
  });
  assert.equal(f.pipeline.evidence().includesG4Bytes,false);
});
