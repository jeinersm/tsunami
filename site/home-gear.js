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
 * @typedef {{ name?: string, kit?: string, how?: string[], levels?: Record<string, string>, program?: boolean }} Swap */
const THROW = "This trains the muscles that slow your arm down after a throw. ";
const SHOT = "A hard shot starts with this turn, and your arm finishes it.";
/** @type {Record<string, Record<string, Swap>>} */
export const SWAPS = {
  bands: {},
  body: {
    pullApart: {
      name: "Shoulder blade squeezes",
      kit: "",
      how: [
        "Hold both arms straight out in front of you at shoulder height.",
        "Open them wide and squeeze your shoulder blades together for 3 seconds. Bring them back slowly.",
      ],
      levels: {
        Easier: "Keep your hands a little below shoulder height.",
        Standard: "Point your thumbs up and keep your shoulders away from your ears.",
        Harder: "Lean forward with a flat back, so you have to lift your arms.",
      },
    },
    squat: {
      kit: "Chair",
      levels: { Harder: "Take 3 seconds down. Come halfway up, go back down, then stand. That's one rep." },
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
        "Bend your elbows to bring the top of your head toward the floor, then push back up.",
        "Skip this one if it hurts your shoulders, and do shoulder blade push-ups in its place.",
      ],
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
        "Stand facing the edge of a solid door frame with your toes next to it. Hold it at chest height with one hand.",
        "Lean back until your arm is straight, then pull your chest to the frame and squeeze your shoulder blade back.",
        "Dry your hands first, and check that your feet don't slip. Hold the frame, never the door or its handle.",
      ],
      levels: {
        Easier: "Lean back only a little.",
        Standard: "Lean back until the last 2 reps are hard, and take 3 seconds to go back.",
        Harder: "Lean back farther, and pause for 2 seconds at the frame.",
      },
    },
    rotation: {
      name: "Wall press-outs",
      kit: "Wall",
      how: [
        "Stand next to a wall with your elbow bent and tucked at your ribs, and the back of your hand on the wall.",
        "Press your hand into the wall for 3 seconds, as if you're turning your forearm out, then relax. That's one rep.",
        THROW + "Nothing moves, so press smoothly.",
      ],
      levels: {
        Easier: "Press lightly.",
        Standard: "Press about half as hard as you can.",
        Harder: "Stand a little farther away, so your forearm is turned out, and press for 5 seconds.",
      },
    },
    ytw: { levels: { Harder: "Hold each lift for 4 seconds." } },
    swimPull: {
      name: "Lying arm sweeps",
      kit: "",
      how: [
        "Lie face down with your arms overhead and your forehead on a towel.",
        "Lift your arms and sweep them down to your hips, like the pull of a butterfly stroke. Then sweep them back up.",
      ],
      levels: {
        Easier: "Rest your arms on the floor between reps.",
        Standard: "Keep your arms an inch off the floor the whole time.",
        Harder: "Lift your chest a little too, and take 3 seconds each way.",
      },
    },
    chop: {
      name: "Plank turns",
      kit: "",
      how: [
        "Start in a plank with your hands under your shoulders.",
        "Turn your whole body to one side and reach that arm to the ceiling. Come back to the plank.",
        SHOT,
      ],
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
        "Lean forward from your hips with a flat back, and let a light dumbbell hang from each hand.",
        "Lift your arms out to the sides, squeezing your shoulder blades together. Lower slowly.",
      ],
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
        "Hold one dumbbell upright at your chest with both hands, and stand with your feet a bit wider than your hips.",
        "Sit down between your knees, then drive the floor away to stand.",
        "Keep your heels down and your knees pointing the same way as your toes.",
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
        "Hold a dumbbell in each hand by your sides. Take a long step and stay there, with your back heel off the floor.",
        "Lower your back knee toward the floor, then push up through your front foot.",
        "Finish all the reps on one leg, then switch.",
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
        "Hold one dumbbell upright at your chest with both hands.",
        "Take a wide step to the side and sit back into that hip. The other leg stays straight.",
        "Push back to standing. You should feel the inner thigh of the straight leg stretch.",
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
        "Push your hips back and tip forward as your other leg goes back. Keep your back flat and the weight near your leg.",
        "Stand up by squeezing your glutes. You should feel the back of your thigh working.",
      ],
      levels: {
        Standard: "Lift your back foot, and touch a wall with your free hand if you wobble.",
        Harder: "Use a heavier dumbbell, and take 3 seconds to go down.",
      },
    },
    bridge: {
      name: "Weighted bridge",
      kit: "Dumbbell",
      program: true,
      how: [
        "Lie on your back with your knees bent and your feet flat. Hold a dumbbell across your hips, on a folded towel.",
        "Push through your heels and lift your hips until your body is straight from shoulders to knees.",
        "Squeeze for 2 seconds at the top.",
      ],
      levels: {
        Easier: "Use no weight, and lift as high as is comfortable.",
        Standard: "Use one dumbbell, then hold the last rep for 20 seconds.",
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
        "Lie on your back with your knees bent and a dumbbell in each hand.",
        "Start with your elbows on the floor, about halfway between your sides and a T shape. Press up until your arms " +
        "are straight.",
        "Lower slowly until your elbows touch the floor. When you finish, set the weights down beside you.",
      ],
      levels: {
        Easier: "Use a light pair, or press one dumbbell with both hands.",
        Standard: "Use a weight that makes the last 2 reps hard.",
        Harder: "Take 3 seconds to lower, and pause with your elbows on the floor.",
      },
    },
    press: {
      name: "Dumbbell press",
      kit: "Dumbbells and a chair",
      how: [
        "Stand tall with a dumbbell in each hand at your shoulders. Squeeze your glutes so your lower back stays flat.",
        "Press straight up until your arms are next to your ears, then lower slowly.",
        "Skip this one if reaching overhead hurts, and do shoulder blade push-ups in its place.",
      ],
      levels: {
        Easier: "Sit on a chair and use a light pair.",
        Standard: "Use a weight that makes the last 2 reps hard.",
        Harder: "Use a heavier pair, and take 3 seconds to lower.",
      },
    },
    row: {
      name: "Dumbbell row",
      kit: "Dumbbell and a chair",
      how: [
        "Lean forward with one hand on a chair and your back flat. Let a dumbbell hang from the other hand.",
        "Pull it to your hip and squeeze your shoulder blade back. Lower it slowly.",
      ],
      levels: {
        Easier: "Use about 5 to 10 lb.",
        Standard: "Use a weight that makes the last 2 reps hard, and take 3 seconds to lower it.",
        Harder: "Use a heavier one, and pause for 2 seconds at the top of each rep.",
      },
    },
    rotation: {
      name: "Lying shoulder rotation",
      kit: "Light dumbbell",
      how: [
        "Lie on your side with your top elbow bent and resting on your ribs, and a light dumbbell in that hand.",
        "Lift it from your belly toward the ceiling, then take 3 seconds to lower it. Keep your elbow on your ribs.",
        THROW + "Keep it light and smooth.",
      ],
      levels: {
        Easier: "Use no weight.",
        Standard: "Use 2 to 5 lb.",
        Harder: "Put a rolled towel under your elbow, and pause for 2 seconds at the top.",
      },
    },
    ytw: {
      levels: { Harder: "Hold each lift for 4 seconds, or hold a 1 or 2 lb dumbbell in each hand." },
    },
    swimPull: {
      name: "Straight-arm pull-back",
      kit: "Light dumbbells",
      how: [
        "Lean forward from your hips with a flat back, and let a light dumbbell hang from each hand.",
        "Keep your arms straight and sweep them back past your hips, like the end of a freestyle stroke. Lower slowly.",
      ],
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
        "Kneel on one knee, and hold one dumbbell with both hands next to the hip on that side.",
        "Lift it across your body to above the opposite shoulder, turning your chest as it goes. Lower it slowly.",
        SHOT,
      ],
      levels: {
        Easier: "Use a light weight, and lift it to chest height.",
        Standard: "Lift it above your shoulder, with your arms almost straight.",
        Harder: "Lift it fast, then take 3 seconds to lower it.",
      },
    },
  },
};

/** An exercise as someone does it with what they have. art is its drawing.
 * @param {string} id @param {string} [gear] @param {boolean} [timed] in a class
 * @returns {import("./home-exercises.js").Exercise & { art: string }} */
export function version(id, gear = "bands", timed = false) {
  const x = EXERCISES[id], swap = SWAPS[gear]?.[id];
  if (!swap || (timed && swap.program)) return { ...x, art: id };
  return { ...x, ...swap, levels: { ...x.levels, ...swap.levels }, art: swap.name ? id + "-" + gear : id };
}

/** An exercise in a class. Nobody warms up, cools down or stretches with a weight, so those parts are body weight then.
 * @param {string} id @param {string} gear @param {{ run?: string }} cls @param {{ together?: boolean }} block */
export const inClass = (id, gear, cls, block) =>
  version(id, gear === "dumbbells" && (block.together || cls.run === "lodge") ? "body" : gear, true);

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
