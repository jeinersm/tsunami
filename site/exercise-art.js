// @ts-check
// The drawings on Train at home: a player in a sweatband, in two or three positions per exercise, and the same positions
// played as a loop when someone asks to see it move. A pose names where the hips, chest, hands and feet are; the knees
// and elbows are worked out from the length of the limbs, so every position in between is one a body can make.
import { EXERCISES } from "./home-exercises.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";
import { svg } from "./pool-svg.js?v=__BUILD__";

const THIGH = 30, SHIN = 30, UPPER = 20, FORE = 20, FLOOR = 151;
// The sweatbands are the pride colors, one for each kind of exercise, with the trans flag's pink and blue for the last two.
const BANDS = {
  warm: "#e54a44",
  legs: "#f28a37",
  push: "#f0cb4b",
  pull: "#5aae6e",
  core: "#438bc9",
  power: "#8d61bd",
  ball: "#f5a9b8",
  stretch: "#5bcefa",
};
const BALL = "#f2c230", BAND = "#c0362c", BELL = "#4a3f6b";

/** The team in the drawings. Hair, build and suit are mixed on purpose, so nobody has to look one way to be in here.
 * trunk, leg and arm are how thick each is, wide and hips are half the shoulders and hips from the front, waist is how
 * far it curves in, and bust shows from the side.
 * @typedef {{ hair: string, color: string, suit: string, trunk: number, leg: number, arm: number, wide: number,
 *   hips: number, waist?: number, bust?: number, beard?: boolean }} Player */
/** @type {Player[]} */
const TEAM = [
  { hair: "tail", color: "#6b3a1e", suit: "one", trunk: 14, leg: 11, arm: 7, wide: 8, hips: 8, waist: 3, bust: 5 },
  { hair: "short", color: "#1f1a1a", suit: "brief", trunk: 15, leg: 11, arm: 8, wide: 11, hips: 6 },
  { hair: "curls", color: "#4a2617", suit: "top", trunk: 16, leg: 13, arm: 8, wide: 9, hips: 9, waist: 3, bust: 6 },
  { hair: "bob", color: "#c2417c", suit: "shorts", trunk: 15, leg: 11, arm: 7.5, wide: 9, hips: 7, waist: 1 },
  { hair: "bun", color: "#d79a2b", suit: "one", trunk: 19, leg: 14, arm: 9, wide: 10, hips: 10, waist: 1, bust: 6 },
  { hair: "none", color: "#6b3a1e", suit: "brief", trunk: 19, leg: 13, arm: 9.5, wide: 12, hips: 8, beard: true },
  { hair: "braid", color: "#1f1a1a", suit: "top", trunk: 13, leg: 10, arm: 7, wide: 8, hips: 7, waist: 2, bust: 4 },
  { hair: "long", color: "#a8431f", suit: "shorts", trunk: 15, leg: 12, arm: 8, wide: 10, hips: 7 },
  { hair: "short", color: "#8f979b", suit: "one", trunk: 16, leg: 11.5, arm: 7.5, wide: 9, hips: 9, waist: 2, bust: 5 },
];

/** A point. @typedef {[number, number]} P */
/** h hips, c chest, n and f the near and far hand, a and b the near and far foot. kn, kf, en and ef put a knee or elbow
 * somewhere exact. kb and eb say which way they bend. arch curves the back.
 * @typedef {{ h: P, c: P, n: P, f?: P, a: P, b?: P, kn?: P, kf?: P, en?: P, ef?: P, kb?: number, eb?: number,
 *   head?: P, ball?: P, arch?: number }} Pose */
/** @typedef {{ front?: boolean, above?: boolean, chair?: P, wall?: number, post?: P, band?: string,
 *   bell?: { at: string, up?: boolean, end?: boolean },
 *   still?: number[], arrow?: string, says: string[], poses: Pose[] }} Drawing */

/** @type {Pose} */
const STAND = { h: [95, 88], c: [95, 48], n: [100, 87], f: [92, 87], a: [97, 147], b: [93, 147] };
/** @type {Pose} */
const PLANK = { h: [101, 124], c: [139, 111], n: [141, 148], a: [45, 144] };
/** @type {Pose} */
const LOW = { h: [102, 138], c: [141, 133], n: [141, 148], a: [45, 144] };
/** @type {Pose} */
const FOURS = { h: [85, 117], c: [124, 111], n: [124, 148], a: [56, 147] };
/** @type {Pose} */
const FRONT = { h: [100, 88], c: [100, 48], n: [118, 86], f: [82, 86], a: [108, 147], b: [92, 147] };
/** @type {Pose} */
const BACK = { h: [102, 143], c: [62, 143], head: [43, 142], n: [98, 146], a: [131, 147] };
/** @type {Pose} */
const BRIDGE = { h: [99, 122], c: [64, 140], head: [44, 143], n: [98, 146], a: [131, 147] };
/** @type {Pose} */
const KNEEL = { h: [90, 117], c: [90, 77], n: [96, 114], a: [61, 147] };
/** Bent forward from the hips, feet under the shoulders. @type {Pose} */
const LEAN = { h: [74, 92], c: [108, 72], n: [108, 111], f: [104, 111], a: [80, 147], b: [74, 147] };
/** @type {Pose[]} */
const PRESS = [
  { ...FRONT, n: [124, 45], f: [76, 45], en: [122, 64], ef: [78, 64], a: [116, 147], b: [84, 147] },
  { ...FRONT, n: [120, 13], f: [80, 13], a: [116, 147], b: [84, 147] },
];

