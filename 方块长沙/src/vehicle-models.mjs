import * as THREE from 'three';
import { createBikeModel } from './bike-model.mjs';
import { createScooterModel } from './scooter-model.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';
import { createVehicleFeedbackFx } from './vehicle-feedback-fx.mjs';
import { createWedgeGeometry } from './voxel-wedge.mjs';

const dark = 0x283039, rubber = 0x23262b, metal = 0xaab8bd;
const cream = 0xf4e7cf, glass = 0x395866, reflection = 0x648993;
const headlight = 0xffedbe, taillight = 0xff493b;
const sides = [-1, 1];

// Finishing details for sloped four-wheeled designs: upper sky reflection strips,
// two thin wipers at the windshield base, wheel-arch lips and door handles.
// Proportions are authored estimates (provenance: 'authored-estimate').
function slopeTrim(parts, { front, rear, handleY, handleZ }) {
  const { box, glassSlope, axle, wheelY, wheelZ } = parts;
  glassSlope(0, front.y + front.h * .40 + front.h * .03, front.z + front.d * .40 - front.d * .03,
    front.w * .84, front.h * .12, front.d * .12, reflection, { dir: 'front' });
  glassSlope(0, rear.y + rear.h * .40 + rear.h * .03, rear.z - rear.d * .40 + rear.d * .03,
    rear.w * .84, rear.h * .12, rear.d * .12, reflection, { dir: 'rear' });
  const archZ = Math.max(.07, wheelZ * 1.6), archY = 2 * wheelY + .012;
  for (const side of sides) {
    box(side * .145, front.y - front.h * .47, front.z - front.d * .47 - .014, .25, .012, .010, dark);
    box(side * .487, archY, -axle, .022, .026, archZ, dark);
    box(side * .487, archY, axle, .022, .026, archZ, dark);
    box(side * .481, handleY, handleZ, .014, .022, .07, dark);
  }
}

