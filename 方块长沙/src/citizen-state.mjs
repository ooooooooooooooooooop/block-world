// A citizen's data outlives a render instance. Temporary player interactions
// occupy a separate context; they never replace the underlying activity.
const SHIRTS=[0x577e89,0xb47759,0x7b8953,0x95728b,0xd4ae70,0x346a80,0x9c4a47,0x466255,0xe0cabb,0x504a75,0x854f38,0x72828e];
const UMBRELLAS=[0x335873,0x8f464b,0x385a4d,0xd6a953,0x635475,0x754c38,0x497b80,0x343745];
const ROLES=['散步的市民', '旅行者', '附近的上班族', '跑腿市民', '摄影爱好者', '夜游市民'];

function salted(seed,salt){
 const mixed=Math.imul(seed^salt,0x85ebca6b);
 const spread=Math.imul(mixed^(mixed>>>13),0xc2b2ae35);
 return (spread^(spread>>>16))>>>0;
}

export function createCitizenState(id){
 if(typeof id!=='string'||!id)throw new TypeError('A citizen requires a stable identity');
 const seed=[...id].reduce((h,c)=>(Math.imul(h,31)+c.charCodeAt(0))>>>0,7);
 const pick=(salt,size)=>salted(seed,salt)%size;
 const shirt=SHIRTS[pick(11,SHIRTS.length)],role=pick(61,ROLES.length);
 const appearance={skin:pick(19,6),hair:pick(23,6),trousers:pick(29,8),style:pick(31,6),
  outerwear:pick(37,3),bag:pick(41,4),umbrellaColor:UMBRELLAS[pick(43,8)],nightGlow:pick(53,4)===0};
 return{id,profile:{seed,shirt,role,name:ROLES[role],speed:.8+(seed%3)*.2,appearance},
  activity:{kind:'walk',remaining:3+seed%5,cycle:0,heading:null},interruptions:{},phase:(seed%1000)/100,travel:null};
}
export function citizenActivity(citizen){
 const context=citizen.interruptions.photo??citizen.interruptions.conversation;
 return context?{...context,held:true}:{...citizen.activity,held:false};
}
export function holdCitizenActivity(citizen,key,context,heading){
 if(!['conversation','photo'].includes(key)||!['talk','selfie'].includes(context.kind))throw new TypeError('Unknown citizen interaction');
 if(!Number.isFinite(citizen.activity.heading)&&Number.isFinite(heading))citizen.activity.heading=heading;
 citizen.interruptions[key]={...context};
}
export function releaseCitizenActivity(citizen,key){delete citizen.interruptions[key];}

const outdoorRain=context=>context?.weather==='rain'&&context.shelter==='outdoor';
const afterDark=context=>context?.time==='night'||context?.time==='sunset';

export function citizenSpeed(citizen,context){
 const {speed,role}=citizen.profile;
 return speed*(outdoorRain(context)?1.12:afterDark(context)&&(role===0||role===1)?.92:1);
}

export function citizenBehavior(activity,context){
 return !activity.held&&activity.kind==='photo'&&outdoorRain(context)?'walk':activity.kind;
}

export function advanceCitizenActivity(citizen,dt,context){
 if(!Number.isFinite(dt)||dt<0)throw new RangeError('Citizen time must be finite and nonnegative');
 citizen.phase+=dt;
 if(Object.keys(citizen.interruptions).length||dt===0)return;
 const activity=citizen.activity;activity.remaining-=dt;
 if(activity.remaining<=0){
  const {seed}=citizen.profile;
  if(activity.kind==='walk'){
   activity.cycle++;
   activity.kind=['look','photo'][(seed+activity.cycle)%2];
   if(context?.weather==='rain'){
    activity.kind=!outdoorRain(context)&&salted(seed,activity.cycle)%4===0?'photo':'look';
   }
  }else activity.kind='walk';
  let duration=2.4+((seed>>>5)+activity.cycle)%30/10;
  if(activity.kind==='walk'){
   if(afterDark(context))duration*=.85;
  }else{
   if(context?.region==='waterfront'||context?.region==='park')duration*=1.35;
   if(activity.kind==='look'&&afterDark(context))duration*=1.20;
   if(outdoorRain(context))duration*=.5;
  }
  activity.remaining=duration;
  activity.heading=null;
 }
}

export function companionPace({width, direction, distance, stagger=.7}, partner, speed) {
 if(width<3.8||!partner||partner.direction!==direction||!partner.walking)return speed;
 const gap=(partner.distance-distance)*direction;
 if(Math.abs(gap)>4)return speed;
 return Math.max(.65,Math.min(1.3,(speed+partner.speed)/2+(gap-stagger)*.22));
}

export function scenicHeading(position,target){
 if(!target)return null;
 const dx=target.x-position.x,dz=target.z-position.z;
 return Math.hypot(dx,dz)>=.25?Math.atan2(-dx,-dz):null;
}