/** @type {Record<string, Drawing>} */
export const ART = {
  march: {
    says: ["Stand tall", "Knee up, reach up"],
    arrow: "a",
    poses: [STAND, { ...STAND, a: [124, 117], n: [82, 84], f: [112, 14] }],
  },
  hipSwitch: {
    front: true,
    says: ["Knees to one side", "Knees up", "Roll to the other side"],
    still: [0, 2],
    arrow: "kn",
    poses: [
      {
        h: [100, 130],
        c: [100, 92],
        n: [132, 140],
        f: [68, 140],
        a: [130, 147],
        b: [62, 147],
        kn: [92, 142],
        kf: [46, 138],
      },
      {
        h: [100, 130],
        c: [100, 92],
        n: [132, 140],
        f: [68, 140],
        a: [134, 147],
        b: [66, 147],
        kn: [126, 116],
        kf: [74, 116],
      },
      {
        h: [100, 130],
        c: [100, 92],
        n: [132, 140],
        f: [68, 140],
        a: [138, 147],
        b: [70, 147],
        kn: [154, 138],
        kf: [108, 142],
      },
    ],
  },
  inchworm: {
    says: ["Fold and touch the floor", "Walk your hands out"],
    arrow: "n",
    poses: [
      { h: [55, 88], c: [84, 114], n: [90, 147], a: [45, 147] },
      PLANK,
    ],
  },
  wallSlide: {
    wall: 131,
    says: ["Forearms on the wall", "Slide up"],
    arrow: "n",
    poses: [
      { ...STAND, c: [99, 48], n: [127, 32], f: [127, 34] },
      { ...STAND, c: [99, 48], n: [126, 18], f: [126, 20] },
    ],
  },
  pullApart: {
    front: true,
    band: "hands",
    says: ["Arms out in front", "Pull to your chest"],
    arrow: "n",
    poses: [
      { ...FRONT, n: [110, 62], f: [90, 62], en: [115, 56], ef: [85, 56] },
      { ...FRONT, n: [151, 52], f: [49, 52] },
    ],
  },
  plusPushUp: {
    says: ["Let your chest sink", "Push the floor away"],
    arrow: "c",
    poses: [{ ...FOURS, c: [124, 114], arch: 9 }, { ...FOURS, c: [124, 108], arch: -12 }],
  },
  openBook: {
    above: true,
    says: ["Arms together", "Open the top arm"],
    arrow: "n",
    poses: [
      { h: [82, 96], c: [122, 96], n: [128, 58], f: [122, 58], a: [57, 70], b: [54, 74], kb: -1 },
      { h: [82, 96], c: [122, 96], n: [130, 135], f: [122, 58], a: [57, 70], b: [54, 74], kb: -1, eb: 1 },
    ],
  },
  squat: {
    says: ["Stand tall", "Sit back, heels down"],
    arrow: "h",
    poses: [STAND, { h: [72, 122], c: [98, 92], n: [137, 90], f: [137, 93], a: [97, 147], b: [93, 147] }],
  },
  splitSquat: {
    says: ["Long step", "Drop your back knee"],
    arrow: "h",
    poses: [
      { h: [97, 94], c: [97, 54], n: [100, 91], a: [126, 147], b: [66, 144] },
      { h: [97, 118], c: [97, 78], n: [100, 115], a: [126, 147], b: [66, 144] },
    ],
  },
  lateralLunge: {
    front: true,
    says: ["Stand tall", "Sit into one hip"],
    arrow: "h",
    poses: [FRONT, { h: [128, 120], c: [120, 81], n: [127, 96], f: [115, 96], a: [142, 147], b: [66, 147] }],
  },
  hinge: {
    says: ["Balance on one leg", "Hips back, back flat"],
    arrow: "b",
    poses: [
      { ...STAND, b: [82, 143] },
      { h: [83, 92], c: [121, 82], n: [124, 121], f: [121, 121], a: [97, 147], b: [25, 84] },
    ],
  },
  bridge: { says: ["Feet flat", "Lift your hips"], arrow: "h", poses: [BACK, BRIDGE] },
  hamWalkout: {
    says: ["Hips up", "Walk your heels out"],
    arrow: "a",
    poses: [BRIDGE, { ...BRIDGE, h: [100, 130], c: [63, 142], a: [156, 147] }],
  },
  adductor: {
    chair: [122, 114],
    says: ["Top leg on the chair", "Press down, hips up"],
    arrow: "h",
    poses: [
      { h: [100, 139], c: [62, 126], n: [92, 130], f: [83, 148], ef: [62, 146], a: [156, 110], b: [157, 147] },
      { h: [100, 122], c: [62, 118], n: [92, 114], f: [83, 148], ef: [64, 146], a: [156, 110], b: [155, 140] },
    ],
  },
  seatedEgg: {
    front: true,
    chair: [78, 118],
    says: ["One foot sweeps in", "", "Then the other", ""],
    still: [0, 2],
    arrow: "a",
    poses: [
      {
        h: [100, 112],
        c: [100, 72],
        n: [130, 92],
        f: [70, 92],
        kn: [130, 110],
        kf: [70, 110],
        a: [110, 134],
        b: [48, 132],
      },
      {
        h: [100, 112],
        c: [100, 72],
        n: [126, 94],
        f: [74, 94],
        kn: [130, 110],
        kf: [70, 110],
        a: [128, 142],
        b: [62, 124],
      },
      {
        h: [100, 112],
        c: [100, 72],
        n: [130, 92],
        f: [70, 92],
        kn: [130, 110],
        kf: [70, 110],
        a: [152, 132],
        b: [90, 134],
      },
      {
        h: [100, 112],
        c: [100, 72],
        n: [126, 94],
        f: [74, 94],
        kn: [130, 110],
        kf: [70, 110],
        a: [138, 124],
        b: [72, 142],
      },
    ],
  },
  wideHold: {
    front: true,
    says: ["Feet wide", "Sink and hold, hands up"],
    arrow: "h",
    poses: [
      { ...FRONT, h: [100, 96], c: [100, 56], n: [118, 93], f: [82, 93], a: [138, 147], b: [62, 147] },
      { h: [100, 119], c: [100, 79], n: [134, 54], f: [66, 54], a: [138, 147], b: [62, 147] },
    ],
  },
  pushUp: { says: ["Straight line", "Lower your chest"], arrow: "c", poses: [PLANK, LOW] },
  press: {
    front: true,
    band: "feet",
    says: ["Stand on the band, hands at your shoulders", "Press straight up"],
    arrow: "n",
    poses: PRESS,
  },
  row: {
    chair: [120, 110],
    band: "near",
    post: [86, 147],
    says: ["Stand on the band", "Pull to your hip"],
    arrow: "n",
    poses: [
      { h: [72, 92], c: [106, 72], n: [106, 111], f: [128, 107], a: [68, 147], b: [86, 147] },
      { h: [72, 92], c: [106, 72], n: [88, 90], f: [128, 107], a: [68, 147], b: [86, 147] },
    ],
  },
  rotation: {
    front: true,
    band: "near",
    post: [22, 70],
    says: ["Elbow at your side", "Turn your forearm out"],
    arrow: "n",
    poses: [{ ...FRONT, en: [115, 68], n: [96, 70] }, { ...FRONT, en: [115, 68], n: [136, 68] }],
  },
  ytw: {
    front: true,
    above: true,
    says: ["Y", "T", "W"],
    poses: [
      { h: [100, 98], c: [100, 58], n: [138, 26], f: [62, 26], a: [108, 156], b: [92, 156] },
      { h: [100, 98], c: [100, 58], n: [151, 58], f: [49, 58], a: [108, 156], b: [92, 156] },
      {
        h: [100, 98],
        c: [100, 58],
        n: [138, 50],
        f: [62, 50],
        en: [128, 70],
        ef: [72, 70],
        a: [108, 156],
        b: [92, 156],
      },
    ],
  },
  swimPull: {
    wall: 184,
    band: "near",
    post: [183, 14],
    says: ["Arms straight out", "Pull down to your thighs"],
    arrow: "n",
    poses: [
      { ...STAND, h: [76, 88], c: [84, 49], n: [122, 38], a: [80, 147], b: [74, 147] },
      { ...STAND, h: [76, 88], c: [86, 49], n: [90, 88], a: [80, 147], b: [74, 147] },
    ],
  },
  deadBug: {
    says: ["Arms and knees up", "Opposite arm and leg out"],
    arrow: "a",
    poses: [
      { ...BACK, n: [66, 104], f: [60, 104], a: [132, 113], b: [128, 111] },
      { ...BACK, n: [66, 104], f: [24, 133], a: [161, 137], b: [128, 111] },
    ],
  },
  sidePlank: {
    says: ["Elbow under shoulder", "Lift into a straight line"],
    arrow: "h",
    poses: [
      { h: [100, 144], c: [62, 128], n: [92, 136], f: [83, 148], ef: [62, 146], a: [159, 146], b: [159, 146] },
      { h: [99, 130], c: [62, 118], n: [64, 79], f: [83, 148], ef: [64, 146], a: [156, 146], b: [156, 146] },
    ],
  },
  bearTaps: {
    says: ["Knees an inch up", "Tap your shoulder"],
    arrow: "n",
    poses: [
      { ...FOURS, h: [85, 111], c: [124, 110], a: [58, 143] },
      { ...FOURS, h: [85, 111], c: [124, 110], n: [134, 116], f: [124, 148], a: [58, 143] },
    ],
  },
  hollow: {
    says: ["Lie flat", "Shoulders and legs up"],
    arrow: "a",
    poses: [
      { ...BACK, a: [161, 146] },
      { ...BACK, c: [66, 131], head: [50, 121], n: [104, 126], a: [157, 121] },
    ],
  },
  chop: {
    front: true,
    band: "near",
    post: [18, 72],
    says: ["Hands toward the band", "Turn away from it"],
    arrow: "n",
    poses: [
      {
        h: [100, 116],
        c: [100, 76],
        n: [80, 80],
        f: [74, 80],
        kn: [122, 118],
        a: [124, 147],
        kf: [90, 145],
        b: [80, 147],
      },
      {
        h: [100, 116],
        c: [102, 76],
        n: [146, 76],
        f: [138, 80],
        kn: [122, 118],
        a: [124, 147],
        kf: [90, 145],
        b: [80, 147],
      },
    ],
  },
  squatJump: {
    says: ["Dip quickly", "Jump, then land softly"],
    arrow: "h",
    poses: [
      { h: [76, 114], c: [100, 82], n: [70, 104], a: [97, 147], b: [93, 147] },
      { h: [95, 76], c: [95, 38], n: [108, 6], f: [104, 6], a: [95, 134], b: [91, 133] },
    ],
  },
  skater: {
    front: true,
    says: ["Land on one leg", "", "Jump to the other"],
    still: [0, 2],
    arrow: "h",
    poses: [
      { h: [68, 104], c: [78, 66], n: [100, 92], f: [52, 86], a: [104, 136], b: [62, 147] },
      { h: [100, 86], c: [100, 46], n: [132, 62], f: [68, 62], a: [118, 138], b: [82, 138] },
      { h: [132, 104], c: [122, 66], n: [148, 86], f: [100, 92], a: [138, 147], b: [96, 136] },
    ],
  },
  fastPushUp: {
    says: ["Lower with control", "Push up fast"],
    arrow: "c",
    poses: [LOW, { ...PLANK, h: [101, 121], c: [139, 104], n: [143, 140] }],
  },
  sprawl: {
    says: ["Start face down", "Hands and feet under you", "Up with high hands"],
    arrow: "h",
    poses: [
      { h: [88, 143], c: [128, 141], n: [134, 147], a: [30, 146] },
      { h: [78, 112], c: [112, 96], n: [124, 134], a: [92, 147], b: [84, 147] },
      { ...STAND, n: [112, 14], f: [104, 12], a: [122, 118] },
    ],
  },
  intervals: {
    says: ["Mountain climbers: one knee in", "Switch, fast"],
    arrow: "b",
    poses: [
      { h: [98, 111], c: [138, 107], n: [141, 147], a: [44, 143], b: [110, 141] },
      { h: [98, 111], c: [138, 107], n: [141, 147], a: [110, 141], b: [44, 143] },
    ],
  },
  wallSit: {
    says: ["Back on the wall", "Slide down and hold"],
    arrow: "h",
    wall: 58,
    poses: [
      { h: [76, 93], c: [76, 53], n: [84, 91], f: [80, 91], a: [104, 146], b: [100, 146] },
      {
        h: [76, 118],
        c: [76, 78],
        n: [104, 104],
        f: [102, 104],
        a: [106, 147],
        kn: [106, 118],
        b: [103, 147],
        kf: [103, 118],
      },
    ],
  },
  tuck: {
    says: ["Knees soft, hands forward", "Sink into a tuck"],
    arrow: "h",
    poses: [
      { h: [86, 98], c: [98, 60], n: [126, 80], f: [124, 82], a: [97, 147], b: [93, 147], eb: -1 },
      { h: [72, 116], c: [106, 95], n: [138, 98], f: [136, 101], a: [97, 147], b: [93, 147], eb: -1 },
    ],
  },
  balance: {
    says: ["Stand on one leg", "Sit back and reach"],
    arrow: "b",
    poses: [
      { ...STAND, h: [95, 89], b: [110, 134], n: [114, 76], f: [80, 78] },
      { h: [82, 101], c: [92, 63], a: [97, 147], b: [138, 144], n: [128, 72], f: [126, 76] },
    ],
  },
  run: {
    says: ["Quick knee", "Switch"],
    arrow: "b",
    poses: [
      { h: [95, 88], c: [98, 48], n: [76, 70], f: [126, 58], a: [112, 126], kn: [122, 101], b: [92, 147], eb: -1 },
      { h: [95, 88], c: [98, 48], n: [126, 58], f: [76, 70], a: [92, 147], b: [112, 126], kf: [122, 101], eb: -1 },
    ],
  },
  jacks: {
    front: true,
    says: ["Feet together", "Jump wide, arms up"],
    arrow: "n",
    poses: [FRONT, { h: [100, 92], c: [100, 52], n: [128, 20], f: [72, 20], a: [130, 146], b: [70, 146] }],
  },
  climbers: {
    says: ["One knee in", "Switch"],
    arrow: "b",
    poses: [
      { h: [98, 111], c: [138, 107], n: [141, 147], a: [44, 143], b: [110, 141] },
      { h: [98, 111], c: [138, 107], n: [141, 147], a: [110, 141], b: [44, 143] },
    ],
  },
  sideHops: {
    front: true,
    says: ["Land soft", "", "Hop across"],
    still: [0, 2],
    arrow: "h",
    poses: [
      { h: [62, 102], c: [68, 63], n: [94, 78], f: [42, 80], a: [72, 147], b: [58, 147] },
      { h: [100, 82], c: [100, 42], n: [126, 62], f: [74, 62], a: [106, 136], b: [94, 136] },
      { h: [138, 102], c: [132, 63], n: [158, 80], f: [106, 78], a: [142, 147], b: [128, 147] },
    ],
  },
  ballFingers: {
    says: ["Palm down, let go, catch", "Roll under and lift"],
    arrow: "n",
    poses: [
      { ...STAND, n: [134, 50], ball: [138, 60] },
      { ...STAND, n: [114, 26], ball: [115, 15] },
    ],
  },
  ballBack: {
    says: ["Elbow on the floor", "Flick it straight up"],
    arrow: "ball",
    poses: [
      { ...BACK, en: [67, 144], n: [66, 124], f: [44, 128], ball: [66, 114] },
      { ...BACK, en: [67, 144], n: [65, 121], f: [44, 128], ball: [66, 46] },
    ],
  },
  ballWall: {
    wall: 184,
    says: ["Elbow high, ball back", "Turn and throw"],
    arrow: "ball",
    poses: [
      {
        h: [82, 89],
        c: [78, 50],
        en: [60, 46],
        n: [58, 26],
        f: [112, 58],
        a: [68, 146],
        b: [104, 147],
        ball: [55, 17],
      },
      { h: [88, 89], c: [94, 50], n: [130, 38], f: [86, 80], a: [66, 145], b: [104, 147], ball: [168, 34] },
    ],
  },
  ballFakes: {
    says: ["Ball back, elbow high", "Start to throw, then stop"],
    arrow: "ball",
    poses: [
      { ...KNEEL, en: [72, 74], n: [70, 54], f: [122, 86], ball: [67, 45] },
      { ...KNEEL, c: [94, 77], n: [122, 58], f: [104, 108], ball: [127, 49] },
    ],
  },
  hipFlexor: {
    says: ["Half kneel", "Hips forward, reach up"],
    arrow: "h",
    poses: [
      { h: [88, 117], c: [88, 77], n: [96, 112], a: [118, 147], b: [59, 147] },
      { h: [102, 121], c: [98, 82], n: [106, 116], f: [94, 43], a: [118, 147], b: [55, 147] },
    ],
  },
  rockBack: {
    front: true,
    above: true,
    says: ["One leg out to the side", "Rock your hips back"],
    arrow: "h",
    poses: [
      { h: [100, 90], c: [100, 52], n: [112, 22], f: [88, 22], a: [164, 92], b: [94, 128], kf: [94, 98] },
      { h: [100, 118], c: [100, 78], n: [114, 40], f: [86, 40], a: [160, 94], b: [94, 132], kf: [92, 100] },
    ],
  },
  cornerReach: {
    front: true,
    says: ["Ready position", "Lunge and reach to the corner"],
    arrow: "n",
    poses: [
      { h: [84, 112], c: [84, 72], n: [116, 62], f: [52, 62], a: [112, 147], b: [56, 147] },
      { h: [114, 114], c: [122, 75], n: [160, 50], f: [146, 42], a: [140, 147], b: [56, 147] },
    ],
  },
  wallBlock: {
    wall: 184,
    says: ["Push the ball at the wall", "Stop it with both palms"],
    arrow: "ball",
    poses: [
      { h: [72, 104], c: [84, 66], n: [122, 60], f: [122, 64], a: [92, 147], b: [64, 147], ball: [172, 50] },
      { h: [72, 104], c: [82, 66], n: [116, 46], f: [116, 52], a: [92, 147], b: [64, 147], ball: [126, 48] },
    ],
  },
  // The same exercises for someone with no band.
  "rotation-dumbbells": {
    says: ["Lie on your side, weight at your belly", "Lift it toward the ceiling"],
    arrow: "n",
    poses: [
      {
        h: [100, 136],
        c: [62, 134],
        head: [44, 138],
        n: [98, 140],
        en: [82, 130],
        f: [30, 146],
        a: [156, 144],
        b: [152, 147],
      },
      {
        h: [100, 136],
        c: [62, 134],
        head: [44, 138],
        n: [84, 108],
        en: [82, 130],
        f: [30, 146],
        a: [156, 144],
        b: [152, 147],
      },
    ],
    bell: { at: "near" },
  },
  "swimPull-body": {
    front: true,
    above: true,
    says: ["Face down, arms overhead", "Sweep down to your hips"],
    arrow: "n",
    poses: [
      { h: [100, 98], c: [100, 58], n: [122, 20], f: [78, 20], a: [108, 156], b: [92, 156] },
      { h: [100, 98], c: [100, 58], n: [124, 94], f: [76, 94], a: [108, 156], b: [92, 156] },
    ],
  },
  "chop-body": {
    says: ["Start in a plank", "Turn, and reach to the ceiling"],
    poses: [{ ...PLANK, f: [141, 148] }, { ...PLANK, h: [101, 125], c: [139, 109], n: [137, 70], f: [141, 148] }],
  },
  crossBody: {
    front: true,
    says: ["Arm out in front", "Hold it across you"],
    arrow: "n",
    poses: [
      { ...FRONT, n: [140, 62], f: [82, 86] },
      { ...FRONT, n: [73, 58], en: [92, 57], f: [98, 58], ef: [84, 74] },
    ],
  },
  doorway: {
    front: true,
    wall: 141,
    says: ["Forearm on the frame", "Step through"],
    arrow: "c",
    poses: [
      { ...FRONT, en: [130, 54], n: [136, 34] },
      { ...FRONT, h: [90, 90], c: [90, 51], en: [121, 54], n: [136, 34], f: [70, 88], a: [104, 147], b: [74, 147] },
    ],
  },
  child: {
    says: ["Hands and knees", "Sit back and reach"],
    arrow: "h",
    poses: [
      { ...FOURS, kn: [87, 146], kf: [87, 146] },
      { h: [66, 128], c: [104, 134], head: [121, 141], n: [142, 147], kn: [88, 146], kf: [88, 146], a: [58, 147] },
    ],
  },

  // What the body weight and dumbbell versions change (home-gear.js).
  "pullApart-body": {
    front: true,
    says: ["Arms out in front", "Open wide and squeeze"],
    arrow: "n",
    poses: [
      { ...FRONT, n: [110, 62], f: [90, 62], en: [115, 56], ef: [85, 56] },
      { ...FRONT, n: [149, 50], f: [51, 50] },
    ],
  },
  "press-body": {
    says: ["Hips high, arms straight", "Lower the top of your head"],
    arrow: "c",
    poses: [
      { h: [98, 90], c: [126, 117], n: [145, 148], a: [72, 146] },
      { h: [104, 97], c: [131, 126], n: [145, 148], a: [72, 146] },
    ],
  },
  "row-body": {
    wall: 122,
    says: ["Lean back, arm straight", "Pull your chest in"],
    arrow: "c",
    poses: [
      { h: [96, 92], c: [83, 54], n: [122, 62], f: [92, 92], a: [116, 147], b: [110, 147] },
      { h: [108, 89], c: [103, 49], n: [122, 62], f: [106, 88], a: [116, 147], b: [110, 147] },
    ],
  },
  "rotation-body": {
    front: true,
    wall: 134,
    says: ["Back of your hand on the wall", "Press and hold"],
    arrow: "n",
    poses: [{ ...FRONT, en: [113, 68], n: [122, 71] }, { ...FRONT, en: [113, 68], n: [132, 68] }],
  },
  "pullApart-dumbbells": {
    front: true,
    bell: { at: "each" },
    says: ["Lean forward, arms hanging", "Lift out to the sides"],
    arrow: "n",
    poses: [
      { ...FRONT, h: [100, 90], c: [100, 72], head: [100, 62], n: [112, 110], f: [88, 110] },
      { ...FRONT, h: [100, 90], c: [100, 72], head: [100, 62], n: [148, 68], f: [52, 68] },
    ],
  },
  "squat-dumbbells": {
    bell: { at: "hands", up: true },
    says: ["Weight at your chest", "Sit back, heels down"],
    arrow: "h",
    poses: [
      { ...STAND, n: [112, 58], f: [110, 58] },
      { h: [72, 122], c: [96, 90], n: [112, 101], f: [110, 101], a: [97, 147], b: [93, 147] },
    ],
  },
  "splitSquat-dumbbells": {
    bell: { at: "near" },
    says: ["Long step, arms by your sides", "Drop your back knee"],
    arrow: "h",
    poses: [
      { h: [97, 94], c: [97, 54], n: [101, 94], f: [91, 94], a: [126, 147], b: [66, 144] },
      { h: [97, 118], c: [97, 78], n: [101, 118], f: [91, 118], a: [126, 147], b: [66, 144] },
    ],
  },
  "lateralLunge-dumbbells": {
    front: true,
    bell: { at: "hands", up: true },
    says: ["Weight at your chest", "Sit into one hip"],
    arrow: "h",
    poses: [
      { ...FRONT, n: [104, 63], f: [96, 63] },
      { h: [128, 120], c: [120, 81], n: [125, 97], f: [117, 97], a: [142, 147], b: [66, 147] },
    ],
  },
  "hinge-dumbbells": {
    bell: { at: "near" },
    says: ["Balance on one leg", "Hips back, back flat"],
    arrow: "b",
    poses: [
      { ...STAND, b: [82, 143] },
      { h: [83, 92], c: [121, 82], n: [118, 121], f: [104, 100], a: [97, 147], b: [25, 84] },
    ],
  },
  "bridge-dumbbells": {
    bell: { at: "near", end: true },
    says: ["Weight on your hips", "Lift your hips"],
    arrow: "h",
    poses: [{ ...BACK, n: [96, 127] }, { ...BRIDGE, n: [97, 106] }],
  },
  "pushUp-dumbbells": {
    bell: { at: "near" },
    says: ["Elbows on the floor", "Press straight up"],
    arrow: "n",
    poses: [
      { ...BACK, en: [70, 147], n: [68, 122], f: [72, 124] },
      { ...BACK, n: [64, 104], f: [68, 105] },
    ],
  },
  "press-dumbbells": {
    front: true,
    bell: { at: "each" },
    says: ["At your shoulders", "Press straight up"],
    arrow: "n",
    poses: PRESS,
  },
  "row-dumbbells": {
    chair: [120, 110],
    bell: { at: "near" },
    says: ["Let it hang", "Pull to your hip"],
    arrow: "n",
    poses: [
      { h: [72, 92], c: [106, 72], n: [106, 111], f: [128, 107], a: [68, 147], b: [86, 147] },
      { h: [72, 92], c: [106, 72], n: [88, 90], f: [128, 107], a: [68, 147], b: [86, 147] },
    ],
  },
  "swimPull-dumbbells": {
    bell: { at: "near" },
    says: ["Lean forward, arms hanging", "Sweep straight arms back"],
    arrow: "n",
    poses: [LEAN, { ...LEAN, n: [70, 78], f: [70, 82] }],
  },
  "chop-dumbbells": {
    front: true,
    bell: { at: "hands" },
    says: ["Weight by your hip", "Lift it across you"],
    arrow: "n",
    poses: [
      {
        h: [100, 116],
        c: [99, 76],
        n: [84, 106],
        f: [78, 106],
        kn: [122, 118],
        a: [124, 147],
        kf: [90, 145],
        b: [80, 147],
      },
      {
        h: [100, 116],
        c: [102, 76],
        n: [132, 47],
        f: [126, 47],
        kn: [122, 118],
        a: [124, 147],
        kf: [90, 145],
        b: [80, 147],
      },
    ],
  },
};

