import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorld} from '../../src/world.mjs';
import {createItineraryProgress,ITINERARIES} from '../../src/itineraries.mjs';
import {fixture} from './city-route-world.mjs';

// Keep each shard in its own Node test process and bound live chunk residency.
export function testPhysicalTravel(id,{pair,reverse}={}){
  const itinerary=ITINERARIES.find(item=>item.id===id);
  assert.ok(itinerary,id);
  const label=[id+' physical walks',pair,reverse==null?null:reverse?'reverse':'forward'].filter(value=>value!=null).join(' ');
  test(label,async t=>{
    const {options,manifest,graph}=fixture(t);
    let world=await createWorld({...options,manifest:{...manifest,cacheLimit:12,start:itinerary.stops[0].destination.world}});
    t.after(()=>{
      world.dispose();
      world=null;
    });
    const stream=async()=>{
      await new Promise(setImmediate);
      world.pumpStreaming();
    };
    for(let index=1;index<itinerary.stops.length;index++){
      if(pair!=null&&index!==pair)continue;
      const stops=itinerary.stops.slice(index-1,index+1);
      for(const backwards of [false,true]){
        if(reverse!=null&&backwards!==reverse)continue;
        const [from,to]=backwards?[stops[1],stops[0]]:stops;
        await t.test(from.name+' → '+to.name,()=>travel(from,to,false));
        if(itinerary.id==='yanghu-houhu-ride')await t.test(from.name+' → '+to.name+' (骑行转步行)',()=>travel(from,to,true));
      }
    }

    async function travel(from,to,ride){
        assert.ok(await world.restore(from.destination.world));
        for(let i=0;i<200&&world.getTravelState().loading;i++)await stream();
        assert.equal(world.getTravelState().loading,false);
        const destination={...to.destination,itineraryStopKey:to.key};
        const plan=()=>world.planPlaceRoute(graph,destination);
        let route=await plan();
        assert.ok(route.reachable,JSON.stringify({reason:route.reason,firstRejected:route.physicalValidation?.rejected.slice(0,5)}));
        world.setRoute(route);
        world.setAutoWalk(true);
        if(ride){
          await rideUntilRestricted(route);
          route=await plan();
          assert.ok(route.reachable,route.reason);
          world.setRoute(route);
          world.setAutoWalk(true);
        }
        let state=world.getTravelState(),furthest=-1,best=Infinity,stalled=0;
        const context=()=>JSON.stringify({x:state.x,y:state.y,z:state.z,routeIndex:state.routeIndex,blocked:state.blocked,
          steering:state.autoSteering,target:route.points[state.routeIndex],distance:route.distance,
          segment:route.segments.find(s=>s.to.x===route.points[state.routeIndex]?.x&&s.to.z===route.points[state.routeIndex]?.z)});
        for(let frame=0;state.autoWalk&&frame<Math.ceil(route.distance*15+1200);frame++){
          world.update(.1,{},false);
          state=world.getTravelState();
          const target=route.points[state.routeIndex],remaining=target?Math.hypot(state.x-target.x,state.z-target.z):0;
          if(state.routeIndex>furthest||state.routeIndex===furthest&&remaining<best-.25){
            furthest=state.routeIndex;best=remaining;stalled=0;
          }else stalled++;
          if(state.blocked&&!['chunk-loading','actor-collision'].includes(state.blocked.code))assert.fail(context());
          if(stalled>=600)assert.fail(context());
          if(frame%20===0)await stream();
        }
        assert.equal(state.autoWalk,false,context());
        const progress=createItineraryProgress();
        assert.ok(progress.start(itinerary.id));
        while(progress.current()&&progress.current().key!==to.key)progress.next();
        assert.equal(progress.go()?.key,to.key);
        assert.ok(progress.arrive(world.getScenicArrival(to.destination)),context());
    }

    async function rideUntilRestricted(route){
      let state=world.getTravelState(),mounted=false;
      for(let frame=0;state.autoWalk&&frame<1600;frame++){
        const next=route.points[state.routeIndex];
        if(frame%10===0&&next&&Math.hypot(next.x-state.x,next.z-state.z)>3){
          const heading=Math.atan2(next.x-state.x,state.z-next.z);
          world.setAutoWalk(false);
          world.stopMovement();
          world.update(0,{yawDelta:heading-state.yaw},false);
          if(world.requestVehicleMount('bike', { fromDock: true }).accepted){mounted=true;break;}
          world.setAutoWalk(true);
        }
        world.update(.1,{},false);
        state=world.getTravelState();
        if(frame%20===0)await stream();
      }
      assert.ok(mounted,'No legal riding section found from the departure stop');
      const distance=world.getTravelState().mobility.distanceRidden;
      const restrictions=['ride-restricted','ride-slope','ride-ledge','ride-water','ride-unsupported','bike-obstacle','actor-collision'];
      for(let frame=0;frame<500;frame++){
        world.update(.1,{forward:1},false);
        state=world.getTravelState();
        if(restrictions.includes(state.mobility.stopReason)&&state.mobility.speed<=.35)break;
        if(frame%20===0)await stream();
      }
      assert.ok(state.mobility.distanceRidden>distance,'No physical riding progress');
      assert.ok(restrictions.includes(state.mobility.stopReason),JSON.stringify(state.mobility));
      assert.ok(world.requestBikeDismount());
      for(let frame=0;world.getTravelState().mobility.mode==='stopping'&&frame<100;frame++)world.update(.1,{},false);
      state=world.getTravelState();
      assert.equal(state.mobility.mode,'walk');
      assert.ok(world.getStandingSupport(state),'Dismount landing must support the full walking body');
    }
  });
}
