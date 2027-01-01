// @ts-check
// The three versions of the at-home workouts: bands (the usual one), body weight only, and dumbbells. home-exercises.js
// has the exercises as they are with a band. This file has what changes in the other two, and the buttons to choose one.
import { EXERCISES } from "./home-exercises.js?v=__BUILD__";
import { svg } from "./pool-svg.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

/** @typedef {keyof typeof GEAR} Gear */
export const GEAR = {
  bands: {
    name: "Bands",
    about: "The usual version. You need a long resistance band, a chair, and a backpack with books in it.",
    log: "10, 10, 8 with the red band",
    icon: "M4 5H14M34 5H44M9 5C9 30 39 30 39 5",
  },
  body: {
    name: "Body weight",
    about: "No equipment. You need some floor, a wall, a doorway and a chair that won't slide.",
    log: "10, 10, 8",
    icon: "M24 4a1 1 0 1 0 .01 0M10 14H38M24 14V20M24 20L16 27M24 20L32 27",
  },
  dumbbells: {
    name: "Dumbbells",
    about: "One dumbbell is enough, and two are better. Start lighter than you think.",
    log: "10, 10, 8 with 15 lb",
    icon: "M15 15H33M12 7V23M36 7V23M6 11V19M42 11V19",
  },
};

/** What a version changes. One with a name is another exercise and has its own drawing, "row-body" in exercise-art.js. The
 * others only change some words. program means that classes keep the usual one: they
 * count push-ups, and there's too little time between exercises to get a weight onto your hips.
 * @typedef {{ name?: string, kit?: string, how?: string[], feel?: string, avoid?: string, note?: string,
 *   levels?: Record<string, string>, program?: boolean }} Swap */
const THROW = "These muscles slow your arm down after a throw.";
const LEAN = "Stand with your feet under your hips and a light dumbbell in each hand. Push your hips back and lean " +
  "forward with a flat back, so your arms hang straight down.";