/** Where the joint between two bones goes. A target out of reach is pulled in.
 * @param {P} from @param {P} to @param {number} upper @param {number} lower @param {number} bend
 * @returns {[P, P]} the joint and the end */
function reach(from, to, upper, lower, bend) {
  let dx = to[0] - from[0], dy = to[1] - from[1];
  const long = Math.hypot(dx, dy) || 0.01, far = Math.min(long, upper + lower - 0.01);
  dx /= long;
  dy /= long;
  const along = (far * far + upper * upper - lower * lower) / (2 * far);
  // An almost straight limb is drawn straight, so a player standing up doesn't look like they're crouching.
  const slack = Math.min(1, Math.max(0, 1 - far / (upper + lower) - 0.01) / 0.05);
  const out = Math.sqrt(Math.max(0, upper * upper - along * along)) * bend * slack;
  return [
    [from[0] + dx * along + dy * out, Math.min(FLOOR - 4, from[1] + dy * along - dx * out)],
    [from[0] + dx * far, from[1] + dy * far],
  ];
}

/** Every point of a pose, with the knees and elbows filled in. @param {Pose} p @param {boolean} front @param {Player} who */
function joints(p, front, who) {
  const s = front ? who.wide : 0, hip = front ? who.hips : 0;
  /** @type {P} */ const cn = [p.c[0] + s, p.c[1]];
  /** @type {P} */ const cf = [p.c[0] - s, p.c[1]];
  /** @type {P} */ const hn = [p.h[0] + hip, p.h[1]];
  /** @type {P} */ const hf = [p.h[0] - hip, p.h[1]];
  /** @param {P} from @param {P | undefined} at @param {P} to @param {number} side */
  const limb = (from, at, to, one, two, bend, side) => {
    if (at) return [at, to];
    if (!front) return reach(from, to, one, two, bend);
    // From the front, knees and elbows point away from the body.
    const a = reach(from, to, one, two, 1), b = reach(from, to, one, two, -1);
    return (a[0][0] - b[0][0]) * side > 0 ? a : b;
  };
  const [kn, a] = limb(hn, p.kn, p.a, THIGH, SHIN, p.kb ?? 1, 1);
  const [kf, b] = limb(hf, p.kf, p.b || p.a, THIGH, SHIN, p.kb ?? 1, -1);
  const [en, n] = limb(cn, p.en, p.n, UPPER, FORE, p.eb ?? -1, 1);
  const [ef, f] = limb(cf, p.ef, p.f || p.n, UPPER, FORE, -1, -1);
  const tall = Math.hypot(p.c[0] - p.h[0], p.c[1] - p.h[1]) || 1;
  /** @type {P} */
  const head = p.head || [p.c[0] + (p.c[0] - p.h[0]) / tall * 19, p.c[1] + (p.c[1] - p.h[1]) / tall * 19];
  return { cn, cf, hn, hf, kn, a, kf, b, en, n, ef, f, head, h: p.h, c: p.c, ball: p.ball, arch: p.arch || 0 };
}
/** @typedef {ReturnType<typeof joints>} Joints */