// Coordinates passed to these builders are fractions of width, height and length.
// Axles, tire radius and track width are specified separately in metres.
const designs = {
  'road-bike': {
    paint: 0xaf3348, radius: .35, tireWidth: .032, steer: .56,
    build({ box, paint, axle }) {
      // The open frame ends in a narrow fork and a pair of stepped drop bars.
      paint(0, .745, -.024, .086, .044, .48);
      for (let step = 0; step < 6; step++) {
        paint(0, .43 + step * .051, .043 - step * .051, .087, .075, .079);
        paint(0, .43 + step * .052, .082 + step * .020, .072, .069, .052);
      }
      box(0, .796, .193, .066, .11, .038, metal);
      box(0, .848, .181, .27, .047, .149, dark);
      box(0, .866, -axle, .081, .195, .041, metal);
      box(0, .969, -.309, .94, .042, .036, metal);
      for (const side of sides) {
        paint(side * .084, .521, -axle, .062, .36, .044);
        paint(side * .071, .373, .193, .046, .046, .23);
        box(side * .434, .978, -.357, .132, .044, .088, dark);
        box(side * .434, .9, -.396, .132, .13, .046, dark);
        box(side * .434, .826, -.363, .132, .046, .10, dark);
        box(side * .434, .808, -.303, .132, .046, .04, dark);
        box(side * .35, .323, .029, .18, .045, .063, metal);
      }
      box(.109, .375, .061, .049, .147, .085, dark);
    },
  },
  skateboard: {
    paint: 0xde8a41, radius: .035, frontPair: true, steer: .12,
    build({ box, paint, axle }) {
      paint(0, .80, 0, 1, .14, .86);
      box(0, .885, 0, .94, .05, .86, 0xb27849);
      box(0, .94, 0, .92, .06, .85, 0x343339);
      for (const side of sides) {
        paint(0, .88, side * .464, .88, .15, .072);
        box(0, .968, side * .462, .83, .064, .076, 0x343339);
        box(0, .44, side * axle, .86, .12, .026, metal);
        box(0, .64, side * axle, .44, .25, .092, dark);
        for (const x of [-.16, .16]) box(x, .986, side * axle, .045, .028, .013, metal);
      }
    },
  },
  'folding-bike': {
    paint: 0xeeb73e, radius: .275, steer: .52,
    build({ box, paint, lamp, axle }) {
      paint(0, .49, .025, .14, .088, .53);
      box(0, .494, .065, .19, .107, .072, dark);
      box(.105, .51, .064, .047, .053, .08, metal);
      paint(0, .395, .216, .115, .074, .21);
      box(0, .662, .113, .071, .31, .033, metal);
      box(0, .838, .124, .38, .052, .151, dark);
      box(0, .76, -axle, .079, .42, .036, metal);
      box(0, .964, -axle, 1, .072, .045, dark);
      box(0, .966, -axle, .57, .042, .05, metal);
      for (const side of sides) {
        paint(side * .08, .42, -axle, .055, .35, .036);
        box(side * .09, .36, axle, .046, .19, .049, metal);
      }
      box(0, .305, .018, .46, .038, .044, metal);
      box(0, .566, axle, .29, .026, .24, dark);
      lamp(0, .605, -.37, .15, .041, .027, headlight);
      lamp(0, .557, .425, .15, .038, .018, taillight);
    },
  },
  'smart-ebike': {
    paint: 0x397d83, radius: .28, tireWidth: .072, steer: .53,
    build({ box, paint, lamp, axle }) {
      // Exposed downtube battery, hub motor and a display built into the stem.
      paint(0, .421, .095, .32, .104, .42);
      paint(0, .535, -.097, .24, .13, .31);
      paint(0, .637, -.199, .22, .107, .15);
      box(0, .495, -.071, .29, .106, .25, dark);
      box(.153, .513, -.064, .014, .036, .17, metal);
      for (const z of [-.103, -.074, -.045]) lamp(.161, .513, z, .006, .012, .013, 0x82fff0);
      box(0, .69, .179, .106, .285, .045, dark);
      box(0, .834, .172, .34, .067, .17, rubber);
      paint(0, .557, axle, .22, .032, .19);
      paint(0, .557, -axle, .21, .032, .19);
      box(0, .776, -axle, .124, .326, .047, dark);
      box(0, .939, -.317, .91, .053, .036, metal);
      box(0, .976, -.308, .216, .048, .081, dark);
      lamp(0, .998, -.31, .168, .004, .049, 0x82fff0);
      for (const side of sides) {
        box(side * .433, .937, -.325, .134, .057, .055, rubber);
        paint(side * .09, .43, -axle, .078, .35, .043);
        box(side * .089, .255, axle, .053, .153, .087, dark);
      }
      lamp(0, .71, -.376, .24, .056, .022, 0xe3fcff);
      lamp(0, .572, .425, .215, .041, .025, taillight);
    },
  },
  'sport-moto': {
    paint: 0x3677ab, radius: .30, steer: .38,
    build({ box, paint, lamp, axle }) {
      // A raised tank spans the rider's knees between a short tail and a tucked fairing.
      box(0, .362, .06, .53, .29, .36, dark);
      paint(0, .477, -.158, .84, .33, .34);
      paint(0, .657, -.267, .73, .21, .34);
      paint(0, .745, -.052, .63, .19, .263);
      paint(0, .813, -.076, .46, .094, .184);
      paint(0, .643, .286, .43, .115, .414);
      box(0, .727, .186, .37, .076, .225, rubber);
      box(0, .778, .345, .32, .07, .124, rubber);
      box(0, .876, -.275, .50, .11, .106, glass);
      box(0, .956, -.23, .36, .088, .054, glass);
      for (const side of sides) {
        box(side * .438, .738, -.246, .124, .037, .05, rubber);
        box(side * .29, .46, -axle, .053, .35, .04, metal);
        box(side * .424, .432, -.13, .033, .076, .225, dark);
        box(side * .34, .35, .12, .104, .046, .053, metal);
        lamp(side * .22, .694, -.488, .21, .067, .024, 0xe5fbff);
      }
      box(.303, .297, .268, .103, .075, .251, metal);
      lamp(0, .678, .49, .264, .045, .02, taillight);
    },
  },
  'retro-moped': {
    paint: 0x9ab9a0, radius: .31, steer: .42,
    build({ box, paint, lamp, axle }) {
      paint(0, .389, .222, .63, .28, .43);
      paint(0, .502, .217, .55, .15, .45);
      box(0, .279, -.038, .62, .068, .43, dark);
      box(0, .623, .133, .47, .105, .265, 0x53382d);
      box(0, .601, .29, .45, .089, .118, 0x53382d);
      box(0, .647, .249, .44, .014, .016, 0xc69264);
      // Stepped edges give the shield a curved silhouette in profile and head-on.
      paint(0, .456, -.285, .42, .22, .128);
      paint(0, .588, -.312, .55, .20, .111);
      paint(0, .713, -.29, .60, .104, .091);
      paint(0, .782, -.252, .44, .051, .074);
      paint(0, .51, -axle, .36, .059, .23);
      box(0, .847, -.262, .11, .18, .067, metal);
      box(0, .914, -.276, 1, .049, .046, dark);
      for (const side of sides) {
        box(side * .415, .952, -.291, .027, .071, .023, metal);
        box(side * .415, .982, -.291, .14, .036, .041, cream);
        box(side * .208, .588, .41, .035, .029, .18, metal);
      }
      for (const z of [.348, .41, .471]) box(0, .588, z, .43, .029, .015, metal);
      box(0, .828, -.316, .241, .164, .072, metal);
      lamp(0, .828, -.358, .19, .086, .022, headlight);
      lamp(0, .828, -.358, .158, .117, .022, headlight);
      lamp(0, .828, -.358, .106, .145, .022, headlight);
      lamp(0, .515, .442, .27, .048, .025, taillight);
    },
  },
  'cargo-trike': {
    paint: 0x257999, radius: .32, steer: .46,
    build(parts) {
      const { box, paint, lamp, axle } = parts;
      trikeFrame(parts);
      openBed(parts, .98, .205, .35, .49, .58);
      paint(0, .51, -.243, .54, .27, .132);
      box(0, .73, -.317, .19, .253, .055, dark);
      box(0, .925, -.365, .79, .054, .032, metal);
      for (const side of sides) {
        box(side * .37, .961, -.358, .024, .078, .026, metal);
        box(side * .37, .984, -.352, .14, .032, .032, dark);
        paint(side * .414, .51, axle, .112, .08, .24);
      }
      lamp(0, .626, -.492, .24, .09, .016, headlight);
      box(0, .615, -.411, .33, .13, .149, dark);
    },
  },
  'canopy-trike': {
    paint: 0x368977, radius: .33, steer: .42,
    build(parts) {
      const { box, paint, lamp } = parts;
      trikeFrame(parts);
      openBed(parts, .94, .219, .35, .422, .55);
      paint(0, .375, -.273, .61, .252, .247);
      box(0, .557, -.365, .72, .242, .033, glass);
      box(-.18, .612, -.383, .31, .025, .006, reflection);
      box(0, .506, -.387, .31, .019, .007, dark);
      for (const side of sides) {
        box(side * .347, .64, -.355, .037, .49, .033, dark);
        box(side * .354, .651, .008, .043, .515, .04, dark);
        box(side * .455, .922, -.176, .09, .079, .51, cream);
      }
      box(0, .949, -.173, .92, .08, .53, cream);
      box(0, .99, -.182, .80, .02, .45, 0xfff3d4);
      box(0, .875, -.421, .85, .041, .046, cream);
      for (const side of sides) lamp(side * .217, .395, -.491, .153, .057, .018, headlight);
    },
  },
  'micro-ev': {
    paint: 0x7bb7bc, radius: .26, frontPair: true, steer: .46,
    build(parts) {
      const { box, paint, lamp } = parts;
      carSills(parts, .27, .36);
      paint(0, .446, .025, .955, .36, .875);
      paint(0, .613, .046, .92, .155, .747);
      cabin(parts, .063, .64, .682, .913, .98);
      paint(0, .986, .063, .82, .028, .646);
      for (const side of sides) {
        box(side * .478, .529, .143, .015, .029, .071, cream);
        box(side * .478, .442, .201, .009, .229, .009, dark);
        lamp(side * .344, .451, -.483, .205, .103, .024, headlight);
        lamp(side * .373, .469, .48, .117, .119, .019, taillight);
      }
      box(0, .306, -.478, .42, .051, .035, dark);
      box(0, .485, -.467, .163, .021, .023, metal);
    },
  },
  'changsha-taxi': {
    paint: 0x177eb8, radius: .32, frontPair: true, steer: .48,
    build(parts) {
      const { box, paint, lamp } = parts;
      carSills(parts, .275, .42);
      paint(0, .422, 0, .965, .258, .953);
      box(0, .554, 0, .967, .056, .931, 0xf1f3ee);
      box(0, .573, -.3, .933, .084, .355, 0xf1f3ee);
      box(0, .565, .36, .933, .077, .228, 0xf1f3ee);
      cabin(parts, .018, .506, .565, .876, .927);
      box(0, .941, -.025, .38, .047, .158, dark);
      lamp(0, .982, -.026, .352, .036, .134, 0xd8fbdf);
      box(0, .981, -.094, .127, .023, .006, 0x38876b);
      for (const side of sides) {
        box(side * .486, .551, .017, .009, .08, .113, 0xf1f3ee);
        box(side * .492, .552, .017, .005, .048, .04, 0x418b64);
        box(side * .482, .526, -.025, .008, .282, .007, dark);
        for (const z of [-.065, .187]) box(side * .486, .578, z, .015, .016, .039, dark);
        lamp(side * .344, .528, -.487, .233, .072, .024, headlight);
        lamp(side * .369, .528, .487, .19, .069, .024, taillight);
      }
      box(0, .499, -.488, .364, .081, .017, dark);
      for (const y of [.477, .501, .525]) box(0, y, -.498, .329, .01, .004, metal);
    },
  },
  'food-van': {
    paint: 0xca6850, radius: .34, frontPair: true, steer: .43,
    build(parts) {
      const { box, paint, lamp } = parts;
      carSills(parts, .205, .41);
      paint(0, .34, .08, .958, .24, .776);
      paint(0, .317, -.335, .916, .235, .268);
      cabin(parts, -.269, .275, .415, .747, .805);
      box(0, .77, .128, .95, .07, .687, cream);
      box(0, .69, .458, .937, .114, .034, cream);
      box(0, .542, .458, .937, .23, .032, cream);
      box(-.46, .603, .119, .033, .29, .652, cream);
      box(.46, .732, .119, .035, .062, .653, cream);
      box(.46, .499, .116, .035, .089, .656, cream);
      for (const z of [-.154, .383]) box(.464, .621, z, .036, .19, .122, cream);
      // Keep the serving aperture open, with shaded interior, counter and striped canopy.
      box(-.14, .577, .115, .019, .224, .417, 0x454038);
      box(.21, .548, .12, .58, .022, .436, 0xd5ac78);
      for (let i = 0; i < 8; i++) {
        box(.408, .736, -.088 + .058 * i, .184, .02, .058, i % 2 ? cream : 0xa74533);
        box(.492, .719, -.088 + .058 * i, .016, .03, .058, i % 2 ? cream : 0xa74533);
      }
      for (const z of [.024, .063, .102]) box(.248, .572, z, .045, .027, .021, cream);
      box(.125, .61, .282, .112, .11, .112, metal);
      box(.125, .671, .282, .115, .017, .116, dark);
      box(0, .828, .114, .56, .057, .348, dark);
      box(0, .925, .114, .58, .15, .339, 0xad4939);
      box(.294, .924, .114, .02, .108, .293, cream);
      box(.308, .904, .114, .008, .018, .144, 0xad4939);
      for (const z of [.08, .114, .148]) box(.308, .941, z, .008, .022, .014, 0xad4939);
      for (const side of sides) {
        lamp(side * .337, .365, -.484, .206, .073, .025, headlight);
        lamp(side * .396, .327, .479, .115, .12, .026, taillight);
      }
    },
  },
  'hybrid-sedan': {
    paint: 0xbfcbd0, radius: .32, frontPair: true, steer: .57,
    build(parts) {
      const { box, paint, lamp, slope, glassSlope } = parts;
      carSills(parts, .24, .46);
      paint(0, .405, 0, .96, .27, .93);
      // A separate hood and trunk deck leave the three-box profile visible from the side.
      paint(0, .551, -.321, .91, .079, .307);
      paint(0, .568, .359, .92, .086, .225);
      // Sloped windshield and rear window replace the three stepped glass boxes.
      const front = { y: .765, z: -.21, w: .84, h: .36, d: .20 };
      const rear = { y: .78, z: .20, w: .82, h: .33, d: .20 };
      glassSlope(0, front.y, front.z, front.w, front.h, front.d, glass, { dir: 'front' });
      glassSlope(0, rear.y, rear.z, rear.w, rear.h, rear.d, glass, { dir: 'rear' });
      box(0, .77, .0, .80, .28, .34, glass);
      paint(0, .971, -.008, .792, .058, .346);
      slope(0, .55, -.44, .86, .07, .10, 0xffffff);
      for (const side of sides) {
        box(side * .411, .77, .037, .018, .127, .026, dark);
        paint(side * .438, .635, -.174, .082, .055, .067);
        for (const z of [-.049, .177]) box(side * .482, .521, z, .011, .019, .057, metal);
        lamp(side * .341, .544, -.489, .227, .037, .022, 0xe9fcff);
        lamp(side * .355, .569, .49, .207, .048, .02, taillight);
      }
      box(0, .406, -.49, .52, .072, .016, dark);
      box(0, .525, -.491, .61, .018, .013, metal);
      plate(box, .431, 0x9acc76);
      slopeTrim(parts, { front, rear, handleY: .50, handleZ: .09 });
    },
  },
  'city-hatchback': {
    paint: 0xe0a32d, radius: .30, frontPair: true, steer: .59,
    build(parts) {
      const { box, paint, lamp, glassSlope } = parts;
      carSills(parts, .24, .415);
      paint(0, .435, .013, .951, .287, .923);
      paint(0, .591, -.355, .865, .088, .23);
      const front = { y: .753, z: -.20, w: .82, h: .30, d: .20 };
      const rear = { y: .755, z: .34, w: .80, h: .30, d: .20 };
      glassSlope(0, front.y, front.z, front.w, front.h, front.d, glass, { dir: 'front' });
      glassSlope(0, rear.y, rear.z, rear.w, rear.h, rear.d, glass, { dir: 'rear' });
      box(0, .75, .09, .82, .26, .44, glass);
      paint(0, .952, .148, .852, .096, .586);
      // The near-vertical hatch is mostly glass, capped by a short roof spoiler.
      box(0, .902, .442, .86, .055, .101, dark);
      box(.13, .693, .472, .25, .017, .01, dark);
      paint(0, .531, .461, .921, .18, .055);
      for (const side of sides) {
        paint(side * .423, .736, .252, .033, .253, .081);
        paint(side * .431, .775, -.032, .021, .208, .029);
        box(side * .452, .655, -.166, .078, .05, .065, dark);
        box(side * .479, .571, .064, .014, .021, .055, dark);
        lamp(side * .343, .555, -.487, .201, .084, .026, headlight);
        lamp(side * .419, .693, .489, .081, .212, .022, taillight);
      }
      box(0, .434, -.49, .394, .106, .018, dark);
      plate(box, .44, 0x425b85);
      slopeTrim(parts, { front, rear, handleY: .50, handleZ: .07 });
    },
  },
  'star-hatch': {
    paint: 0xa6c7a0, radius: .30, frontPair: true, steer: .56,
    build(parts) {
      const { box, paint, lamp, glassSlope } = parts;
      carSills(parts, .20, .40);
      paint(0, .401, .032, .96, .25, .83);
      paint(0, .478, .016, .92, .24, .907);
      paint(0, .588, -.284, .86, .092, .31);
      paint(0, .579, .335, .89, .121, .265);
      // Sloped front and rear glass define the short, tall hatchback greenhouse.
      const front = { y: .76, z: -.17, w: .82, h: .33, d: .20 };
      const rear = { y: .76, z: .27, w: .80, h: .33, d: .20 };
      glassSlope(0, front.y, front.z, front.w, front.h, front.d, glass, { dir: 'front' });
      glassSlope(0, rear.y, rear.z, rear.w, rear.h, rear.d, glass, { dir: 'rear' });
      box(0, .76, .05, .82, .28, .38, glass);
      box(0, .963, .106, .779, .074, .371, cream);
      box(0, .932, .106, .815, .034, .431, cream);
      box(0, .359, -.481, .62, .092, .038, dark);
      box(0, .401, .482, .71, .072, .036, dark);
      for (const side of sides) {
        box(side * .469, .709, -.155, .062, .062, .085, cream);
        box(side * .411, .773, .092, .022, .236, .024, dark);
        box(side * .466, .588, .071, .014, .034, .074, cream);
        box(side * .466, .588, .285, .014, .034, .054, cream);
        for (const z of [-parts.axle, parts.axle]) {
          box(side * .451, .401, z, .081, .042, .183, dark);
        }
        lamp(side * .338, .54, -.466, .188, .044, .025, 0xeeffff);
        lamp(side * .338, .54, -.472, .139, .073, .017, 0xeeffff);
        lamp(side * .405, .578, .47, .078, .092, .024, taillight);
      }
      plate(box, .479, 0x9acc76);
      slopeTrim(parts, { front, rear, handleY: .53, handleZ: .06 });
    },
  },
  'urban-suv': {
    paint: 0x537a65, radius: .37, frontPair: true, steer: .57,
    build(parts) {
      const { box, paint, lamp, axle } = parts;
      carSills(parts, .29, .47);
      paint(0, .463, .006, .949, .29, .943);
      paint(0, .62, -.313, .923, .072, .329);
      cabin(parts, .129, .658, .584, .867, .919);
      box(0, .591, -.492, .61, .106, .016, dark);
      for (const x of [-.205, -.102, 0, .102, .205]) box(x, .591, -.498, .025, .08, .004, metal);
      for (const side of sides) {
        box(side * .363, .946, .145, .041, .031, .556, metal);
        for (const z of [-.102, .39]) box(side * .363, .928, z, .044, .045, .04, dark);
        for (const z of [-axle, axle]) {
          box(side * .469, .455, z, .061, .062, .206, dark);
          for (const end of sides) box(side * .47, .375, z + end * .089, .06, .113, .032, dark);
        }
        lamp(side * .384, .616, -.49, .177, .046, .02, 0xe9fcff);
        lamp(side * .408, .584, .49, .139, .077, .02, taillight);
      }
      for (const z of [.014, .286]) box(0, .979, z, .798, .042, .038, dark);
      for (const z of [-.486, .486]) box(0, .313, z, .54, .056, .028, metal);
      plate(box, .458, 0x425b85);
    },
  },
  'sport-coupe': {
    paint: 0xb94234, radius: .33, frontPair: true, steer: .55,
    build(parts) {
      const { box, paint, lamp, glassSlope } = parts;
      carSills(parts, .171, .532);
      paint(0, .401, 0, .979, .324, .95);
      paint(0, .582, -.302, .931, .101, .338);
      paint(0, .57, .328, .946, .094, .275);
      // Sloped glass tapers toward the rear deck under the raised wing.
      const front = { y: .78, z: -.17, w: .84, h: .35, d: .22 };
      const rear = { y: .785, z: .20, w: .76, h: .34, d: .26 };
      glassSlope(0, front.y, front.z, front.w, front.h, front.d, glass, { dir: 'front' });
      glassSlope(0, rear.y, rear.z, rear.w, rear.h, rear.d, glass, { dir: 'rear' });
      box(0, .78, .02, .82, .30, .32, glass);
      paint(0, .976, -.014, .765, .048, .243);
      box(0, .789, .42, .887, .049, .098, dark);
      box(0, .816, .419, .861, .012, .074, metal);
      box(0, .239, -.488, .93, .047, .024, dark);
      box(0, .414, -.487, .53, .112, .025, dark);
      for (const side of sides) {
        box(side * .345, .696, .421, .034, .152, .039, dark);
        box(side * .427, .792, .423, .037, .091, .103, dark);
        box(side * .453, .421, .22, .075, .076, .116, dark);
        box(side * .286, .272, .49, .117, .063, .02, metal);
        lamp(side * .341, .526, -.49, .252, .044, .02, 0xe9fcff);
      }
      lamp(0, .551, .489, .889, .044, .022, taillight);
      plate(box, .419, 0x425b85);
      slopeTrim(parts, { front, rear, handleY: .53, handleZ: .08 });
    },
  },
  'luxury-suv': {
    paint: 0x536c70, radius: .39, frontPair: true, steer: .51,
    build(parts) {
      const { box, paint, lamp, glassSlope } = parts;
      carSills(parts, .24, .425);
      paint(0, .438, .004, .965, .275, .942);
      paint(0, .574, -.315, .932, .075, .332);
      paint(0, .567, .451, .942, .121, .079);
      const front = { y: .745, z: -.13, w: .84, h: .31, d: .20 };
      const rear = { y: .745, z: .32, w: .82, h: .31, d: .18 };
      glassSlope(0, front.y, front.z, front.w, front.h, front.d, glass, { dir: 'front' });
      glassSlope(0, rear.y, rear.z, rear.w, rear.h, rear.d, glass, { dir: 'rear' });
      box(0, .74, .11, .82, .29, .48, glass);
      paint(0, .926, .139, .863, .06, .633);
      box(0, .976, .13, .736, .048, .532, 0x2a414b);
      // The thin light bars span the entire fascia and tailgate.
      lamp(0, .563, -.493, .937, .026, .014, 0xecffff);
      lamp(0, .602, .493, .923, .026, .014, taillight);
      box(0, .356, -.493, .642, .074, .014, dark);
      box(0, .356, -.499, .565, .013, .002, metal);
      for (const side of sides) {
        for (const z of [-.045, .195, .427]) box(side * .436, .728, z, .024, .204, .027, dark);
        box(side * .444, .612, .11, .019, .017, .612, metal);
        for (const z of [-.032, .196]) box(side * .487, .548, z, .014, .016, .06, metal);
        box(side * .473, .681, -.205, .054, .047, .066, dark);
        lamp(side * .393, .484, -.487, .144, .044, .026, headlight);
      }
      plate(box, .439, 0x9acc76);
      slopeTrim(parts, { front, rear, handleY: .53, handleZ: .11 });
    },
  },
  'luxury-sedan': {
    paint: 0x232934, radius: .365, frontPair: true, steer: .54,
    build(parts) {
      const { box, paint, lamp, slope, glassSlope } = parts;
      carSills(parts, .218, .477);
      paint(0, .414, .005, .968, .271, .942);
      paint(0, .577, -.337, .923, .075, .292);
      paint(0, .573, .379, .923, .086, .215);
      const front = { y: .765, z: -.19, w: .84, h: .34, d: .22 };
      const rear = { y: .765, z: .28, w: .82, h: .34, d: .22 };
      glassSlope(0, front.y, front.z, front.w, front.h, front.d, glass, { dir: 'front' });
      glassSlope(0, rear.y, rear.z, rear.w, rear.h, rear.d, glass, { dir: 'rear' });
      box(0, .765, .05, .82, .29, .42, glass);
      paint(0, .966, .099, .791, .068, .376);
      slope(0, .577, .46, .90, .06, .06, 0xffffff, { dir: 'rear' });
      box(0, .515, -.492, .449, .153, .016, metal);
      box(0, .515, -.498, .409, .123, .004, dark);
      for (const y of [.47, .50, .53, .56]) box(0, y, -.499, .392, .009, .002, metal);
      for (const side of sides) {
        box(side * .435, .599, .056, .018, .02, .573, metal);
        box(side * .407, .765, -.022, .018, .184, .026, dark);
        box(side * .469, .648, -.187, .054, .054, .065, metal);
        for (const z of [-.052, .219]) box(side * .485, .543, z, .016, .021, .055, metal);
        lamp(side * .354, .551, -.488, .233, .036, .024, 0xe8f6ff);
        lamp(side * .363, .561, .489, .202, .058, .022, taillight);
      }
      plate(box, .431, 0x425b85);
      slopeTrim(parts, { front, rear, handleY: .505, handleZ: .10 });
    },
  },
  'hardcore-g': {
    paint: 0x636557, radius: .405, frontPair: true, steer: .50,
    build(parts) {
      const { box, paint, lamp, axle } = parts;
      carSills(parts, .235, .44);
      paint(0, .45, -.032, .883, .326, .876);
      paint(0, .611, -.334, .866, .104, .29);
      box(0, .75, .091, .834, .231, .617, glass);
      paint(0, .934, .103, .873, .132, .648);
      paint(0, .721, .411, .868, .293, .039);
      box(0, .57, -.49, .485, .115, .02, dark);
      for (const y of [.535, .568, .601]) box(0, y, -.499, .442, .012, .002, metal);
      // The tailgate-mounted spare faces rearward and sits above the bumper.
      box(.048, .599, .452, .37, .343, .085, rubber);
      box(.048, .599, .455, .315, .402, .085, rubber);
      box(.048, .599, .455, .405, .294, .085, rubber);
      box(.048, .599, .494, .254, .245, .012, dark);
      box(.048, .599, .499, .096, .092, .002, metal);
      for (const side of sides) {
        for (const z of [-axle, axle]) {
          box(side * .457, .494, z, .086, .065, .218, dark);
          for (const end of sides) box(side * .456, .428, z + end * .093, .088, .101, .035, dark);
        }
        for (const z of [-.213, .032, .295]) paint(side * .421, .751, z, .033, .248, .033);
        box(side * .465, .689, -.22, .07, .067, .055, dark);
        for (const z of [.044, .281]) box(side * .447, .591, z, .017, .029, .048, metal);
        lamp(side * .35, .553, -.485, .098, .123, .030, headlight);
        lamp(side * .35, .553, -.491, .126, .09, .018, headlight);
        lamp(side * .399, .443, .467, .106, .042, .036, taillight);
      }
    },
  },
  supercar: {
    paint: 0xe79824, radius: .353, frontPair: true, steer: .46,
    build(parts) {
      const { box, paint, lamp, glassSlope } = parts;
      carSills(parts, .182, .55);
      // Low nose, short cockpit, wide fenders and a slatted mid-engine deck.
      paint(0, .381, .015, .967, .284, .931);
      paint(0, .51, -.345, .938, .07, .271);
      paint(0, .566, .269, .983, .097, .408);
      const front = { y: .73, z: -.16, w: .80, h: .35, d: .22 };
      const rear = { y: .755, z: .17, w: .66, h: .29, d: .26 };
      glassSlope(0, front.y, front.z, front.w, front.h, front.d, glass, { dir: 'front' });
      glassSlope(0, rear.y, rear.z, rear.w, rear.h, rear.d, glass, { dir: 'rear' });
      box(0, .74, -.01, .72, .28, .30, glass);
      paint(0, .948, .023, .702, .104, .237);
      box(0, .607, .283, .562, .034, .262, dark);
      for (const z of [.195, .253, .311, .369]) box(0, .629, z, .549, .021, .018, metal);
      box(0, .865, .422, .944, .064, .106, dark);
      box(0, .90, .422, .915, .018, .082, metal);
      box(0, .225, -.487, .975, .054, .026, dark);
      box(0, .319, .486, .87, .138, .028, dark);
      for (const side of sides) {
        box(side * .326, .731, .422, .05, .228, .057, dark);
        box(side * .455, .87, .423, .036, .124, .115, dark);
        box(side * .469, .477, .227, .053, .087, .165, dark);
        // A rising seam traces the scissor door from sill to front hinge.
        for (let step = 0; step < 5; step++) {
          box(side * .487, .426 + step * .035, .105 - step * .038, .017, .027, .052, dark);
        }
        box(side * .473, .643, -.153, .054, .052, .065, dark);
        lamp(side * .352, .507, -.488, .204, .041, .024, 0xe5f5ff);
        lamp(side * .398, .548, .488, .144, .035, .024, taillight);
        box(side * .12, .32, .499, .098, .06, .002, metal);
      }
      slopeTrim(parts, { front, rear, handleY: .47, handleZ: .10 });
    },
  },
  'heavy-adv': {
    paint: 0x486a84, radius: .365, tireWidth: .144, steer: .48,
    build({ box, paint, lamp, axle }) {
      paint(0, .506, -.133, .519, .208, .293);
      paint(0, .615, -.228, .405, .125, .282);
      paint(0, .586, -.421, .244, .075, .158);
      box(0, .445, -.055, .385, .205, .21, dark);
      box(0, .322, -.071, .44, .043, .239, metal);
      box(0, .629, .072, .347, .063, .34, rubber);
      box(0, .676, .164, .38, .051, .169, rubber);
      box(0, .784, -.241, .964, .043, .041, dark);
      // Stepped tall windscreen above the nose and instrument cluster.
      box(0, .797, -.29, .389, .148, .05, glass);
      box(0, .909, -.276, .382, .113, .041, glass);
      box(0, .976, -.264, .341, .048, .027, reflection);
      box(0, .764, -.229, .215, .053, .08, dark);
      box(0, .784, .346, .445, .169, .205, metal);
      box(0, .86, .346, .456, .042, .215, dark);
      for (const side of sides) {
        box(side * .449, .786, -.278, .102, .063, .074, rubber);
        box(side * .083, .461, -axle, .072, .353, .047, metal);
        box(side * .285, .429, -.144, .196, .088, .134, metal);
        box(side * .342, .389, -.123, .044, .12, .164, dark);
        box(side * .346, .627, .319, .288, .206, .238, metal);
        box(side * .346, .729, .319, .299, .033, .245, dark);
        box(side * .493, .647, .319, .014, .052, .043, dark);
      }
      lamp(0, .641, -.443, .29, .068, .022, 0xe9fcff);
      lamp(0, .613, .492, .23, .041, .016, taillight);
    },
  },
  'cargo-van': {
    paint: 0xb8b5ad, radius: .31, frontPair: true, steer: .56,
    build(parts) {
      const { box, paint, lamp } = parts;
      carSills(parts, .205, .369);
      paint(0, .402, .012, .942, .321, .943);
      paint(0, .704, .215, .931, .447, .52);
      box(0, .707, -.252, .855, .284, .414, glass);
      paint(0, .562, -.379, .908, .169, .203);
      paint(0, .951, .037, .925, .098, .826);
      paint(0, .898, -.297, .903, .099, .218);
      // Body-coloured sliding doors with exposed tracks and split loading doors.
      for (const side of sides) {
        paint(side * .437, .742, -.131, .037, .326, .031);
        paint(side * .431, .767, -.412, .033, .296, .037);
        box(side * .469, .602, .214, .014, .024, .411, dark);
        for (const z of [-.018, .309]) box(side * .476, .68, z, .011, .247, .008, dark);
        box(side * .479, .659, .044, .016, .034, .069, metal);
        box(side * .467, .649, -.389, .062, .058, .046, dark);
        box(side * .2, .741, .479, .367, .29, .022, 0x9fa8a5);
        box(side * .052, .624, .492, .067, .028, .016, dark);
        lamp(side * .383, .493, -.49, .163, .084, .02, headlight);
        lamp(side * .424, .537, .49, .08, .145, .02, taillight);
      }
      box(0, .437, -.488, .54, .093, .023, dark);
      for (const y of [.416, .443, .466]) box(0, y, -.498, .476, .011, .004, metal);
      plate(box, .446, 0x425b85);
    },
  },
};