/** @type {Record<string, Record<string, Swap>>} */
export const SWAPS = {
  bands: {},
  body: {
    pullApart: {
      name: "Shoulder blade squeezes",
      kit: "",
      how: [
        "Stand tall and hold both arms straight out in front of you at shoulder height.",
        "Open your arms wide, until they're out to your sides.",
        "Squeeze your shoulder blades together for 3 seconds, then bring your arms back slowly.",
      ],
      levels: {
        Easier: "Keep your hands a little below shoulder height.",
        Standard: "Point your thumbs up and keep your shoulders away from your ears.",
        Harder: "Lean forward with a flat back, so you have to lift your arms.",
      },
    },
    squat: {
      kit: "Chair",
      levels: { Harder: "Take 3 seconds down. Come halfway up, go back down, then stand. That's one." },
    },
    splitSquat: {
      kit: "Wall or chair",
      levels: { Harder: "Put your back foot on a sturdy chair, and take 3 seconds to go down." },
    },
    lateralLunge: { levels: { Harder: "Push back fast enough to land on one leg." } },
    hinge: {
      kit: "",
      levels: { Harder: "Reach both arms out in front of you as you tip forward, and take 3 seconds to go down." },
    },
    wideHold: { levels: { Harder: "Pulse up and down an inch, or lift one heel at a time." } },
    wallSit: { levels: { Harder: "Lift one foot an inch off the floor, and switch every 5 seconds." } },
    press: {
      name: "Pike push-up",
      kit: "Counter",
      how: [
        "Put your hands and feet on the floor and lift your hips high, so your body makes an upside-down V.",
        "Bend your elbows and lower the top of your head toward the floor, just in front of your hands.",
        "Push the floor away until your arms are straight and your hips are high again.",
      ],
      avoid: "Letting your hips drop, which turns it into a regular push-up. Keep them high.",
      note: "Start with the easier version if you can't do 5 push-ups yet. If this hurts your shoulders, do shoulder " +
        "blade push-ups in its place.",
      levels: {
        Easier: "Put your hands on a kitchen counter, and bring your head toward it.",
        Standard: "Do them on the floor. Bend your knees if the backs of your legs are tight.",
        Harder: "Walk your feet closer to your hands, and take 3 seconds to go down.",
      },
    },
    row: {
      name: "Doorway row",
      kit: "Doorway",
      how: [
        "Dry your hands. Stand facing the edge of a solid door frame, with your toes next to it, and hold it at chest " +
        "height with one hand.",
        "Lean back slowly until your arm is straight. Keep your body in a line from your head to your heels.",
        "Pull your chest to the frame, with your elbow close to your side. Squeeze your shoulder blade toward your spine.",
        "Lean back slowly again. Do them all, then switch arms.",
      ],
      avoid: "Bending at your hips, or letting your feet slide. Wear shoes that grip.",
      note: "Hold the frame, never the door or its handle.",
      levels: {
        Easier: "Lean back only a little.",
        Standard: "Lean back until the last 2 are hard, and take 3 seconds to go back.",
        Harder: "Lean back farther, and pause for 2 seconds at the frame.",
      },
    },
    rotation: {
      name: "Wall press-outs",
      kit: "Wall",
      how: [
        "Stand next to a wall. Bend the elbow nearer to it like an L and tuck it against your side.",
        "Put the back of that hand against the wall.",
        "Press it into the wall for 5 seconds, as if you're turning your forearm out, then relax. That's one. Do them " +
        "all, then turn around and switch arms.",
      ],
      avoid: "Leaning on the wall. Only your forearm pushes, and your elbow stays at your side.",
      note: "Nothing moves here, and that's right. " + THROW,
      levels: {
        Easier: "Press lightly.",
        Standard: "Press about half as hard as you can.",
        Harder: "Stand a little farther away, so your forearm is turned out, and press for 8 seconds.",
      },
    },
    ytw: { levels: { Harder: "Hold each lift for 4 seconds." } },
    swimPull: {
      name: "Lying arm sweeps",
      kit: "Towel",
      how: [
        "Lie face down with your forehead on a folded towel and your arms straight out past your head.",
        "Lift your arms an inch off the floor and sweep them out wide and down to your hips, like the pull of a " +
        "butterfly stroke.",
        "Sweep them back up past your head. That's one.",
      ],
      feel: "Your upper back and the backs of your shoulders.",
      avoid: "Arching your back or lifting your head. Squeeze your butt and keep your forehead on the towel.",
      levels: {
        Easier: "Rest your arms on the floor in between.",
        Standard: "Keep your arms an inch off the floor the whole time.",
        Harder: "Lift your chest a little too, and take 3 seconds each way.",
      },
    },
    chop: {
      name: "Plank turns",
      kit: "",
      how: [
        "Start at the top of a push-up, with your hands under your shoulders and your body in a straight line.",
        "Lift one hand and turn your whole body to that side, until your arm points at the ceiling.",
        "Put your hand back down and turn the other way.",
      ],
      feel: "The sides of your waist and your shoulders.",
      avoid: "Letting your hips sag as you turn. Push the floor away with the arm that's holding you up.",
      levels: {
        Easier: "Do them from your knees.",
        Standard: "Turn your hips and shoulders together.",
        Harder: "Hold each turn for 2 seconds, and lift your top leg.",
      },
    },
  },

  dumbbells: {
    pullApart: {
      name: "Light reverse fly",
      kit: "Light dumbbells",
      how: [
        LEAN,
        "Lift your arms out to the sides until they're about level with your back. Keep your elbows a little bent.",
        "Squeeze your shoulder blades together, then lower the weights slowly.",
      ],
      avoid: "Swinging the weights up. Use lighter ones, or none.",
      levels: {
        Easier: "Do them with no weight.",
        Standard: "Use 2 to 5 lb, and take 2 seconds to lower.",
        Harder: "Pause for 2 seconds at the top.",
      },
    },
    squat: {
      name: "Goblet squat",
      kit: "Dumbbell and a chair",
      how: [
        "Hold one dumbbell upright against your chest with both hands. Stand with your feet a bit wider than your hips " +
        "and your toes turned out a little.",
        "Push your hips back and bend your knees, as if you're sitting down on a low chair. Keep the weight close to your " +
        "chest.",
        "Go as low as you can with your heels on the floor, then push the floor away to stand up tall.",
      ],
      levels: {
        Easier: "Use a light weight or none. Sit all the way onto a chair, then stand up.",
        Harder: "Use a heavier dumbbell, take 3 seconds down and pause for 1 second at the bottom.",
      },
    },
    splitSquat: {
      name: "Dumbbell split squat",
      kit: "Dumbbells and a wall",
      how: [
        "Hold a dumbbell in each hand by your sides. Take a long step forward and leave both feet there. Your back heel " +
        "stays off the floor.",
        "Bend both knees and lower yourself straight down, until your back knee is close to the floor.",
        "Push through your front foot to come back up. Do them all, then switch legs.",
      ],
      levels: {
        Easier: "Put the weights down, hold a wall and go halfway down.",
        Standard: "Lower until your back knee almost touches.",
        Harder: "Use heavier dumbbells, and take 3 seconds to go down.",
      },
    },
    lateralLunge: {
      name: "Goblet side lunge",
      kit: "Dumbbell",
      how: [
        "Stand with your feet under your hips, and hold one dumbbell upright against your chest with both hands.",
        "Take a wide step to one side. Bend that knee and push your hips back, as if you're sitting down. Your other leg " +
        "stays straight.",
        "Push off the floor to come back to where you started. Do them all, then go to the other side.",
      ],
      levels: {
        Easier: "Put the weight down. Keep your feet wide and shift from side to side without stepping.",
        Harder: "Use a heavier dumbbell, and pause for 1 second in the lunge.",
      },
    },
    hinge: {
      name: "Single-leg deadlift",
      kit: "Dumbbell",
      how: [
        "Stand on one leg with that knee slightly bent, and hold a dumbbell in the opposite hand.",
        "Push your hips back and tip forward, as if you're closing a car door with your butt. Your other leg goes " +
        "straight out behind you, and the weight stays close to the leg you're standing on.",
        "Stop when the back of your thigh feels tight, then push your hips forward to stand up. Do them all, then switch " +
        "legs.",
      ],
      levels: {
        Standard: "Lift your back foot, and touch a wall with your free hand if you wobble.",
        Harder: "Use a heavier dumbbell, and take 3 seconds to go down.",
      },
    },
    bridge: {
      name: "Weighted bridge",
      kit: "Dumbbell and a towel",
      program: true,
      how: [
        "Lie on your back with your knees bent and your feet flat. Put a folded towel across your hips and hold a " +
        "dumbbell on it with both hands.",
        "Push through your heels and squeeze your butt to lift your hips, until your body is a straight line from your " +
        "shoulders to your knees.",
        "Hold for 2 seconds, then lower slowly.",
      ],
      levels: {
        Easier: "Use no weight, and lift as high as is comfortable.",
        Standard: "Use one dumbbell, then hold the last one for 20 seconds.",
        Harder: "Use a heavier dumbbell, or use none and do one leg at a time.",
      },
    },
    wideHold: { kit: "Dumbbell", levels: { Harder: "Hold a dumbbell at your chest, or pulse up and down an inch." } },
    wallSit: {
      kit: "Wall and a dumbbell",
      levels: { Harder: "Lift one heel at a time, or hold a dumbbell at your chest." },
    },
    pushUp: {
      name: "Floor press",
      kit: "Dumbbells",
      program: true,
      how: [
        "Sit on the floor with a dumbbell in each hand resting on your thighs. Lie back with your knees bent, and bring " +
        "the weights to the sides of your chest.",
        "Rest your elbows on the floor, halfway between your sides and a T shape, with your hands pointing at the ceiling.",
        "Press the weights straight up until your arms are straight.",
        "Lower them slowly until your elbows touch the floor. When you finish, set the weights down beside you.",
      ],
      feel: "Your chest and the backs of your arms.",
      avoid: "Dropping your elbows onto the floor. Let them touch it gently.",
      levels: {
        Easier: "Use a light pair, or press one dumbbell with both hands.",
        Standard: "Use a weight that makes the last 2 hard.",
        Harder: "Take 3 seconds to lower, and pause with your elbows on the floor.",
      },
    },
    press: {
      name: "Dumbbell press",
      kit: "Dumbbells and a chair",
      how: [
        "Stand tall with your feet under your hips and a dumbbell in each hand at your shoulders.",
        "Squeeze your butt and your stomach, then push the weights straight up until your arms are next to your ears.",
        "Lower them slowly back to your shoulders.",
      ],
      avoid: "Leaning back to get the weights up. Use lighter ones if you have to lean.",
      levels: {
        Easier: "Sit on a chair and use a light pair.",
        Standard: "Use a weight that makes the last 2 hard.",
        Harder: "Use a heavier pair, and take 3 seconds to lower.",
      },
    },
    row: {
      name: "Dumbbell row",
      kit: "Dumbbell and a chair",
      how: [
        "Stand facing a sturdy chair with one foot forward. Lean forward with a flat back and rest the hand on that side on " +
        "the seat. Let a dumbbell hang straight down from the other.",
        "Pull the weight up to your hip, with your elbow close to your side.",
        "Squeeze your shoulder blade toward your spine, then lower it slowly. Do them all, then switch sides.",
      ],
      levels: {
        Easier: "Use about 5 to 10 lb.",
        Standard: "Use a weight that makes the last 2 hard, and take 3 seconds to lower it.",
        Harder: "Use a heavier one, and pause for 2 seconds at the top.",
      },
    },
    rotation: {
      name: "Lying shoulder rotation",
      kit: "Light dumbbell, pillow and towel",
      how: [
        "Lie on your side with your head on a pillow. Put a rolled towel between your top elbow and your ribs.",
        "Bend that elbow like an L and hold a light dumbbell in front of your belly.",
        "Keep your elbow on the towel and turn your forearm up, until the weight is a little higher than your elbow. Take " +
        "3 seconds to lower it. Do them all, then lie on your other side.",
      ],
      avoid: "Rolling back to help the weight up. Use a lighter one, or none.",
      levels: {
        Easier: "Use no weight.",
        Standard: "Use 2 to 5 lb.",
        Harder: "Pause for 2 seconds at the top.",
      },
    },
    ytw: {
      levels: { Harder: "Hold each lift for 4 seconds, or hold a 1 or 2 lb dumbbell in each hand." },
    },
    swimPull: {
      name: "Straight-arm pull-back",
      kit: "Light dumbbells",
      how: [
        LEAN,
        "Keep your arms straight and sweep them back past your hips, like the end of a freestyle stroke.",
        "Hold for a second, then lower them slowly.",
      ],
      feel: "The backs of your arms, and the sides of your back below your armpits.",
      avoid: "Swinging the weights or standing up as you pull. Only your arms move.",
      levels: {
        Easier: "Do one arm at a time, with your other hand on a chair.",
        Standard: "Use 2 to 5 lb, and pause for 1 second at the top.",
        Harder: "Pause for 3 seconds at the top.",
      },
    },
    chop: {
      name: "Kneeling lift",
      kit: "Dumbbell",
      how: [
        "Kneel on one knee, with your other foot in front of you. Hold one dumbbell with both hands, next to the hip on " +
        "the side you're kneeling on.",
        "Lift it across your body to above the opposite shoulder, and turn your chest as it goes.",
        "Lower it slowly the same way. Do them all, then switch knees.",
      ],
      feel: "The sides of your waist and your shoulders.",
      avoid: "Lifting with your arms alone. Turn your chest so your middle does the work.",
      levels: {
        Easier: "Use a light weight, and lift it to chest height.",
        Standard: "Lift it above your shoulder, with your arms almost straight.",
        Harder: "Lift it fast, then take 3 seconds to lower it.",
      },
    },
  },
};