const line = (cls, ...points) =>
  svg("path", { class: cls, d: "M" + points.map((q) => q.map(round).join(" ")).join("L") });
const round = (x) => Math.round(x * 10) / 10;

const HAIR = {
  // From the side the hair covers the top and the back of the head. From the front, the top. From above, all of it.
  side: "M10.3 -3A10.8 10.8 0 0 0 -10.8 0Q-10.6 7 -5 9Q-3 3 -3.5 -1Z",
  front: "M-10.8 0A10.8 10.8 0 0 1 10.8 0Q0 -4 -10.8 0Z",
  above: "M-10.8 0A10.8 10.8 0 1 1 10.8 0A10.8 10.8 0 1 1 -10.8 0Z",
};
const LOOSE = {
  bob: { side: "M4 -10Q-15 -13 -14 9Q-9 13 -4 9L-2 -4Z", front: "M-12 11Q-17 -12 0 -12Q17 -12 12 11Q0 8 -12 11Z" },
  long: { side: "M4 -10Q-15 -13 -14 14Q-11 20 -6 17L-2 -4Z", front: "M-12 18Q-17 -12 0 -12Q17 -12 12 18Q0 12 -12 18Z" },
};

/** The head: hair behind the face, a sweatband across it, and a tail or braid that hangs down.
 * @param {Drawing} art @param {Joints} j @param {string} sweatband @param {Player} who */
