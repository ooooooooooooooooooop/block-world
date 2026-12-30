import {readFileSync} from 'node:fs';
// The browser normally links these controllers as ESM. VM fixtures provide
// their own DOM and import bindings, so evaluate the actual factory bodies there.
export function appControllers(){
 const strip=rel=>readFileSync(new URL(rel,import.meta.url),'utf8')
   .replace(/^import .*$/gm,'').replace(/^export\s+/gm,'');
 const controllers=['album','guide','map'].map(name=>strip('../../src/app-'+name+'.mjs')).join('\n')+'\n';
 const actorInteraction=strip('../../src/actor-interaction.mjs');
 const r17Primary=strip('../../src/r17-primary-action.mjs');
 const welcomeEntrySrc=strip('../../src/app/welcome-entry.mjs');
 const streetLifeJson=readFileSync(new URL('../../data/street-life.json',import.meta.url),'utf8');
 const defaults=`
;(function(){
  const _g=globalThis;
  if(typeof _g.streetLifeCatalog==='undefined')_g.streetLifeCatalog=${streetLifeJson};
  if(typeof _g.createVenueEntryInputGuard==='undefined'||typeof _g.resolveUnifiedInteractionFrame==='undefined'||typeof _g.resolvePrimary==='undefined'){
    ${actorInteraction}
    ${r17Primary}
    if(typeof _g.createVenueEntryInputGuard==='undefined')_g.createVenueEntryInputGuard=createVenueEntryInputGuard;
    if(typeof _g.resolveUnifiedInteractionFrame==='undefined')_g.resolveUnifiedInteractionFrame=resolveUnifiedInteractionFrame;
    if(typeof _g.resolvePrimary==='undefined')_g.resolvePrimary=resolvePrimary;
  }
  if(typeof _g.createWelcomeEntry==='undefined'||typeof _g.createWelcomeRevealGate==='undefined'){
    ${welcomeEntrySrc}
    if(typeof _g.createWelcomeEntry==='undefined')_g.createWelcomeEntry=createWelcomeEntry;
    if(typeof _g.createWelcomeRevealGate==='undefined')_g.createWelcomeRevealGate=createWelcomeRevealGate;
    if(typeof _g.WELCOME_QUEUED_MESSAGE==='undefined')_g.WELCOME_QUEUED_MESSAGE=WELCOME_QUEUED_MESSAGE;
  }
  if(typeof _g.SURFACE_METRO_EXITS==='undefined')_g.SURFACE_METRO_EXITS=[];
  if(typeof _g.buildMetroSearchEntries==='undefined')_g.buildMetroSearchEntries=()=>[];
  if(typeof _g.summarizeMetroMarkerCounts==='undefined')_g.summarizeMetroMarkerCounts=()=>({});
  if(typeof _g.describeNearestInteractableHint==='undefined')_g.describeNearestInteractableHint=()=>null;
  if(typeof _g.resolveDistrictNpcGreeting==='undefined')_g.resolveDistrictNpcGreeting=()=>null;
  if(typeof _g.formatCoins==='undefined')_g.formatCoins=n=>String(Number.isFinite(n)?n:0)+' 长沙币';
  if(typeof _g.settlementOffer==='undefined')_g.settlementOffer=()=>({id:'shared-bike',price:0,affordable:false,products:[]});
  if(typeof _g.prefetchExternalTextureManifest==='undefined')_g.prefetchExternalTextureManifest=()=>Promise.resolve(null);
  if(typeof _g.loadGameplayRuntime==='undefined')_g.loadGameplayRuntime=()=>Promise.resolve({});
  if(typeof _g.warmEntryModules==='undefined')_g.warmEntryModules=()=>Promise.resolve({});
  if(typeof _g.createBootOrchestrator==='undefined')_g.createBootOrchestrator=()=>({start(){},cancel(){},state:()=>({})});
  if(typeof _g.createHudPresenter==='undefined')_g.createHudPresenter=()=>({update(){},dispose(){}});
  if(typeof _g.createAdaptiveStartupBudget==='undefined')_g.createAdaptiveStartupBudget=()=>({authorize:()=>1,release(){},snapshot:()=>({active:0}),canStart:()=>true});
  if(typeof _g.BOOT_PHASES==='undefined')_g.BOOT_PHASES=Object.freeze({WELCOME_IDLE_PREFETCH:'welcome-idle-prefetch',ENTERING:'entering',READY:'ready'});
  if(typeof _g.createBootPrefetchStateMachine==='undefined')_g.createBootPrefetchStateMachine=()=>({subscribe:()=>()=>{},transition(){},setPaused(){},setSpawnReady(){},getState:()=>({phase:'ready',paused:false,spawnReady:true})});
  if(typeof _g.createSpawnHydrationCoordinator==='undefined')_g.createSpawnHydrationCoordinator=()=>({start(){},cancel(){},onSpawnReady(){},getState:()=>({phase:'ready'})});
  if(typeof _g.createWelcomeEntry==='undefined')_g.createWelcomeEntry=()=>({enter(){},cancel(){},getState:()=>({})});
  if(typeof _g.createWelcomeRevealGate==='undefined')_g.createWelcomeRevealGate=()=>({markReady(){},canReveal:()=>true,getState:()=>({})});
  if(typeof _g.WELCOME_QUEUED_MESSAGE==='undefined')_g.WELCOME_QUEUED_MESSAGE='';
  if(typeof _g.streetLifePlacesForMap==='undefined')_g.streetLifePlacesForMap=()=>[];
  if(typeof _g.createUndergroundMapFocusState==='undefined')_g.createUndergroundMapFocusState=()=>({shouldAutoFocus:()=>false,reset(){},recordManualExit(){}});
  if(typeof _g.dockVehicleKind==='undefined')_g.dockVehicleKind=dock=>dock?.vehicleKind??null;
})();
`;
 return defaults+controllers;
}

export function appBody(){
 const source=readFileSync(new URL('../../src/app.mjs',import.meta.url),'utf8');
 return appControllers()+source.slice(source.indexOf('const $=')).replace(/\bboot\(\);[\s\S]*$/,'');
}