function plate(box, y, color) {
  box(0, y, .49, .245, .087, .014, dark);
  box(0, y, .498, .227, .071, .004, color);
  for (const x of [-.057, -.018, .023, .062]) {
    box(x, y, .499, .012, .041, .002, color === 0x9acc76 ? dark : cream);
  }
}

function trikeFrame({ box, paint, lamp, axle }) {
  box(0, .251, .063, .49, .113, .67, dark);
  box(0, .281, axle, .83, .047, .044, metal);
  box(0, .33, -.168, .53, .066, .29, dark);
  paint(0, .418, -.312, .244, .079, .214);
  box(0, .381, .011, .345, .168, .135, dark);
  box(0, .485, -.024, .45, .08, .196, rubber);
  box(0, .539, .046, .45, .136, .048, rubber);
  box(0, .25, .49, .83, .054, .02, dark);
  for (const side of sides) {
    box(side * .077, .357, -axle, .038, .24, .036, metal);
    lamp(side * .314, .292, .492, .133, .059, .016, taillight);
  }
}

function openBed({ box, paint }, width, z, floor, rail, length) {
  const wallY = (floor + rail) / 2, wallHeight = rail - floor;
  paint(0, .322, z, width, .062, length);
  box(0, .355, z, width - .1, .014, length - .028, 0x49626a);
  for (const side of sides) {
    paint(side * (width / 2 - .024), wallY, z, .048, wallHeight + .028, length);
    paint(side * (width / 2 - .029), rail, z, .058, .024, length);
    for (const rib of [-.30, 0, .30]) {
      box(side * (width / 2 - .006), wallY, z + rib * length, .011, wallHeight, .023, metal);
    }
    paint(0, wallY, z + side * (length / 2 - .009), width, wallHeight + .028, .018);
  }
  box(0, rail - .035, z + length / 2 - .004, .114, .026, .012, metal);
}