function head(art, j, sweatband, who) {
  const [x, y] = j.head, tilt = Math.atan2(y - j.c[1], x - j.c[0]) + Math.PI / 2;
  const view = !art.front ? "side" : art.above ? "above" : "front";
  const hair = (d) => svg("path", { class: "ex-hair", fill: who.color, d });
  const puff = (cx, cy, size) => svg("circle", { cx, cy, r: size, fill: who.color });
  const face = svg("circle", { class: "ex-face", r: 10 });
  const loose = LOOSE[who.hair] && hair(LOOSE[who.hair][view === "side" ? "side" : "front"]);
  // Curls are a row of small puffs around the head, from the back of the neck to the forehead. When the player lies down
  // they rest on the floor, not under it.
  const curls = [];
  if (who.hair === "curls") {
    const [from, to] = view === "side" ? [140, 325] : view === "front" ? [165, 375] : [0, 330];
    for (let deg = from; deg <= to; deg += (to - from) / 7) {
      const turn = deg * Math.PI / 180 + tilt, cy = y + Math.sin(turn) * 10;
      curls.push(puff(round(x + Math.cos(turn) * 10), round(art.above ? cy : Math.min(cy, FLOOR - 3)), 5));
    }
  }
  return [
    ...curls,
    svg(
      "g",
      { transform: `translate(${round(x)} ${round(y)}) rotate(${round(tilt * 180 / Math.PI)})` },
      who.hair === "bun" ? (view === "side" ? puff(-9, -9, 5.5) : puff(0, -13, 5.5)) : null,
      view === "above" ? null : loose,
      face,
      who.beard && view !== "above"
        ? hair(view === "side" ? "M10 2Q9 12 0 11.5Q-3 10 -3 3Q4 6 10 2Z" : "M-9.8 2Q-9 13 0 13Q9 13 9.8 2Q0 7 -9.8 2Z")
        : null,
      who.hair === "none" ? null : hair(HAIR[view]),
      view === "above" ? loose : null,
      svg("path", { class: "ex-sweat", fill: sweatband, d: "M-9.6 -6.2Q0 -8.6 9.6 -6.2L10.9 -0.6Q0 -3 -10.9 -0.6Z" }),
    ),
    who.hair === "tail" || who.hair === "braid" ? tail(art, j, tilt, who, view) : null,
  ];
}
/** A ponytail or braid, from the back of the head toward the floor. From the front it falls past one shoulder.
 * @param {Drawing} art @param {Joints} j @param {number} tilt @param {Player} who @param {string} view */
