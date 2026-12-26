// Local +v faces the customer. The host owns the counter, canopy and sign.
export function emitTea({spot, box}) {
  const side = spot.mirror ? -1 : 1;
  const front = spot.depth / 2;
  const top = .92;
  const paint = {finish:'paint'};
  const metal = {finish:'metal'};

  // Jade lip under the sign frame (bottom 2.45), inset from both lanterns.
  box('jade', 0, 2.43, front-.045, 1.88, .04, .09, paint);
  box('white', 0, 2.401, front-.023, 1.78, .018, .036, {finish:'strip'});

  const pickup = front-.24;
  box('jade', -.55*side, top+.012, pickup, .72, .024, .32, paint);
  for (const [x, height, body, lid] of [
    [-.77, .16, 'cream', 'lacquer'],
    [-.55, .21, 'white', 'jade'],
    [-.33, .13, 'cream', 'red'],
  ]) {
    const base = top+.024;
    const rim = base+height;
    box(body, x*side, base+height/2, pickup, .108, height, .108, paint);
    box(lid, x*side, rim+.009, pickup, .126, .018, .126, paint);
    box('dark', (x+.022)*side, rim+.06, pickup, .014, .084, .014, paint);
  }

  // Rear spine and cantilevered press leave the cup slot open on three sides.
  const press = .59*side;
  box('iron', press, top+.025, -.15, .4, .05, .46, metal);
  box('silver', press, top+.26, -.31, .32, .42, .12, metal);
  box('lacquer', press, top+.53, -.15, .4, .12, .46, paint);
  box('silver', press, top+.43, -.07, .12, .08, .12, metal);
  box('iron', press, top+.37, -.07, .22, .04, .22, metal);
  box('brass', press, top+.062, -.07, .22, .024, .22, metal);
  box('white', press, top+.164, -.07, .108, .18, .108, paint);

  if (spot?.id === 'wuyi-tea') {
    // Brass tabs hang just below the ends of the fascia strip.
    for (const x of [-.74, .74]) {
      box('brass', x*side, 2.371, front-.023, .28, .042, .032, metal);
    }

    // A stepped pile of flat cup sleeves beside the pickup tray.
    box('cream', .06*side, top+.016, front-.27, .26, .032, .17, paint);
    box('brass', .06*side, top+.04, front-.27, .248, .016, .16, paint);
    box('cream', .06*side, top+.06, front-.27, .236, .024, .15, paint);

    // Raised bezel and key on the customer-facing edge of the press hood.
    box('silver', .69*side, top+.53, .089, .118, .084, .018, metal);
    box('red', .69*side, top+.53, .107, .082, .052, .018, paint);
  }
}
