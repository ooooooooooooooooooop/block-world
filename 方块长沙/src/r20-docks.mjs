// Dock-local metres. The host owns the parking lines, yaw and interaction anchor.
export function emitDocks({spot,box,wheel}) {
  if (spot.kind === 'bike-dock') {
    // Torus major radius .30 plus .025 tyre.
    for (const x of [-.53,.53]) {
      wheel(x,.325,0,true);
      for (let i=0;i<2;i++) box('silver',x,.325,0,.56,.012,.012,{roll:i*Math.PI/2});
    }
    function tube(x,y,u,h,paint='brass') {
      box(paint,(x+u)/2,(y+h)/2,0,Math.hypot(u-x,h-y),.044,.05,{roll:Math.atan2(h-y,u-x)});
    }
    tube(-.53,.325,-.17,.72);
    tube(-.53,.325,-.06,.325);
    tube(-.06,.325,-.21,.85);
    tube(-.17,.72,.37,.76);
    tube(-.06,.325,.37,.76);
    tube(.53,.325,.29,.99,'silver');
    box('dark',-.23,.87,0,.25,.07,.17);
    box('dark',.29,1,0,.055,.05,.57);
    // Lock bridges the rear tyre at the seat stay. Basket has an open U-shaped top.
    box('iron',-.29,.595,0,.09,.095,.14);
    box('red',-.29,.652,0,.065,.02,.095);
    box('silver',.53,.715,0,.32,.025,.28);
    box('iron',.69,.91,0,.02,.02,.26);
    for (const side of [-1,1]) {
      box('iron',.53,.91,side*.132,.34,.02,.016);
      box('iron',-.06,.325+side*.12,side*.11,.1,.035,.16);
    }
  }
  if (spot.kind === 'scooter-dock') {
    const spacing=(spot.width-.09)/3;
    for (const x of [-spacing,0,spacing]) {
      for (const dx of [-.39,.39]) wheel(x+dx,.15,0);
      // Keep the step-through gap clear between battery and steering column.
      box('mint',x,.17,0,.8,.085,.22);
      box('mint',x-.265,.39,0,.325,.38,.235);
      box('dark',x-.255,.625,0,.49,.1,.25);
      box('red',x-.445,.51,0,.04,.06,.145,{finish:'metal'});
      box('silver',x+.36,.49,0,.075,.69,.075,{roll:.09});
      box('mint',x+.34,.68,0,.15,.15,.16);
      box('dark',x+.33,.83,0,.09,.065,.47);
    }
  }
}