function tail(art, j, tilt, who, view) {
  const at = (
    x,
    y,
  ) => [j.head[0] + x * Math.cos(tilt) - y * Math.sin(tilt), j.head[1] + x * Math.sin(tilt) + y * Math.cos(tilt)];
  const long = who.hair === "braid" ? 24 : 17;
  const start = view === "side" ? at(-10, -3) : view === "above" ? at(0, 0) : at(-9, 1);
  const out = view === "side" ? at(-17, 1) : view === "above" ? at(1, 9) : at(-14, 7);
  const end = art.above || view === "above" ? at(view === "side" ? -13 : 0, long) : [out[0], out[1] + long - 4];
  const floor = art.above ? 160 : FLOOR - 2;
  const [a, b, c] = [start, out, end].map(([x, y]) => `${round(x)} ${round(Math.min(floor, y))}`);
  const d = `M${a}Q${b} ${c}`;
  return svg("path", { class: "ex-tail " + who.hair, stroke: who.color, d });
}

/** @param {P} a @param {P} b @param {number} t */
const along = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** The trunk and the suit on it. @param {Drawing} art @param {Joints} j @param {Player} who */
function trunk(art, j, who) {
  const wide = who.trunk;
  if (art.front) {
    // The sides curve in at the waist. Up is a height on the trunk, 0 at the hips and 1 at the shoulders.
    const mid = along(j.h, j.c, 0.45), pull = who.waist || 0;
    const side = (a, b, t, way) => {
      const m = along(a, b, 0.45), x = m[0] + pull * way * 2;
      return [round((1 - t) * (1 - t) * a[0] + 2 * t * (1 - t) * x + t * t * b[0]), round(a[1] + (b[1] - a[1]) * t)];
    };
    const near = (t) => side(j.hn, j.cn, t, mid[0] < j.hn[0] ? -1 : 1);
    const far = (t) => side(j.hf, j.cf, t, mid[0] < j.hf[0] ? -1 : 1);
    const upTo = (top) => {
      const steps = [0, 0.25, 0.5, 0.75, 1].map((t) => t * top);
      return "M" + [...steps.map(near), ...[...steps].reverse().map(far)].join("L") + "Z";
    };
    const straps = () =>
      svg("path", {
        class: "ex-strap",
        d: `M${near(0.75)}L${along(j.cn, j.c, 0.35)}V${j.c[1] - 7}M${far(0.75)}L${along(j.cf, j.c, 0.35)}V${
          j.c[1] - 7
        }`,
      });
    return [
      svg("path", { class: "ex-body", "stroke-width": wide, d: upTo(1) }),
      svg("path", { class: "ex-suit", "stroke-width": wide, d: who.suit === "one" ? upTo(0.55) : `M${j.hf}L${j.hn}` }),
      who.suit === "top"
        ? svg("path", {
          class: "ex-suit ex-cut",
          "stroke-width": 11,
          d: `M${far(0.72)}h${-wide / 2}M${far(0.72)}L${near(0.72)}h${wide / 2}`,
        })
        : null,
      who.suit === "one" || who.suit === "top" ? straps() : null,
    ];
  }
  const mid = along(j.h, j.c, 0.5).map(round);
  mid[1] = round(mid[1] + j.arch * 2);
  const d = `M${j.h}Q${mid} ${j.c}`;
  /** Part of the trunk in the suit's color, by how far up it is. */
  const cloth = (from, to) =>
    svg("path", {
      class: from ? "ex-suit ex-cut" : "ex-suit",
      "stroke-width": wide,
      pathLength: 100,
      "stroke-dasharray": from ? `0 ${from} ${to - from} 200` : `${to} 200`,
      d,
    });
  const tall = Math.hypot(j.c[0] - j.h[0], j.c[1] - j.h[1]) || 1;
  // The front of the body is on the right when the player stands, and turns with them.
  const ahead = [-(j.c[1] - j.h[1]) / tall, (j.c[0] - j.h[0]) / tall], at = along(j.h, j.c, 0.8);
  const covered = who.suit === "one" || who.suit === "top";
  return [
    svg("path", { class: "ex-body", "stroke-width": wide, d }),
    who.bust
      ? svg("circle", {
        class: covered ? "ex-cloth" : "ex-face",
        cx: round(at[0] + ahead[0] * (wide / 2 - 2)),
        cy: round(at[1] + ahead[1] * (wide / 2 - 2)),
        r: who.bust,
      })
      : null,
    cloth(0, who.suit === "one" ? 72 : 20),
    who.suit === "top" ? cloth(62, 92) : null,
  ];
}

