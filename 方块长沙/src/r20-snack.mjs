// Local metres. The host keeps the .14 m stove base, steam and seating.
const top = .92;
const stove = -.52;

export function emitSnack({ spot, box, wheel }) {
  const tofu = spot.kind === 'tofu';
  if (!tofu && spot.kind !== 'noodles') return;
  const metal = { finish: 'metal' };
  const inner = { finish: 'stove' };

  // A narrow warm inset below the cold rolled lip. Leave the steam centre open.
  box(tofu ? 'iron' : 'silver', stove, top + .23, 0, .49, .18, .42, metal);
  for (const side of [-1, 1]) {
    box('silver', stove, top + .339, side * .208, .52, .038, .024, metal);
    box('brass', stove, top + .333, side * .187, .472, .026, .018, inner);
    box('brass', stove + side * .227, top + .333, 0, .018, .026, .356, inner);
  }
  box(tofu ? 'wood' : 'cream', stove, top + .326, 0, .436, .012, .356);

  if (tofu) {
    // Two pieces still frying, then a shallow serving tray with chilli and scallion.
    for (const side of [-1, 1])
      box('dark', stove + side * .126, top + .354, side * .06, .112, .044, .105);
    box('cream', .55, top + .018, .11, .74, .036, .42);
    for (const [i, x] of [.33, .55, .77].entries()) {
      box('dark', x, top + .086, .11, .175, .10, .20);
      box(i % 2 ? 'jade' : 'red', x - .016, top + .145, .11, .072, .018, .042);
    }
    return;
  }

  // The offset noodle counter ends at u=.435. Socket overlaps the pot wall
  // and the grip, leaving space behind the condiment caddy.
  box('iron', -.225, top + .266, -.115, .13, .062, .088, metal);
  box('wood', -.005, top + .266, -.115, .33, .052, .068, { finish: 'wood' });
  box('silver', .085, top + .046, .198, .6, .092, .228, metal);
  box('silver', -.01, top + .108, .198, .016, .032, .228, metal);
  for (const [x, paint, height] of [[-.105, 'red', .026], [.085, 'jade', .022], [.275, 'brass', .018]])
    box(paint, x, top + .092 + height / 2, .198, .168, height, .192);

  box('lacquer', .308, top + .091, -.155, .146, .182, .146);
  box('brass', .308, top + .17, -.155, .154, .024, .154, metal);
  for (const [i, height] of [.14, .194, .164].entries())
    box('cream', .275 + i * .032, top + .182 + height / 2, -.155 + (i % 2 ? .026 : -.018),
      .014, height, .014);
}
