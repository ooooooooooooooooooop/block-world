import test from 'node:test';
import assert from 'node:assert/strict';
import {getPostcardText,postcardFilename,renderCustomPostcard} from '../src/custom-postcard.mjs';

const png=new Blob(['png'],{type:'image/png'});

test('明信片地点只来自有来源的地点归属或采样最高的可见地标',()=>{
  const photo={
    id:'1234567890',place:'未核实的附近景点',createdAt:'2026-11-26T16:12:00Z',
    time:'night',weather:'mist',albumCaption:'夜色沉入江心。',
    visibleSubjects:[
      {name:'天心阁',visibleSamples:1,poiIds:['tianxin']},
      {name:'橘子洲',visibleSamples:3,poiId:'isle'},
      {name:'未知建筑',visibleSamples:4},
    ],
  };
  assert.deepEqual(getPostcardText(photo),{
    location:'橘子洲',locationLabel:'画面主体',caption:'夜色沉入江心。',
    timeLabel:'夜色',weatherLabel:'薄雾',dateLabel:'2026/11/27',
  });
  photo.placeBinding={name:'岳麓书院/门厅',objectId:'p:academy',source:{url:'https://example.org/source'}};
  assert.equal(getPostcardText(photo).locationLabel,'拍摄地');
  assert.equal(postcardFilename(photo),'方块长沙-明信片-岳麓书院-门厅-12345678.png');
  assert.deepEqual(getPostcardText({place:photo.place,placeBinding:{name:'附近',objectId:'p'},createdAt:'bad'}),{
    location:'',locationLabel:'',caption:'',timeLabel:'',weatherLabel:'',dateLabel:'',
  });
  assert.match(postcardFilename({id:'123',place:photo.place}),/长沙漫游-123\.png$/);
});

function fixture(width,height,{fallback=false,failEncode=false,failDecode=false}={}){
  const draws=[],texts=[],created=[],revoked=[];
  let closed=0,encodedSize;
  const view={
    URL:{createObjectURL(blob){created.push(blob);return 'blob:photo';},revokeObjectURL:url=>revoked.push(url)},
    Image:class {
      naturalWidth=width;naturalHeight=height;
      async decode(){if(failDecode)throw new Error('decode');}
    },
  };
  if(!fallback)view.createImageBitmap=async()=>({width,height,close(){closed++;}});
  const canvas={
    getContext:()=>context,
    toBlob(callback,type){encodedSize=[this.width,this.height,type];callback(failEncode?null:png);},
  };
  const context={
    canvas,fillRect(){},strokeRect(){},save(){},restore(){},translate(){},
    measureText:text=>({width:[...text].length*16}),
    drawImage:(_, ...args)=>draws.push(args),fillText:text=>texts.push(text),
  };
  const document={defaultView:view,createElement:()=>canvas};
  return {document,canvas,draws,texts,created,revoked,get closed(){return closed;},get encodedSize(){return encodedSize;}};
}

test('三种画幅合成为 1600×1060 PNG，图片放入指定区域并释放位图和画布',async()=>{
  for(const [width,height] of [[1920,1080],[1440,1440],[1080,1920],[1488,780]]){
    const f=fixture(width,height);
    const blob=await renderCustomPostcard({blob:png,albumCaption:'题跋一行\n题跋二行'},{document:f.document});
    assert.equal(blob,png);
    assert.deepEqual(f.encodedSize,[1600,1060,'image/png']);
    const frame=f.draws[0];
    if(width===1488||width===height){
      assert.equal(frame.length,8);
      assert.ok(frame[0]>=0&&frame[0]/width<=.02);
      assert.ok(frame[1]>=0&&frame[1]/height<=.02);
      if(width===height)assert.ok(frame[4]+frame[6]<=1000);
    }else{
      assert.equal(frame.length,4);
      assert.ok(Math.abs(frame[2]/frame[3]-width/height)<1e-8);
      if(width<=height)assert.ok(frame[0]+frame[2]<=1000);
    }
    assert.deepEqual(f.texts,['题跋一行','题跋二行','方块','长沙']);
    assert.equal(f.closed,1);
    assert.deepEqual([f.canvas.width,f.canvas.height],[0,0]);
  }
});

test('Image 解码回退在成功、编码失败和解码失败时均撤销临时 URL',async()=>{
  for(const options of [{},{failEncode:true},{failDecode:true}]){
    const f=fixture(100,100,{fallback:true,...options});
    const result=renderCustomPostcard({blob:png},{document:f.document});
    if(options.failEncode||options.failDecode)await assert.rejects(result);
    else assert.equal(await result,png);
    assert.deepEqual(f.created,[png]);
    assert.deepEqual(f.revoked,['blob:photo']);
    if(!options.failDecode)assert.deepEqual([f.canvas.width,f.canvas.height],[0,0]);
  }
});