/** @param {Drawing} art @param {Joints} j @param {string} sweatband @param {Player} who */
function body(art, j, sweatband, who) {
  const limb = (cls, width, ...points) => {
    const drawn = line(cls, ...points);
    drawn.setAttribute("stroke-width", String(width));
    return drawn;
  };
  const shorts = (hip, knee) => who.suit === "shorts" ? limb("ex-suit", who.leg + 2, hip, along(hip, knee, 0.4)) : null;
  const over = art.front && who.suit === "one", farLeg = limb("ex-leg far", who.leg, j.hf, j.kf, j.b);
  // Each near limb has an edge the color of the water, so it shows where it crosses the body.
  return [
    limb("ex-arm far", who.arm, j.cf, j.ef, j.f),
    // A one-piece is cut above both legs, so from the front both are drawn over it.
    over ? null : farLeg,
    shorts(j.hf, j.kf),
    trunk(art, j, who),
    over ? farLeg : null,
    art.front ? null : limb("ex-leg edge", who.leg + 4, j.kn, j.a),
    limb("ex-leg", who.leg, j.hn, j.kn, j.a),
    shorts(j.hn, j.kn),
    head(art, j, sweatband, who),
    limb("ex-arm edge", who.arm + 4, j.en, j.n),
    limb("ex-arm", who.arm, j.cn, j.en, j.n),
  ];
}