function carSills({ box, axle }, y, clearance) {
  box(0, y + .018, 0, .83, .13, .84, dark);
  for (const side of sides) {
    box(side * .43, y - .009, 0, .114, .072, .51, dark);
    box(0, y + .037, side * .482, .94, .092, .036, dark);
    for (const z of [-axle, axle]) {
      box(side * .459, clearance, z, .082, .037, .188, dark);
    }
  }
}

function cabin(parts, z, length, bottom, top, roof) {
  const { box, glassSlope } = parts;
  const frontZ = z - length / 2, rearZ = z + length / 2;
  const depth = length * .28, height = top - bottom, y = (bottom + top) / 2;
  glassSlope(0, y, frontZ + depth / 2, .82, height, depth, glass, { dir: 'front' });
  glassSlope(0, y, rearZ - depth / 2, .82, height, depth, glass, { dir: 'rear' });
  box(0, y, z, .82, height, length * .58, glass);
  box(0, (top + roof) / 2, z, .845, roof - top, length + .032, cream);
  for (const side of sides) {
    for (const offset of [-.48, 0, .48]) {
      box(side * .411, (bottom + top) / 2, z + offset * length, .026, top - bottom, .024, cream);
    }
    box(side * .412, top - .025, z - length * .23, .014, .019, length * .36, reflection);
    box(side * .473, bottom + .048, z - length * .35, .054, .048, .061, dark);
  }
  box(-.13, bottom + height * .87, frontZ + depth * .85 - .01, .37, .016, .010, reflection);
}

