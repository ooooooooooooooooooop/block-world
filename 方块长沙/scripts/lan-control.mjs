import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {appendFile,mkdir} from 'node:fs/promises';
import {resolve,normalize} from 'node:path';
import {randomBytes} from 'node:crypto';
import {lanAddresses} from './lan-info.mjs';
const execute=promisify(execFile),same=(a,b)=>typeof a==='string'&&normalize(a).toLowerCase()===normalize(b).toLowerCase();
export function createLanControl({gameRoot,port=4175,probe=async()=>{
 try{const r=await fetch(`http://127.0.0.1:${port}/__game_health`,{signal:AbortSignal.timeout(1000)});try{return await r.json();}catch{return{application:'other-service'};}}catch{return null;}
},run}={}){
 const token=randomBytes(24).toString('hex');let busy=false,operation=null,firewallConfigured=false;
 const command=async(program,args)=>execute(program,args,{cwd:gameRoot,windowsHide:true,timeout:120000,maxBuffer:2*1024*1024});
 const node=async(...args)=>command(process.execPath,args);
 const perform=run??(async action=>{
  if(action==='start'){await node(resolve(gameRoot,'scripts/check-building-assets.mjs'));await node(resolve(gameRoot,'scripts/build.mjs'));await node(resolve(gameRoot,'scripts/start.mjs'),'--lan','--port',String(port),'--no-open');}
  if(action==='stop')await node(resolve(gameRoot,'scripts/start.mjs'),'--lan','--port',String(port),'--stop','--no-open');
  if(action==='firewall')await command('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',resolve(gameRoot,'scripts/allow-lan.ps1')]);
 });
 const status=async canManage=>{const h=await probe(),enabled=Boolean(h&&h.application==='block-changsha-server'&&h.mode==='lan'&&same(h.root,resolve(gameRoot,'dist')));return{available:true,enabled,canManage,busy,operation,portConflict:Boolean(h&&!enabled),addresses:enabled?lanAddresses(port):[],canConfigureFirewall:canManage&&process.platform==='win32',firewallConfigured,...(canManage?{token}:{})};};
 const json=(res,code,value)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
 return{async handle(req,res,{canManage=false}={}){
  if(req.method==='GET'){json(res,200,await status(canManage));return;}
  if(req.method!=='POST'){json(res,405,{message:'该操作不受支持。'});return;}
  if(!canManage||req.headers['x-block-changsha-control']!==token||req.headers.origin&&req.headers.origin!==`http://${req.headers.host}`){req.resume();json(res,403,{message:'请在主机的本机游戏中管理局域网共享。'});return;}
  if(busy){req.resume();json(res,409,{message:'正在处理共享操作，请稍候。'});return;}
  let body='';for await(const part of req){body+=part;if(body.length>256){json(res,413,{message:'请求过长。'});return;}}
  let action;try{action=JSON.parse(body).action;}catch{json(res,400,{message:'操作格式无效。'});return;}
  if(!['start','stop','firewall'].includes(action)){json(res,400,{message:'未知共享操作。'});return;}
  busy=true;operation=action;
  try{
   const current=await status(true);
   if(current.portConflict)throw new Error('共享端口正在被其他程序使用。');
   if(action==='firewall'&&(!current.enabled||process.platform!=='win32'))throw new Error('请先开启共享，再允许其他设备连接。');
   if(!(action==='start'&&current.enabled)&&!(action==='stop'&&!current.enabled))await perform(action);
   if(action==='firewall')firewallConfigured=true;
   busy=false;operation=null;json(res,200,await status(true));
  }catch(e){
   busy=false;operation=null;await mkdir(resolve(gameRoot,'build'),{recursive:true});await appendFile(resolve(gameRoot,'build/lan-control.log'),`${new Date().toISOString()} ${action}: ${e.stack}\n${e.stderr??''}\n`).catch(()=>{});
   json(res,500,{message:action==='firewall'?'系统未完成放行，请允许 Windows 管理员确认后重试。':e.message.includes('端口')?e.message:'共享操作未完成，请稍后重试。'});
  }
 }};
}