/** An exercise as someone does it with what they have. art is its standard drawing. gear is empty when it's done the usual
 * way.
 * @param {string} id @param {string} [gear] @param {boolean} [timed] in a class
 * @returns {import("./home-exercises.js").Exercise & { id: string, gear: string, art: string }} */
export function version(id, gear = "bands", timed = false) {
  const x = EXERCISES[id], swap = SWAPS[gear]?.[id];
  if (!swap || (timed && swap.program)) return { ...x, id, gear: "", art: id };
  return { ...x, ...swap, levels: { ...x.levels, ...swap.levels }, id, gear, art: swap.name ? id + "-" + gear : id };
}

/** An exercise in a class. Nobody warms up or cools down with a weight, so those parts are body weight then, and stretches
 * always are.
 * @param {string} id @param {string} gear @param {{ stretch?: boolean }} cls @param {{ together?: boolean }} block */
export const inClass = (id, gear, cls, block) =>
  version(id, cls.stretch || (gear === "dumbbells" && block.together) ? "body" : gear, true);

/** What to have nearby, each thing once. @param {{ kit?: string }[]} exercises */
export const kitList = (exercises) => [
  ...new Set(
    exercises.flatMap((x) =>
      (x.kit || "").toLowerCase().split(/,? (?:or|and) (?:an? )?|, /)
        // Light ones and one of them are both among someone's dumbbells.
        .map((thing) => /dumbbell/.test(thing) ? "dumbbells" : thing)
    ).filter(Boolean),
  ),
];

/** The buttons to choose a version. @param {string} now @param {(gear: Gear) => void} pick */
export const gearPicker = (now, pick) =>
  h(
    "div",
    { class: "sets-course" },
    h(
      "div",
      { class: "seg three home-gear", role: "group", "aria-label": "What you have" },
      Object.entries(GEAR).map(([gear, { name, icon }]) =>
        h(
          "button",
          {
            "data-gear": gear,
            "aria-pressed": String(gear === now),
            onclick: () => pick(/** @type {Gear} */ (gear)),
          },
          svg("svg", { viewBox: "0 0 48 30", "aria-hidden": "true" }, svg("path", { d: icon })),
          name,
        )
      ),
    ),
    h("p", { class: "muted", text: GEAR[now].about }),
  );