const clamp = (value, min, max) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : 0;

function createVoxelModel(spec) {
  const { id, dimensions: { width, height, length, wheelbase, trackWidth } } = spec;
  const design = designs[id];
  const root = new THREE.Group(), frame = new THREE.Group();
  root.add(frame);
  const geometry = new THREE.BoxGeometry();
  const surface = new THREE.MeshStandardMaterial({ roughness: .76 });
  const paintSurface = new THREE.MeshStandardMaterial({ roughness: .39, metalness: .15 });
  const batches = [], rigid = [], painted = [], lamps = [], paintSlopes = [], glassSlopes = [];
  const local = new THREE.Object3D(), color = new THREE.Color();

  function part(list, x, y, z, w, h, d, hex) {
    list.push([x * width, y * height, z * length, w * width, h * height, d * length, hex]);
  }
  function slopePart(list, x, y, z, w, h, d, hex = 0xffffff, { dir = 'front' } = {}) {
    list.push([x * width, y * height, z * length, w * width, h * height, d * length,
      hex ?? 0xffffff, dir === 'rear' ? 'rear' : 'front']);
  }

  design.build({
    box: part.bind(null, rigid), paint: part.bind(null, painted), lamp: part.bind(null, lamps),
    slope: slopePart.bind(null, paintSlopes), glassSlope: slopePart.bind(null, glassSlopes),
    axle: wheelbase / (2 * length), wheelY: design.radius / height, wheelZ: design.radius / length,
  });
  const glow = lamps.length ? new THREE.MeshBasicMaterial() : null;

  function batch(parent, name, parts, material, primitive = geometry) {
    if (!parts.length) return;
    const mesh = new THREE.InstancedMesh(primitive, material, parts.length);
    mesh.name = name;
    mesh.raycast = () => {};
    parts.forEach(([x, y, z, w, h, d, hex = 0xffffff, dir], index) => {
      local.position.set(x, y, z);
      local.scale.set(w, h, d);
      local.rotation.set(0, dir === 'rear' ? Math.PI : 0, 0);
      local.updateMatrix();
      mesh.setMatrixAt(index, local.matrix);
      mesh.setColorAt(index, color.setHex(hex));
    });
    mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    parent.add(mesh);
    batches.push(mesh);
  }

  batch(frame, 'body', rigid, surface);
  batch(frame, 'paint', painted, paintSurface);
  batch(frame, 'lamps', lamps, glow);
  const wedgeGeometry = paintSlopes.length || glassSlopes.length ? createWedgeGeometry() : null;
  if (wedgeGeometry) {
    batch(frame, 'paint-slope', paintSlopes, paintSurface, wedgeGeometry);
    batch(frame, 'glass-slope', glassSlopes, surface, wedgeGeometry);
  }
  const radius = design.radius;
  const tireWidth = design.tireWidth ?? (trackWidth ? width - trackWidth : Math.min(.12, width * .22));
  const diameter = radius * 2;
  // Chamfer the tread silhouette with three overlapping cuboids.
  const tread = [[diameter, diameter * .56], [diameter * .82, diameter * .82], [diameter * .56, diameter]];
  const wheels = [];
  for (const front of [true, false]) {
    const pairs = trackWidth > 0 && (!front || design.frontPair);
    for (const x of pairs ? [-trackWidth / 2, trackWidth / 2] : [0]) {
      const wheel = new THREE.Group(), hub = new THREE.Group();
      wheel.name = `wheel-${front ? 'front' : 'rear'}-${x < 0 ? 'left' : x > 0 ? 'right' : 'center'}`;
      wheel.position.set(x, radius, (front ? -1 : 1) * wheelbase / 2);
      frame.add(wheel);
      wheel.add(hub);
      batch(wheel, 'tread', tread.map(([h, d]) => [0, 0, 0, tireWidth, h, d, rubber]), surface);
      const hubSide = tireWidth * .48;
      batch(hub, 'hub', sides.flatMap(side => [
        [side * hubSide, 0, 0, tireWidth * .04, radius * 1.17, radius * .86, metal],
        [side * hubSide, 0, 0, tireWidth * .04, radius * .86, radius * 1.17, metal],
        [side * hubSide, 0, 0, tireWidth * .04, radius * .26, radius * 1.02, dark],
      ]), surface);
      wheels.push({ wheel, hub, front });
    }
  }

  let roll = 0;
  const normal = new THREE.Vector3(), inverse = new THREE.Quaternion();
  function update({ distance = 0, steer = 0, lean = 0, pitch = 0, nightWeight = 0 } = {}) {
    steer = clamp(steer, -design.steer, design.steer);
    lean = clamp(lean, -.31, .31);
    pitch = clamp(pitch, -.29, .29);
    if (spec.chassis === 'cargo-trike' || spec.chassis === 'urban-four-wheel') lean = pitch = 0;
    frame.rotation.set(pitch, 0, lean);
    normal.set(0, 1, 0).applyQuaternion(inverse.copy(frame.quaternion).invert());
    if (Number.isFinite(distance)) roll = (roll - distance / radius) % (2 * Math.PI);
    let floor = Infinity;
    for (const { wheel, hub, front } of wheels) {
      const yaw = front ? steer : 0;
      wheel.rotation.y = yaw;
      hub.rotation.x = roll;
      const x = normal.x * Math.cos(yaw) - normal.z * Math.sin(yaw);
      const z = normal.x * Math.sin(yaw) + normal.z * Math.cos(yaw);
      const drop = Math.max(...tread.map(([h, d]) =>
        (Math.abs(x) * tireWidth + Math.abs(normal.y) * h + Math.abs(z) * d) / 2));
      floor = Math.min(floor, normal.dot(wheel.position) - drop);
    }
    frame.position.y = -floor;
    glow?.color.setScalar(Math.max(.2, clamp(nightWeight, 0, 1)));
  }

  function setLoadout({ paint } = {}) {
    if (id === 'changsha-taxi' && paint === 'green-white') paint = 0x28896c;
    if (typeof paint === 'string' && /^#[\da-f]{6}$/i.test(paint)) paint = Number.parseInt(paint.slice(1), 16);
    paintSurface.color.setHex(Number.isInteger(paint) && paint >= 0 && paint <= 0xffffff ? paint : design.paint);
  }

  update();
  return { root, frame, geometry, lampParts: lamps, update, setLoadout, dispose() {
    root.clear();
    batches.forEach(mesh => mesh.dispose());
    geometry.dispose();
    wedgeGeometry?.dispose();
    surface.dispose();
    paintSurface.dispose();
    glow?.dispose();
  } };
}

// Measure visible stock parts in the neutral pose. The adapter keeps the legacy
// articulation and loadout logic intact while fitting its stock visual envelope.
function fitLegacyModel(visual, model, { width, height, length }) {
  model.root.updateMatrixWorld(true);
  const bounds = new THREE.Box3(), instance = new THREE.Matrix4(), point = new THREE.Vector3();
  model.root.traverseVisible(mesh => {
    if (!mesh.isInstancedMesh) return;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, instance);
      instance.premultiply(mesh.matrixWorld);
      for (const x of sides) for (const y of sides) for (const z of sides) {
        bounds.expandByPoint(point.set(x / 2, y / 2, z / 2).applyMatrix4(instance));
      }
    }
  });
  const size = bounds.getSize(new THREE.Vector3());
  visual.scale.set(width / size.x, height / size.y, length / size.z);
  visual.position.y = -bounds.min.y * visual.scale.y;
}