/** What stands behind the player. @param {Drawing} art */
function room(art) {
  const parts = [];
  if (!art.above) parts.push(svg("path", { class: "ex-floor", d: `M8 ${FLOOR + 3}H192` }));
  if (art.wall) parts.push(svg("path", { class: "ex-prop", d: `M${art.wall + 5} 6V${FLOOR + 3}` }));
  if (art.chair) {
    const [x, y] = art.chair, right = x + 42;
    parts.push(
      svg("path", {
        class: "ex-prop",
        d: `M${x} ${y + 4}H${right}M${x + 3} ${y + 4}V${FLOOR}M${right - 3} ${y + 4}V${FLOOR}`,
      }),
    );
  }
  return parts;
}
/** What the player holds. @param {Drawing} art @param {Joints} j */
function kit(art, j) {
  const parts = [];
  if (art.band) {
    const to = art.band === "hands" ? j.f : art.post;
    if (art.post) parts.push(svg("circle", { cx: art.post[0], cy: art.post[1], r: 4, fill: BAND }));
    const d = art.band === "feet" ? `M${j.n}L${j.a}L${j.b}L${j.f}` : `M${j.n}L${to}`;
    parts.push(svg("path", { class: "ex-band", stroke: BAND, d }));
  }
  if (art.bell) {
    const { at, up, end } = art.bell;
    const spots = at === "each" ? [j.f, j.n] : [at === "hands" ? along(j.n, j.f, 0.5) : j.n];
    for (const spot of spots) {
      const [x, y] = spot.map(round), turn = up ? `rotate(90 ${x} ${y})` : null;
      parts.push(
        end ? svg("circle", { class: "ex-bell", cx: x, cy: y, r: 8, fill: BELL }) : svg("path", {
          class: "ex-bell",
          fill: BELL,
          transform: turn,
          d: `M${x - 5} ${y - 2.5}h10v-5.5h7v16h-7v-5.5h-10v5.5h-7v-16h7Z`,
        }),
      );
    }
  }
  if (j.ball) parts.push(svg("circle", { class: "ex-ball", cx: j.ball[0], cy: j.ball[1], r: 8, fill: BALL }));
  return parts;
}

/** The way the body moved to get here. @param {Joints} from @param {Joints} to @param {string} [what] */
function arrow(from, to, what) {
  const p = what && from[what], q = what && to[what];
  if (!p || !q) return null;
  const dx = q[0] - p[0], dy = q[1] - p[1], long = Math.hypot(dx, dy);
  if (long < 5) return null;
  const ux = dx / long, uy = dy / long;
  const tip = [q[0], q[1]], tail = long < 16 ? [q[0] - ux * 16, q[1] - uy * 16] : p;
  const wing = (s) => [tip[0] - ux * 8 + uy * 6 * s, tip[1] - uy * 8 - ux * 6 * s];
  return svg("path", { class: "ex-arrow", d: `M${tail}L${tip}M${wing(1).map(round)}L${tip}L${wing(-1).map(round)}` });
}

const canvas = () => svg("svg", { viewBox: "0 0 200 160", class: "ex-art", "aria-hidden": "true" });

/** Halfway between two poses, for a t from 0 to 1. @param {Joints} a @param {Joints} b @param {number} t */
function between(a, b, t) {
  /** @type {any} */
  const out = {};
  for (const k of Object.keys(a)) {
    const x = a[k], y = b[k];
    out[k] = Array.isArray(x) && Array.isArray(y)
      ? x.map((v, i) => v + (y[i] - v) * t)
      : k === "arch"
      ? x + (y - x) * t
      : x;
  }
  return out;
}
/** A pose between two others, worked out from the hands and feet so the limbs keep their length.
 * @param {Drawing} art @param {Pose} a @param {Pose} b @param {number} t @param {Player} who */
function poseBetween(art, a, b, t, who) {
  const from = joints(a, !!art.front, who), to = joints(b, !!art.front, who), at = between(from, to, t);
  /** @type {any} */
  const mix = { h: at.h, c: at.c, n: at.n, f: at.f, a: at.a, b: at.b, head: at.head, ball: at.ball, arch: at.arch };
  // A joint that a pose puts somewhere exact is moved in a straight line.
  for (const k of ["kn", "kf", "en", "ef"]) if (a[k] || b[k]) mix[k] = at[k];
  return joints({ ...mix, kb: a.kb, eb: a.eb }, !!art.front, who);
}

const MOVE_MS = 900, HOLD_MS = 450;
const stillOnly = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The drawing of an exercise. @param {string} id a drawing's name, which version() in home-gear.js gives @param {string} name @param {{ moving?: boolean }} [opts] */
export function exerciseArt(id, name, { moving = false } = {}) {
  const art = ART[id];
  if (!art) return null;
  const sweatband = BANDS[EXERCISES[id.split("-")[0]].group];
  // Each exercise always has the same player, and the next one in the list has another.
  const who = TEAM[Object.keys(ART).indexOf(id) % TEAM.length];
  const all = art.poses.map((p) => joints(p, !!art.front, who));
  const shown = art.still || art.poses.map((_, i) => i);
  let timer = 0;
  const frames = h("div", { class: "ex-frames" });
  const button = h("button", {
    class: "btn sm",
    "aria-label": "See it move: " + name,
    onclick: () => (timer ? stop() : play()),
  });

  function stop() {
    cancelAnimationFrame(timer);
    timer = 0;
    button.textContent = "See it move";
    button.setAttribute("aria-label", "See it move: " + name);
    frames.classList.remove("one");
    fill(
      frames,
      shown.map((i, at) =>
        h(
          "figure",
          {},
          fill(
            canvas(),
            room(art),
            body(art, all[i], sweatband, who),
            kit(art, all[i]),
            at ? arrow(all[shown[at - 1]], all[i], art.arrow) : null,
          ),
          h("figcaption", { text: shown.length > 1 ? at + 1 + ". " + art.says[i] : art.says[i] }),
        )
      ),
    );
  }
  function play() {
    const stage = canvas(), started = performance.now(), step = MOVE_MS + HOLD_MS;
    // There and back again, or round and round when the last pose leads into the first.
    const loop = id === "seatedEgg" ? [0, 1, 2, 3] : [...all.keys(), ...[...all.keys()].slice(1, -1).reverse()];
    const hold = id === "seatedEgg" ? 0 : HOLD_MS, each = id === "seatedEgg" ? 260 : step;
    button.textContent = "Stop";
    button.setAttribute("aria-label", "Stop: " + name);
    frames.classList.add("one");
    fill(frames, stage);
    const tick = (now) => {
      // It starts just before it is put on the page, so give it a moment.
      if (!stage.isConnected && now - started > 500) return void (timer = 0);
      const past = Math.max(0, now - started), i = Math.floor(past / each) % loop.length;
      const t = Math.min(1, Math.max(0, (past % each) - hold) / (each - hold));
      const eased = hold ? t * t * (3 - 2 * t) : t;
      const j = poseBetween(art, art.poses[loop[i]], art.poses[loop[(i + 1) % loop.length]], eased, who);
      fill(stage, room(art), body(art, j, sweatband, who), kit(art, j));
      timer = requestAnimationFrame(tick);
    };
    timer = requestAnimationFrame(tick);
  }
  stop();
  if (moving && !stillOnly()) play();
  return h(
    "div",
    { class: "ex" },
    art.above ? h("span", { class: "muted ex-view", text: "Seen from above" }) : null,
    frames,
    stillOnly() ? null : button,
  );
}
