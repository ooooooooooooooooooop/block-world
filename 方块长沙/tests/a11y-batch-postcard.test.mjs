import assert from 'node:assert/strict';
import test from 'node:test';
import {crc32 as independentCrc} from 'node:zlib';
import {bindGameInput,focusModal,restoreModalFocus,trapModalTab} from '../src/game-input.mjs';
import {prepareBatchPostcard,renderCustomPostcard} from '../src/custom-postcard.mjs';
import {createExportLock,crc32,downloadBlob,exportPostcardZip,storeZip} from '../src/postcard-zip.mjs';
import {setLocale} from '../src/i18n.mjs';

test('modal boundaries, nested trigger return, and detached fallback',()=>{
  const doc={defaultView:{getComputedStyle:element=>({visibility:element.visibility})}};
  function control(overrides={}){
    return {ownerDocument:doc,tabIndex:0,isConnected:true,visibility:'visible',
      closest(){return this.hidden?this:null;},matches(){return this.disabled;},
      getClientRects(){return [1];},focus(){doc.activeElement=this;},...overrides};
  }
  const parentTrigger=control(), viewerTrigger=control(), close=control(), last=control();
  const panel=(...elements)=>Object.assign(control(),{
    querySelectorAll:()=>elements,querySelector:()=>elements[0],contains:el=>elements.includes(el),
  });
  const album=panel(close,control({hidden:true}),viewerTrigger,control({disabled:true}),control({visibility:'hidden'}));
  const viewer=panel(control(),last);
  const tab=(p,shiftKey)=>{
    let prevented=false;
    trapModalTab({shiftKey,preventDefault(){prevented=true;}},p);
    return prevented;
  };
  focusModal(album);
  assert.equal(doc.activeElement,close);
  assert.equal(tab(album,false),false);
  assert.equal(tab(album,true),true);
  assert.equal(doc.activeElement,viewerTrigger);
  assert.equal(tab(album,false),true);
  assert.equal(doc.activeElement,close);
  focusModal(viewer);
  assert.equal(tab(viewer,true),true);
  assert.equal(doc.activeElement,last);
  focusModal(album,viewerTrigger);
  assert.equal(doc.activeElement,viewerTrigger);
  viewerTrigger.isConnected=false;
  focusModal(album,viewerTrigger);
  assert.equal(doc.activeElement,close);
  restoreModalFocus(parentTrigger,last);
  assert.equal(doc.activeElement,parentTrigger);
  parentTrigger.isConnected=false;
  restoreModalFocus(parentTrigger,last);
  assert.equal(doc.activeElement,last);
  const empty=panel();
  assert.equal(tab(empty,false),true);
  assert.equal(doc.activeElement,empty);
});

test('closing a modal clears held movement and ignores repeats from its old context',()=>{
  const doc=new EventTarget(), win=doc.defaultView=new EventTarget(), canvas=new EventTarget();
  Object.assign(canvas,{ownerDocument:doc,style:{}});
  let panel=null;
  const input=bindGameInput({canvas,getContext:()=>({started:true,panel,movement:!panel}),onAction(action){
    panel=action==='map'?'map-panel':null;
    input.clear();
  }});
  const key=(type,code,repeat=false)=>win.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),{code,repeat}));
  try{
    key('keydown','KeyW');
    assert.equal(input.sample().forward,1);
    key('keydown','KeyM');
    assert.equal(input.sample().forward,0);
    key('keydown','Escape');
    key('keydown','KeyW',true);
    assert.equal(input.sample().forward,0);
    key('keyup','KeyW');
    key('keydown','KeyW');
    assert.equal(input.sample().forward,1);
  }finally{input.dispose();}
});

function fakeCanvas(){
  const created=[], revoked=[], labels=[];
  const doc={defaultView:{
    URL:{createObjectURL(blob){created.push(blob);return 'blob:test';},revokeObjectURL(url){revoked.push(url);}},
    Image:class { async decode(){if(!this.src)throw Error('decode'); [this.width,this.height]=created.at(-1).dimensions;} },
  },createElement(){
    const canvas={ownerDocument:doc,getContext:()=>context,toBlob(callback){
      const header=Buffer.alloc(24);
      Buffer.from('89504e470d0a1a0a0000000d49484452','hex').copy(header);
      header.writeUInt32BE(canvas.width,16);
      header.writeUInt32BE(canvas.height,20);
      callback(new Blob([header],{type:'image/png'}));
    }};
    const context={canvas,save(){},restore(){},scale(){},translate(){},fillRect(){},drawImage(){},
      fillText(value){labels.push(value);},measureText(value){return {width:value.length};}};
    return canvas;
  }};
  return {doc,created,revoked,labels};
}