export function createVehicleModel(vehicleId, { loadout } = {}) {
  const spec = vehicleSpec(vehicleId);
  if (!spec) throw new RangeError(`Unknown vehicle: ${String(vehicleId)}`);
  const root = new THREE.Group(), visual = new THREE.Group(), parked = new THREE.Group();
  root.name = vehicleId;
  parked.name = `parked-${vehicleId}`;
  root.rotation.order = 'YXZ';
  const model = vehicleId === 'bike' ? createBikeModel()
    : vehicleId === 'scooter' ? createScooterModel() : createVoxelModel(spec);
  if (vehicleId === 'bike' || vehicleId === 'scooter') fitLegacyModel(visual, model, spec.dimensions);
  visual.add(model.root);
  root.add(visual);
  const isLegacy = vehicleId === 'bike' || vehicleId === 'scooter';
  const fxGround = isLegacy ? new THREE.Group() : visual;
  if (isLegacy) {
    fxGround.name = 'fx-ground';
    fxGround.scale.set(1 / visual.scale.x, 1 / visual.scale.y, 1 / visual.scale.z);
    fxGround.position.y = -visual.position.y / visual.scale.y;
    visual.add(fxGround);
  }
  let sharedGeometry = model.geometry;
  if (!sharedGeometry) {
    model.root.traverse(node => {
      if (!sharedGeometry && node.isMesh && node.geometry?.type === 'BoxGeometry') sharedGeometry = node.geometry;
    });
  }
  const feedbackFx = createVehicleFeedbackFx({
    spec,
    bodyParent: model.frame ?? fxGround,
    groundParent: fxGround,
    sharedGeometry,
    lampParts: model.lampParts,
  });
  let disposed = false;

  // The shared bike has faceted tires and rotates its whole model when leaning.
  // Project the animated instance boxes onto Y in the adapter's ground frame.
  const bikeMatrix = vehicleId === 'bike' ? new THREE.Matrix4() : null;
  const bikeParts = bikeMatrix ? model.root.children : null;
  function groundBike() {
    if (!bikeMatrix) return;
    model.root.updateMatrix();
    let bottom = Infinity;
    for (const mesh of bikeParts) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, bikeMatrix);
        const { elements: m } = bikeMatrix.premultiply(model.root.matrix);
        bottom = Math.min(bottom, m[13] - (Math.abs(m[1]) + Math.abs(m[5]) + Math.abs(m[9])) / 2);
      }
    }
    visual.position.y = -bottom * visual.scale.y;
  }

  function update(pose) {
    if (disposed) return;
    const isParked = Boolean(parked.parent);
    model.update(isParked ? { ...pose, distance: 0, steer: 0, lean: 0, pitch: 0, speed: 0 } : pose);
    groundBike();
    if (isLegacy) fxGround.position.y = -visual.position.y / visual.scale.y;
    feedbackFx.update(pose, { parked: isParked });
  }

  function park() {
    if (disposed || !root.parent || parked.parent) return;
    update();
    // The scooter provides a grounded kickstand pose. Keep the bike upright
    // in the common parking anchor so its legacy visual tilt stays optional.
    if (vehicleId === 'scooter') model.park();
    parked.position.copy(root.position);
    parked.rotation.y = root.rotation.y;
    root.parent.add(parked);
    parked.add(visual);
    feedbackFx.update({}, { parked: true });
  }

  function unpark() {
    if (disposed || !parked.parent) return;
    model.unpark?.();
    root.add(visual);
    parked.removeFromParent();
  }

  function setLoadout(next) {
    if (!disposed) model.setLoadout?.(next ?? undefined);
  }

  function dispose() {
    if (disposed) return;
    unpark();
    disposed = true;
    feedbackFx.dispose();
    model.dispose();
    visual.clear();
    root.clear();
    root.removeFromParent();
  }

  setLoadout(loadout);
  return {
    vehicleId,
    chassis: spec.chassis,
    root,
    update,
    park,
    unpark,
    setLoadout,
    getFeedbackState: feedbackFx.getState,
    dispose,
  };
}