test('ZIP32 local and central records, UTF-8 names and PNG sizes for both locales',async()=>{
  const ratios=[[160,90],[160,120],[160,160]];
  assert.equal(crc32(Buffer.from('123456789')),0xcbf43926);
  try{
    for(const locale of ['zh-CN','en']){
      setLocale(locale);
      const {doc,created,revoked,labels}=fakeCanvas();
      const cards=ratios.map(([width,height],i)=>prepareBatchPostcard({
        id:`test-${i}`, place:'长沙漫游',blob:Object.assign(new Blob(['image']),{dimensions:[width,height]}),
        time:'sunset',weather:'rain',createdAt:'2026-01-01',albumCaption:'Local caption',
      }));
      setLocale(locale==='en'?'zh-CN':'en');
      const zip=await exportPostcardZip(cards,{current:()=>true,render:(photo,options)=>
        renderCustomPostcard(photo,{...options,document:doc})});
      assert.equal(zip.type,'application/zip');
      assert.equal(created.length,3);
      assert.deepEqual(revoked,Array(3).fill('blob:test'));
      assert.ok(labels.includes(locale==='en'?'Block Changsha Postcard':'方块长沙明信片'));
      assert.ok(labels.includes(locale==='en'?'Changsha Photo Stamp':'长沙留影'));
      assert.ok(labels.includes('Local caption'));
      const bytes=Buffer.from(await zip.arrayBuffer());
      const end=bytes.length-22;
      assert.equal(bytes.readUInt32LE(end),0x06054b50);
      assert.equal(bytes.readUInt16LE(end+10),3);
      let central=bytes.readUInt32LE(end+16);
      assert.equal(central+bytes.readUInt32LE(end+12),end);
      for(const [i,[width,height]] of ratios.entries()){
        assert.equal(bytes.readUInt32LE(central),0x02014b50);
        assert.equal(bytes.readUInt16LE(central+8),0x0800);
        assert.equal(bytes.readUInt16LE(central+10),0);
        const local=bytes.readUInt32LE(central+42);
        assert.equal(bytes.readUInt32LE(local),0x04034b50);
        assert.equal(bytes.readUInt16LE(local+6),0x0800);
        assert.equal(bytes.readUInt16LE(local+8),0);
        const length=bytes.readUInt16LE(local+26);
        const start=local+30+length;
        const name=bytes.subarray(local+30,start);
        assert.deepEqual(bytes.subarray(central+46,central+46+length),name);
        assert.match(name.toString(),locale==='en'?/Block-Changsha.*\.png$/:/方块长沙.*\.png$/);
        const png=bytes.subarray(start,start+bytes.readUInt32LE(local+18));
        assert.equal(independentCrc(png),bytes.readUInt32LE(local+14));
        assert.equal(independentCrc(png),bytes.readUInt32LE(central+16));
        assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
        assert.equal(png.readUInt32BE(16),width*10);
        assert.equal(png.readUInt32BE(20),height*10);
        central+=46+length;
      }
      assert.equal(central,end);
    }
  }finally{setLocale('zh-CN');}
});

test('export lock handles overlap and cancellation, and download URLs are always revoked',async()=>{
  const lock=createExportLock();
  let release, current=true;
  const card={photo:{},layout:{},name:'照片.png'};
  const pending=lock.run(()=>exportPostcardZip([card,card],{current:()=>current,
    render:()=>new Promise(resolve=>{assert.equal(release,undefined);release=resolve;}),
  }));
  assert.equal(lock.pending,true);
  assert.equal(await lock.run(()=>assert.fail('overlapping export')),undefined);
  current=false;
  release(new Blob(['png']));
  assert.equal(await pending,undefined);
  assert.equal(lock.pending,false);
  await assert.rejects(lock.run(()=>{throw new Error('encoding');}),/encoding/);
  assert.equal(lock.pending,false);

  const revoked=[], timers=[];
  let removed=0, fail=false;
  const doc={defaultView:{
    URL:{createObjectURL:()=> 'blob:download',revokeObjectURL:url=>revoked.push(url)},
    setTimeout:fn=>timers.push(fn),
  },body:{append(){}},createElement:()=>({
    click(){if(fail)throw Error('download');},remove(){removed++;},
  })};
  downloadBlob(new Blob(),'明信片.zip',doc);
  assert.equal(removed,1);
  assert.deepEqual(revoked,[]);
  timers.shift()();
  assert.deepEqual(revoked,['blob:download']);
  fail=true;
  assert.throws(()=>downloadBlob(new Blob(),'postcards.zip',doc),/download/);
  assert.equal(removed,2);
  assert.deepEqual(revoked,['blob:download','blob:download']);
  assert.equal(timers.length,0);
});

test('storeZip sanitizes traversal/separator characters and deduplicates colliding entry names',async()=>{
  const zip=await storeZip([
    {name:'../../evil/sub\\card.png',blob:new Blob(['a'])},
    {name:'../card.png',blob:new Blob(['b'])},
    {name:'...',blob:new Blob(['c'])},
  ]);
  const bytes=Buffer.from(await zip.arrayBuffer());
  const end=bytes.length-22;
  assert.equal(bytes.readUInt16LE(end+10),3);
  const names=[];
  let offset=bytes.readUInt32LE(end+16);
  for(let i=0;i<3;i++){
    const len=bytes.readUInt16LE(offset+28);
    names.push(bytes.subarray(offset+46,offset+46+len).toString('utf8'));
    offset+=46+len;
  }
  assert.deepEqual(names,['card.png','card-2.png','entry-3']);
});
