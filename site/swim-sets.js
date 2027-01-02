// @ts-check
// Swim sets, swims to do alone, drills and scrimmage rules: pool-deck cards readable at arm's length and cached offline.
// Zero database calls. Precached by sw.js so players can open sets on deck with no signal.
import { deckTimer } from "./deck-timer.js?v=__BUILD__";
import { FIELD } from "./field-sources.js?v=__BUILD__";
import { books, fromBooks, SET_FROM } from "./guide-sources.js?v=__BUILD__";
import { PDC_DRILLS, PDC_RULES, TALKS } from "./pdc-practices.js?v=__BUILD__";
import { whereFrom } from "./sources.js?v=__BUILD__";
import {
  FOCUS,
  mixed,
  SPRINT_MIXES,
  swimMinutes,
  TEAM_SWIMS,
  WRITTEN_MINUTES,
  WRITTEN_SETS,
  writtenId,
} from "./team-sets.js?v=__BUILD__";
import { add, fill, h, isSunTheme, toggleSunTheme } from "./view-helpers.js?v=__BUILD__";

const DECK_KEY = "tsunami.deck_big";
const COURSE_KEY = "tsunami.course";

// The sets are written for a 25-yard pool. In a longer one they keep the number of lengths, and each send-off grows with
// the length, rounded up to 5 seconds: 25 m is 9% longer than 25 yards, and 30 m is 31% longer.
const COURSES = {
  "25yd": { label: "25 yd", unit: "yd", length: 25, slower: 1 },
  "25m": { label: "25 m", unit: "m", length: 25, slower: 1.0936 },
  "30m": { label: "30 m", unit: "m", length: 30, slower: 1.3123 },
};
export function forCourse(line, key) {
  const course = COURSES[key] || COURSES["25yd"];
  if (/ yd \/ m/.test(line) && course.length > 25) { // a set's heading: longer lengths take longer
    line = line.replace(/\d+(?=(?:–\d+)? min)/g, (n) => Math.round(n * 1.25));
  }
  return line
    .replace(/\b(\d+) yd \/ m\b/, (_, n) => n * course.length / 25 + " " + course.unit)
    .replace(/\bon (\d*):(\d\d)\b/g, (_, min, sec) => {
      const total = Math.ceil((Number(min) * 60 + Number(sec)) * course.slower / 5 - 0.01) * 5;
      const m = Math.floor(total / 60);
      return "on " + (m || "") + ":" + String(total % 60).padStart(2, "0");
    })
    // A distance is a whole number of lengths. ":25 rest" is a time.
    .replace(/(^|[^:\d])(25|50|100|200|300)\b/g, (_, before, n) => before + n * course.length / 25);
}

// Practice plans keep these ids (practice_plans.sets), so don't change one. A drill's "levels" are the
// same drill made easier or harder, all shown on its card.
export const GROUPS = [
  {
    id: "team",
    label: "Everyone",
    plan: "Swims",
    hint: "One phone on the deck runs the swim for everyone. It beeps, counts, and says who goes next.",
    sets: TEAM_SWIMS.map((s) => ({ ...s, time: `${swimMinutes(s)} min · ${s.kind}` })),
  },
  {
    // The sets for three levels that the swims above replaced. Only plans that already have one still show it.
    id: "rec",
    old: true,
    label: "Recreational Fundamentals",
    sets: [
      {
        id: "rec-warm-up",
        title: "Pool warm-up & hip pivots",
        time: "15 min · 400 yd / m",
        steps: [
          "200 easy freestyle (every 4th length head-up polo swim)",
          "4 × 25 on :45: start on back, hip-pivot to stomach at mid-pool",
          "4 × 25 on :45: head-up dribble (or eyes-up freestyle) easy to strong",
          "4 × :30 eggbeater / :15 rest: hands at surface, focus on steady hips",
        ],
      },
      {
        id: "rec-ball-legs",
        title: "Eggbeater with a ball",
        time: "8 min · 1 ball per pair",
        steps: [
          "Pairs 3–4 m apart. Try 4 × :30 easy eggbeater / :15 rest, alternating the hand holding the ball.",
          "Then 4 × :30 passing / :15 rest. Catch dry with hips up and return the ball without dipping it.",
          "Finish with 2 × 25 easy head-up dribble, right hand out and left hand back.",
        ],
      },
      {
        id: "rec-sprint",
        title: "Base leg & short sprint set",
        time: "12 min · 250 yd / m",
        steps: [
          "6 × 25 on :45: odd: fast first half into easy finish, even: easy out, fast last half",
          "3 rounds: :20 easy eggbeater → :10 hands-up high eggbeater → :20 rest",
          "100 easy cool-down",
        ],
      },
    ],
  },
  {
    id: "int",
    old: true,
    label: "Intermediate",
    sets: [
      {
        id: "int-transitions",
        title: "Head-up transitions & turns",
        time: "20–22 min · 800 yd / m",
        steps: [
          "200 swim + 100 breaststroke/eggbeater kick warm-up",
          "8 × 25 on :35: sprint head-up to mid-pool, stop into eggbeater for 3 s, sprint to wall",
          "6 × 50 on 1:05: 25 polo freestyle + 25 back-to-stomach hip pivots every 5 strokes",
          "4 × :40 eggbeater / :20 rest: wrists out, 3 quick lunges on the last 10 s",
        ],
      },
      {
        id: "int-counter",
        title: "Counter-attack build set",
        time: "15 min · 550 yd / m",
        steps: [
          "3 rounds (30 s rest between rounds):",
          "↳ 2 × 50 on :55: strong counter pace",
          "↳ 2 × 25 on :30: all-out sprint, head up into the wall",
          "100 easy choice cool-down",
        ],
      },
    ],
  },
  {
    id: "comp",
    old: true,
    label: "Competitive",
    sets: [
      {
        id: "comp-quickness",
        title: "Explosive polo quickness",
        time: "22 min · 950 yd / m",
        steps: [
          "300 warm-up (mix free, back, head-up)",
          "8 × 25 on :30: 4 explosive head-up strokes, 4 easy, repeat to wall",
          "6 × 25 on :35: start in eggbeater with your elbows high, pop up and sprint past midpoint, hold 5 s",
          "6 × 50 on :55: odd: fast length / controlled length, even: controlled length / fast length",
          "5 × :30 eggbeater / :15 rest: elbows out, 3 explosive jumps per round",
        ],
      },
      {
        id: "comp-in-out",
        title: "In-and-out conditioning",
        time: "12–15 min · 400 yd / m",
        steps: [
          "4 rounds (45 s rest between rounds):",
          "↳ 1 × 25 sprint from dead stop on :30",
          "↳ :20 hands-high eggbeater in deep end (or with ball)",
          "↳ 1 × 50 game-pace counter on :55",
          "100 easy swim down",
        ],
      },
    ],
  },
  {
    id: "goalie",
    label: "Goalie",
    sets: [
      {
        id: "goalie-legs",
        title: "Goalie legs & corner lunges",
        time: "10 min · 1 ball per pair",
        steps: [
          "2 × :30 relaxed eggbeater / :15 rest. Start square, hands at the surface.",
          "4 × :20 side-to-side across the cage / :20 rest. Stay square to a partner on the perimeter.",
          "4 × :20 alternating corner lunges / :25 rest. A partner points or feeds a catchable ball on each rep.",
          "Reset to center between reps. Start low, then progress to high corners when you can land balanced.",
        ],
      },
      {
        id: "goalie-swim",
        title: "Goalie warm-up swim",
        time: "12 min · 400 yd / m",
        steps: [
          "200 easy, alternating a length of freestyle and a length of breaststroke kick on your back",
          "4 × 25 on :50: breaststroke kick, head up, hands sculling in front",
          "4 × 25 on :45: lunge out of your ready position, sprint to mid-pool, easy to the wall",
          "2 × :30 eggbeater / :15 rest: hands sculling at the surface",
        ],
      },
      {
        id: "goalie-jumps",
        title: "Jumps & recovery",
        time: "10 min · in the cage",
        steps: [
          "3 × :30 eggbeater / :30 rest. Wrists out, then elbows out for the last 10 s.",
          "2 rounds of 5 jumps, one every 10 s. Two hands to the crossbar, then back to your ready position.",
          "4 × :15 post to post / :30 rest. A partner calls the side.",
          "6 double saves / :20 rest. Block one corner, recover, block the other.",
        ],
      },
      {
        id: "goalie-outlets",
        title: "Outlets & counter starts",
        time: "12 min · 2 balls, 1 or 2 partners",
        steps: [
          "10 outlet passes to each side. Pick the ball up, get your legs under you, and lead a partner who is swimming.",
          "6 save-and-go reps / :30 rest. Block a shot, control the rebound, and pass within 3 s.",
          "4 × 25 on 1:00: come out of the cage on a call, sprint to half, backstroke home with your eyes on the ball",
        ],
      },
      {
        id: "goalie-lobs",
        title: "Lobs",
        time: "10 min · 2 balls, 1 partner",
        steps: [
          "5 each way without a ball / :10 rest. Push your hips toward the far post first, and reach last.",
          "6 each way with a partner throwing high and slow. Go for every one, even the ones that are over you.",
          "4 each way after a fake. Come up for the fake, then go back for the lob.",
        ],
      },
      {
        id: "goalie-out",
        title: "Coming out",
        time: "10 min · 1 ball, 2 partners",
        steps: [
          "4 each side / :20 rest. A player on the wing throws a slow pass to a player at 7 m. Swim out and get there first.",
          "4 each side / :20 rest. Get there first, turn your body between them and the ball, and pass out to the wing.",
          "4 each side / :30 rest. Do all of that, get back to your line, and stop a shot from 7 m.",
        ],
      },
    ],
  },
  {
    id: "solo",
    label: "On your own",
    hint: "For a lap pool, with no ball and no partner. Swim only when a lifeguard is on duty.",
    sets: [
      {
        id: "solo-easy",
        title: "Easy laps & legs",
        time: "25 min · 800 yd / m",
        steps: [
          "200 easy, any stroke",
          "4 × 50 on 1:20: breaststroke kick on your back, hands resting on your belly",
          "8 × 25 on :45: head-up freestyle for the first half, easy freestyle for the second",
          "4 × :30 eggbeater / :30 rest. In a shallow lane, swap in 4 × 25 breaststroke kick.",
          "200 easy",
        ],
      },
      {
        id: "solo-turns",
        title: "Hip turns & head-up",
        time: "25 min · 900 yd / m",
        steps: [
          "200 easy, alternating a length of freestyle and a length of backstroke",
          "4 × 50 on 1:15: start each length on your back, then turn to your stomach after 6 strokes",
          "8 × 25 on :45: stop at mid-pool, eggbeater for 3 seconds, then sprint to the wall",
          "4 × 50 on 1:15: easy down, fast back",
          "100 easy",
        ],
      },
      {
        id: "solo-steady",
        title: "Steady 100s",
        time: "35 min · 1200 yd / m",
        steps: [
          "200 easy",
          "4 × 25 on :45: start easy and finish fast",
          "6 × 100 on 2:20: the same steady speed for all six",
          "4 × :40 eggbeater / :20 rest, hands at the surface",
          "4 × 25 on :50: breaststroke kick with your head up",
          "200 easy",
        ],
      },
      {
        id: "solo-sprint",
        title: "Sprint & recover",
        time: "30 min · 1000 yd / m",
        steps: [
          "200 easy",
          "4 × 50 on 1:15: get faster from the first to the fourth",
          "12 × 25 on :50: odd ones are head-up sprints, even ones are easy backstroke",
          "4 × :20 eggbeater with your hands out of the water / :40 rest",
          "2 × 100 on 2:20: steady",
          "100 easy",
        ],
      },
      {
        id: "solo-counter",
        title: "Counterattack 50s",
        time: "35 min · 1200 yd / m",
        steps: [
          "300 easy",
          "4 × 25 on :45: start easy and finish fast",
          "2 rounds of 4 × 50 on 1:15: six all-out strokes, then hold a hard pace. Rest 1 minute between rounds.",
          "8 × 25 on :50: start from eggbeater without the wall, sprint to half, then easy",
          "5 × :30 eggbeater with 3 jumps / :30 rest",
          "200 easy",
        ],
      },
      {
        id: "solo-game",
        title: "Game pace",
        time: "40 min · 1300 yd / m",
        steps: [
          "300 easy",
          "4 rounds, with 1 minute of rest between rounds:",
          "↳ 1 × 50 on 1:05 hard",
          "↳ 2 × 25 on :35 head-up sprints",
          "↳ :30 eggbeater with your hands up",
          "6 × 50 on 1:15: steady, breathing to both sides",
          "4 × 25 on :50: breaststroke kick on your back",
          "200 easy",
        ],
      },
      {
        id: "solo-forward",
        title: "Harder, for center forward: hold and go",
        time: "35 min · 1000 yd / m",
        steps: [
          "200 easy",
          "4 × 50 on 1:15: get faster from the first to the fourth",
          "3 rounds, with 1 minute of rest between rounds:",
          "↳ :30 eggbeater with your hands up, leaning back as if somebody is there",
          "↳ 2 × 25 on :45: start from eggbeater without the wall, 6 strokes all out, then easy",
          "↳ :30 eggbeater, turning a quarter of the way every 5 seconds",
          "10 × 25 on :30: hard, and the same speed for all ten",
          "4 × :30 eggbeater with 3 jumps / :30 rest",
          "200 easy",
        ],
      },
      {
        id: "solo-defender",
        title: "Harder, for center defender: get there first",
        time: "40 min · 1300 yd / m",
        steps: [
          "200 easy",
          "4 × 50 on 1:15: head-up for the first half of each length",
          "8 × 25 on :45: start on your back, turn to your stomach after 6 strokes, then sprint",
          "10 × 50 on 1:05: hard. If the lane is yours, start in the middle and turn without the walls.",
          "4 × :40 eggbeater / :20 rest, hips up, moving a little from side to side",
          "200 easy",
        ],
      },
      {
        id: "solo-wing",
        title: "Harder, for wings: the long swim",
        time: "40 min · 1050 yd / m",
        steps: [
          "200 easy",
          "4 × 25 on :45: start easy and finish fast",
          "16 × 25 on :30: hard, with your head up for the first 6 strokes",
          "Rest 2 minutes",
          "6 × 25 on 2:00: as fast as you can. Take the whole rest.",
          "4 × :20 eggbeater with your hands out of the water / :40 rest",
          "200 easy",
        ],
      },
      {
        id: "solo-flat",
        title: "Harder, for flats: drive, stop, shoot",
        time: "40 min · 1300 yd / m",
        steps: [
          "200 easy",
          "4 × 50 on 1:15: easy down, fast back",
          "12 × 25 on :45: 4 hard strokes, stop and get up high for 3 seconds as if to shoot, then sprint in",
          "8 × 50 on 1:05: one length hard, one steady",
          "4 × :20 eggbeater as high as you can / :40 rest",
          "200 easy",
        ],
      },
      {
        id: "solo-point",
        title: "Harder, for the point: first one back",
        time: "40 min · 1350 yd / m",
        steps: [
          "200 easy",
          "4 × 50 on 1:15: one length backstroke, one freestyle",
          "10 × 25 on :45: 6 strokes on your back with your eyes on the ball, then turn and sprint",
          "10 × 50 on 1:00: hard, and the last three as fast as the first three",
          "6 × :15 eggbeater with your hands out of the water / :15 rest",
          "200 easy",
        ],
      },
      {
        id: "solo-goalie",
        title: "Harder, for goalies: legs first",
        time: "35 min · 700 yd / m",
        steps: [
          "200 easy",
          "4 × 50 on 1:30: breaststroke kick with your head up",
          "8 × :20 eggbeater with your hands out of the water / :40 rest",
          "6 × :15 eggbeater, with a jump every 5 seconds / :45 rest",
          "4 × 25 on 1:00: start from eggbeater without the wall, sprint to half, then easy",
          "200 easy",
        ],
      },
    ],
  },
  {
    // Only for plans that already have one. Train at home has these exercises with drawings and a timer, and new plans
    // take its warm-up and stretch (ON_DECK).
    id: "dryland",
    old: true,
    label: "Dryland",
    sets: [
      {
        id: "dry-amrap",
        title: "12-minute pool-deck circuit (no gear)",
        time: "12 min · bodyweight",
        steps: [
          "10 squat jumps (soft landing, chest up)",
          "10 push-ups (or incline push-ups on bench)",
          "20 Russian twists (or dead bugs for low-back friendly core)",
          "10 reverse lunges per leg",
          "30 s hollow body hold. Repeat for 12 minutes, and rest as needed.",
        ],
      },
      {
        id: "dry-shoulders",
        title: "5-minute shoulder warm-up (pre-practice)",
        time: "5 min · band or bodyweight",
        steps: [
          "15 arm circles forward + 15 backward (small to big)",
          "15 scapular push-ups (or wall slides)",
          "15 external rotations per arm (elbow pinned to ribs)",
          "10 inchworms into 20 s plank",
        ],
      },
      {
        id: "dry-hips",
        title: "Hip mobility & upper-back rotation",
        time: "4 min · bodyweight",
        steps: [
          "6 side lunges each way. Sit back and shift gently until you feel the inner thigh open.",
          "6 slow 90/90 hip switches each way, using your hands for support as needed.",
          "6 standing upper-back rotations each way. Cross your arms and turn your ribs while keeping hips forward.",
        ],
      },
      {
        id: "dry-shoulder-care",
        title: "Shoulder care",
        time: "10 min · band or water bottle",
        steps: [
          "2 × 15 band pull-aparts. Without a band, pull hard on both ends of a towel.",
          "2 × 12 shoulder rotations per arm: elbow bent at your side, turn your forearm out, 3 seconds back",
          "2 × 10 shoulder blade push-ups on your hands and knees, with straight elbows",
          "2 × 6 of each: lie face down and lift your arms into a Y, a T and a W",
          "6 open books each side, then a cross-body stretch for 30 seconds each arm",
          "Do it two or three times a week, on days you haven't thrown hard.",
        ],
      },
      {
        id: "dry-egg-legs",
        title: "Eggbeater legs from a chair",
        time: "15 min · chair",
        steps: [
          "3 × 40 seconds seated eggbeater / 20 seconds rest: front edge of the chair, feet off the floor",
          "3 × 30 seconds wide squat hold with your hands up",
          "3 × 8 side lunges per leg",
          "2 × 6 inner thigh lifts per side, top knee on the chair. Easier: squeeze a ball between your knees.",
          "2 × 12 glute bridges, then 6 hip switches each way",
        ],
      },
      {
        id: "dry-core",
        title: "Core for throwing",
        time: "10 min · bodyweight",
        steps: [
          "3 rounds, with 45 seconds of rest between rounds:",
          "↳ 8 dead bugs per side",
          "↳ 20 seconds side plank per side",
          "↳ 8 bear shoulder taps per side, knees an inch off the floor",
          "↳ 20 seconds hollow hold, or with your knees bent",
          "↳ 10 slow turns per side with a backpack at your chest",
        ],
      },
      {
        id: "dry-quiet",
        title: "Small apartment session (no jumping)",
        time: "20 min · backpack and chair",
        steps: [
          "3 rounds, with 1 minute of rest between rounds. Nothing here will bother the neighbors.",
          "↳ 10 slow squats, 3 seconds down",
          "↳ 8 push-ups, on the floor or a counter",
          "↳ 10 one-arm rows per side with a loaded backpack",
          "↳ 8 split squats per leg",
          "↳ 6 hamstring walkouts",
          "↳ 20 seconds side plank per side",
        ],
      },
      {
        id: "dry-ball-wall",
        title: "Ball and a wall",
        time: "15 min · ball and an outside wall",
        steps: [
          "Stand or kneel 8 to 10 feet from a solid wall. Throw at half speed and stop if your shoulder aches.",
          "20 two-handed catches, one-handed throws, to warm up",
          "2 × 20 one-handed passes with your stronger hand",
          "2 × 20 one-handed passes with your other hand, a step closer",
          "2 × 10 catch, fake twice, then pass",
          "20 quick passes: get rid of the ball within a second",
        ],
      },
      {
        id: "dry-ball-inside",
        title: "Ball work indoors",
        time: "10 min · ball",
        steps: [
          "1 minute per hand: ball in one hand, palm down, let go and catch it before it drops",
          "2 × 20 lying throws per hand: on your back, flick the ball straight up so it spins backward",
          "2 × 10 fakes per hand, kneeling tall with your elbow high",
          "1 minute per hand: pick the ball up off the floor by rolling your hand under it, and lift it into a throw",
        ],
      },
      {
        id: "dry-intervals",
        title: "Counterattack intervals",
        time: "12 min · bodyweight",
        steps: [
          "2 minutes of easy marching or jogging in place to warm up",
          "8 rounds: 20 seconds hard, 40 seconds easy. Set the deck timer to 1:00 and Repeat.",
          "Rounds 1 and 5: high knees. Rounds 2 and 6: mountain climbers.",
          "Rounds 3 and 7: from face down, get up and take 3 quick steps. Rounds 4 and 8: fast squats.",
          "2 minutes of easy walking to finish",
        ],
      },
      {
        id: "dry-goalie",
        title: "Goalie legs & hands at home",
        time: "15 min · ball and a wall",
        steps: [
          "3 × 30 seconds wide squat hold, hands sculling in front of you",
          "3 × 5 side lunges per leg, reaching both hands to that corner",
          "3 × 5 squat jumps with both hands to the crossbar, landing back in your ready position",
          "2 × 20 two-handed blocks: throw the ball at a wall from 6 feet and stop the rebound with both palms",
          "2 × 10 one-handed catches per hand from the same spot",
          "8 hip switches each way",
        ],
      },
      {
        id: "dry-stretch",
        title: "Day-after stretch",
        time: "10 min · floor and a doorway",
        steps: [
          "6 open books each side",
          "45 seconds per side: kneeling hip stretch",
          "8 inner thigh rock-backs per side",
          "30 seconds per side: doorway chest stretch",
          "30 seconds per side: cross-body shoulder stretch",
          "1 minute child's pose, walking your hands to each side",
        ],
      },
    ],
  },
  {
    id: "talk",
    label: "Chalk talks",
    hint: "What to say before people get in, and clips to watch.",
    sets: TALKS,
  },
  {
    id: "drills",
    label: "Drills",
    hint: "Each drill has three versions, so newer and stronger players can do it side by side.",
    sets: [
      {
        id: "drill-3s",
        title: "3s passing",
        time: "Passing",
        steps: [
          "Three players in a row, 4–5 m apart, with one ball. Every pass goes through the middle player.",
          "Change who is in the middle every minute.",
        ],
        levels: {
          Easier: "Move in to 3 m. Let the pass land on the water in front of you, then pick it up and throw.",
          Standard: "Catch dry with your hips up and your elbow high.",
          Harder:
            "The middle player has 2 seconds to catch, turn and pass. If you have a fourth player, have them guard the middle.",
        },
      },
      {
        id: "drill-monkey",
        title: "Monkey in the middle",
        time: "Passing",
        steps: [
          "Two passers 5 m apart, with one ball and one defender between them.",
          "After a steal, the player who threw the ball goes in the middle.",
        ],
        levels: {
          Easier: "The defender stays halfway between the passers. Take as long as you need to throw.",
          Standard: "The defender can press whoever has the ball. Show one lane, then pass through the other.",
          Harder: "You have 3 seconds to throw. A pass that lands on the water counts as a steal.",
        },
      },
      {
        id: "drill-triangle",
        title: "UCLA triangle",
        time: "Passing",
        steps: [
          "Three players in a triangle, 4–5 m apart, with one ball. Pass it around the triangle.",
        ],
        levels: {
          Easier: "Move in to 3 m and pass one way only. Let the ball land on the water, then pick it up and throw.",
          Standard: "Reverse direction on the call. Get your hips up before you catch.",
          Harder:
            "Fake before every pass. After you throw, swim three strokes out and back before the ball reaches you again.",
        },
      },
      {
        id: "drill-2-line",
        title: "2-line shots with blockers",
        time: "Shooting",
        steps: [
          "Put one line at each flat, with a blocker between the shooter and the goalie. Alternate sides.",
          "The blocker and goalie call which corner each one takes.",
        ],
        levels: {
          Easier: "The blocker holds one arm up and keeps it still. Set your legs, then shoot around the arm.",
          Standard: "The blocker moves to cover their corner. Shoot for whichever corner is open.",
          Harder:
            "Shoot off a pass from the other line, within 2 seconds of catching it. The blocker comes out to arm's length as the pass arrives.",
        },
      },
      {
        id: "drill-post-to-post",
        title: "Post-to-post at 5 m",
        time: "Shooting",
        steps: [
          "Two shooters set up 5 m out, one in front of each post.",
          "One feeder passes across the face of the goal.",
        ],
        levels: {
          Easier: "Play without a goalie. Catch the pass, set your legs, then shoot.",
          Standard: "Play with a goalie. Shoot in one touch, before the goalie gets across.",
          Harder:
            "Add a defender between the two shooters. The feeder passes to whoever is open, and they shoot in one touch.",
        },
      },
      {
        id: "drill-counter",
        title: "Counter with a chaser",
        time: "Transition",
        steps: [
          "Start at mid-pool and attack the goal.",
          "Begin with one attacker, then add players until you have the numbers for your version.",
        ],
        levels: {
          Easier: "Play 2-on-1 with no chaser. Swim with the ball until the defender comes to you, then pass.",
          Standard:
            "Play 3-on-2, with a chaser who starts one stroke behind. The wings stay wide until a defender commits.",
          Harder: "Play 3-on-2 with two chasers. Shoot within 10 seconds.",
        },
      },
      {
        id: "drill-whistle",
        title: "Follow the whistle",
        time: "Transition",
        steps: [
          "Line up across the pool.",
          "One whistle means sprint, two means hip-pivot, and three means drop back toward the ball.",
        ],
        levels: {
          Easier: "Swim at your own pace. On two whistles, stop and eggbeater while you turn around.",
          Standard: "Sprint and pivot at full speed. Keep your head up the whole way.",
          Harder: "Swim with a ball. Keep it with you through the hip-pivots, and leave it when you hear three.",
        },
      },
      ...PDC_DRILLS,
    ],
  },
  {
    id: "scrimmage",
    label: "Scrimmages",
    hint: "Pick one rule and tell both teams before the first sprint.",
    sets: [
      {
        id: "scrim-first-goal",
        title: "Your first goal counts double",
        time: "Works on spreading the shots around",
        steps: [
          "Each player's first goal of the scrimmage is worth 2. After that, their goals are worth 1.",
          "Good for a mixed group: teams look for the players who haven't scored yet.",
        ],
      },
      {
        id: "scrim-everyone",
        title: "Everyone touches it first",
        time: "Works on passing and getting open",
        steps: [
          "Every field player on the team has to touch the ball before anyone shoots.",
          "If the other team wins the ball, the count starts over.",
          "A shot before that is a turnover.",
        ],
      },
      {
        id: "scrim-names",
        title: "Say the name, then pass",
        time: "Works on talking",
        steps: [
          "Say the name of the player you're passing to before you let go of the ball.",
          "A pass without a name is a turnover.",
          "Do a round of names before you start if there are new players.",
        ],
      },
      {
        id: "scrim-skip",
        title: "Skip pass goals count double",
        time: "Works on moving the goalie",
        steps: [
          "A goal is worth 2 if the last pass before the shot skipped at least one teammate on the perimeter.",
          "Other goals are worth 1.",
        ],
      },
      {
        id: "scrim-set",
        title: "No shot until set touches it",
        time: "Works on entry passes and holding position",
        steps: [
          "The ball has to reach set before anyone can shoot.",
          "Once set has touched it, anyone can shoot for the rest of that possession.",
          "On a counterattack the rule is off. If you're ahead of the defense, shoot.",
        ],
      },
      {
        id: "scrim-no-swimming",
        title: "No swimming with the ball",
        time: "Works on driving without the ball",
        steps: [
          "Past half, you can't swim with the ball. Pass it or shoot it.",
          "Move by driving, then get the ball back.",
          "Swimming with it past half is a turnover.",
        ],
      },
      {
        id: "scrim-counter",
        title: "Counterattack goals count double",
        time: "Works on the first strokes after a turnover",
        steps: [
          "A goal within 10 seconds of winning the ball is worth 2.",
          "Someone counts the 10 seconds out loud.",
          "Other goals are worth 1.",
        ],
      },
      {
        id: "scrim-20-seconds",
        title: "20 seconds to shoot",
        time: "Works on deciding quickly",
        steps: [
          "Each possession is 20 seconds. Set the deck timer to 20 s and restart it when the ball changes hands.",
          "No shot in 20 seconds is a turnover.",
          "For newer players, start at 30 and work down.",
        ],
      },
      {
        id: "scrim-press",
        title: "Press the whole time",
        time: "Works on defending one-on-one",
        steps: [
          "Every defender stays within arm's reach of their player. Nobody drops back to help on set.",
          "The first time someone drops, remind them. After that, the other team gets a point.",
          "Switch who guards set every few minutes.",
        ],
      },
      {
        id: "scrim-6-on-5",
        title: "Every third possession is 6-on-5",
        time: "Works on 6-on-5, both ways",
        steps: [
          "Every third time a team has the ball, one defender waits in the corner for 20 seconds, then comes back in.",
          "Count each team's possessions out loud so both sides know when it's coming.",
          "With fewer players, take one defender out the same way.",
        ],
      },
      ...PDC_RULES,
    ],
  },
];

const swims = (group) => group.sets.some((s) => / yd \/ m/.test(s.time));

// The warm-up and the stretch in Train at home (home-classes.js) that are made for the pool deck, for a plan. The names
// and times are the ones there, and a test checks that they still match.
const ON_DECK = [
  {
    id: "snap",
    title: "Bend and Snap",
    time: "6 min · before you get in",
    kind: "warm-up",
    steps: ["A warm-up you do standing up.", "Open it on a phone and follow along together."],
  },
  {
    id: "wring",
    title: "Wring Out",
    time: "8 min · after you get out",
    kind: "stretch",
    steps: ["Stretches that don't need a mat.", "Open it on a phone and follow along together."],
  },
].map((x) => ({ ...x, group: "On the pool deck", href: "#at-home/" + x.id, swim: false }));

// How each practice starts. The announcements themselves go in the plan's note.
const ANNOUNCEMENTS = {
  id: "deck-announcements",
  title: "Announcements and stretching",
  time: "5 to 15 min · before you get in",
  group: "On the pool deck",
  swim: false,
  steps: [
    "Meet on time and stretch while you listen. Bring bands if you have them.",
    "Say what tonight's drill is and when the scrimmage starts.",
    "If there are visitors or new players, go around and say names.",
  ],
};

// Everything a coach can put in a plan: the announcements, the warm-up and stretch, each set, each drill and each
// scrimmage rule. The swims to do alone aren't for a practice. A set marked old is offered only for a plan that has it.
const PLAN_NAME = { scrimmage: "Scrimmage: ", talk: "Chalk talk: " };
/** @type {any[]} */
export const PLAN_ITEMS = [
  ANNOUNCEMENTS,
  ...ON_DECK,
  ...WRITTEN_SETS.map((s) => ({ ...s, group: "Written swim sets" })),
  ...GROUPS.filter((g) => g.id !== "solo").flatMap((g) =>
    g.sets.map((s) => ({
      ...s,
      title: (PLAN_NAME[g.id] || "") + s.title,
      group: g.plan || g.label,
      swim: swims(g),
      old: !!g.old,
    }))
  ),
];

export const SOLO_SWIMS = (GROUPS.find((g) => g.id === "solo")?.sets || []).map((s) => ({ ...s, swim: true }));

function readBig() {
  try {
    return localStorage.getItem(DECK_KEY) === "1";
  } catch (_) {
    return false;
  }
}

function saveBig(on) {
  try {
    localStorage.setItem(DECK_KEY, on ? "1" : "0");
  } catch (_) { /* ignore when storage is disabled */ }
}

function readCourse() {
  try {
    const saved = localStorage.getItem(COURSE_KEY);
    return COURSES[saved] ? saved : "25yd";
  } catch (_) {
    return "25yd";
  }
}

function saveCourse(key) {
  try {
    localStorage.setItem(COURSE_KEY, key);
  } catch (_) { /* ignore when storage is disabled */ }
}

/** What a coach reads on a card, for the mark that says so (coach-reads.js). */
const setText = (s) => s.clips ? [s.time, s.steps, s.clips] : [s.time, s.steps, s.levels];
/** @param {any} s @param {(line: string) => string} [swim] @param {number} [minutes]
 * @param {import("./coach-reads.js").Mark} [mark] @param {boolean} [button] */
export const setCard = (
  s,
  swim = (line) => (s.swim ? forCourse(line, readCourse()) : line),
  minutes = 0,
  mark = () => null,
  button = true,
) =>
  h(
    "article",
    { class: "set-card" },
    h(
      "div",
      { class: "row sets-head" },
      h("h3", { text: s.title }),
      h("span", { class: "muted", text: minutes ? minutes + " min" : swim(s.time) }),
    ),
    h(
      "ul",
      { class: "set-steps" },
      s.steps.map((line) => h("li", { class: line.startsWith("↳") ? "under" : undefined, text: swim(line) })),
    ),
    s.levels
      ? h(
        "dl",
        { class: "set-levels" },
        Object.entries(s.levels).map(([name, text]) => h("div", {}, h("dt", { text: name }), h("dd", { text }))),
      )
      : null,
    s.clips
      ? h(
        "div",
        { class: "row-links" },
        s.clips.map(([text, href]) =>
          h("a", { href, target: "_blank", rel: "noopener noreferrer" }, h("span", { text: "Watch: " + text }))
        ),
      )
      : null,
    s.href
      ? h("a", { class: "btn sm", href: s.href, text: "Open " + s.title })
      : s.parts
      ? [h("a", { class: "btn sm", href: "#sets/" + s.id, text: "Open the swim's timer" }), marked(s, mark, button)]
      : marked(s, mark, button),
  );
/** @param {any} s @param {import("./coach-reads.js").Mark} mark @param {boolean} [button] */
const marked = (s, mark, button) => mark("set:" + s.id, s.title, setText(s), { button });

/** A swim for the whole practice: the team in the water, how many to do, and the button that starts the clock.
 * team-swims.js draws it and runs it, and loads only when it's needed.
 * @param {import("./team-sets.js").TeamSwim & { time: string }} s @param {any} mark @param {{ open: boolean, big: boolean }} how */
function swimCard(s, mark, { open, big }) {
  let size = s.sizes?.usual ?? 1;
  const pic = h("div", { class: "swim-pic" }), said = h("p", { role: "status", class: "swim-said" });
  import("./team-swims.js?v=__BUILD__").then((m) => m.cover(s)).then((art) => fill(pic, art)).catch(() => {});
  const minutes = h("span", { class: "muted", text: s.time });
  const go = h("button", { class: "btn", text: "Start", "aria-label": "Start " + s.title, onclick: run });
  async function run() {
    said.textContent = "";
    try {
      const { start } = await import("./team-swims.js?v=__BUILD__");
      await start(s, size, (done) => {
        said.textContent = done
          ? `That's ${s.title}, done in ${done} minute${done === 1 ? "" : "s"}. Good work, everyone.`
          : "";
        go.focus({ preventScroll: true });
      });
    } catch (_) {
      said.textContent =
        "The timer didn't load. Check your connection and try again. The Deck timer above works without one.";
    }
  }
  const sizes = s.sizes && h(
    "div",
    { class: "swim-sizes" },
    h("b", { text: s.sizes.label }),
    h(
      "div",
      { class: "seg three", role: "group", "aria-label": s.sizes.label + ", " + s.title },
      s.sizes.of.map((n) =>
        h("button", {
          text: String(n),
          "aria-pressed": String(n === size),
          onclick: (e) => {
            size = n;
            for (const b of e.currentTarget.parentNode.children) {
              b.setAttribute("aria-pressed", String(b === e.currentTarget));
            }
            minutes.textContent = `${swimMinutes(s, n)} min · ${s.kind}`;
          },
        })
      ),
    ),
  );
  return h(
    "article",
    { class: "set-card swim-card", id: s.id },
    pic,
    h("div", { class: "row sets-head" }, h("h3", { text: s.title }), minutes),
    sizes,
    go,
    said,
    h(
      "details",
      { class: "fold", open: open || big },
      h("summary", {}, h("span", {}, h("b", { text: "How it works" }))),
      h(
        "div",
        { class: "fold-body" },
        h("ul", { class: "set-steps" }, s.steps.map((line) => h("li", { text: line }))),
        s.levels &&
          h(
            "dl",
            { class: "set-levels" },
            Object.entries(s.levels).map(([name, text]) => h("div", {}, h("dt", { text: name }), h("dd", { text }))),
          ),
        marked(s, mark),
      ),
    ),
  );
}

let styles;
/** This page's own styles. Wait for them before showing it. */
export const styled = () =>
  styles ??= new Promise((done) =>
    add(document.head, h("link", { rel: "stylesheet", href: "swim-sets.css?v=__BUILD__", onload: done, onerror: done }))
  );

// The grey bar: each part, and the groups in it.
/** @type {[string, string[]][]} */
const PARTS = [
  ["At practice", ["team", "goalie"]],
  ["On your own", ["solo"]],
  ["Drills", ["drills", "talk"]],
  ["Scrimmages", ["scrimmage"]],
];

/** @param {{ offline?: boolean, who?: string, open?: string, mark?: import("./coach-reads.js").Mark }} [options] open is the group or the
 * swim a link asked for, such as #sets/goalie, #sets/swim-sprint or #sets/solo-extra. who is the person signed in */
export function swimSetsView({ offline = false, open = "", mark, who } = {}) {
  const linked = PARTS.some(([, ids]) => ids.includes(open));
  const state = {
    group: linked ? open : open.startsWith("solo-") ? "solo" : "team",
    big: readBig(),
    course: readCourse(),
    timer: null,
    minutes: 10,
    focus: "sprints",
    mix: 0,
    making: open === "make" || open.startsWith("make-"),
    racing: open === "photo-finish",
  };
  const host = h("section", { class: "panel sets-panel", id: "swim-sets", "data-open": open });
  // The pictures move, so the cards stay the same ones when the rest of the page is drawn again.
  let cards = null;
  const teamCards = () =>
    cards ??= TEAM_SWIMS.map((s) =>
      swimCard({ ...s, time: GROUPS[0].sets.find((x) => x.id === s.id)?.time || "" }, mark || (() => null), {
        open: s.id === open,
        big: state.big,
      })
    );
  /** How long the pool is. */
  const lengthPicker = () =>
    h(
      "div",
      { class: "seg three", role: "group", "aria-label": "Pool length" },
      Object.entries(COURSES).map(([key, c]) =>
        h("button", {
          text: c.label,
          "aria-pressed": String(key === state.course),
          onclick: () => {
            state.course = key;
            saveCourse(key);
            draw();
          },
        })
      ),
    );
  /** The buttons that make the page easier to read. @param {unknown} [first] */
  const readable = (first) =>
    h(
      "div",
      { class: "row" },
      first,
      h("button", {
        class: "btn sm",
        text: "Large text",
        "aria-pressed": String(state.big),
        onclick: () => {
          state.big = !state.big;
          saveBig(state.big);
          if (state.big) { for (const card of cards || []) card.querySelector("details").open = true; }
          draw();
        },
      }),
      h("button", {
        class: "btn sm",
        text: "Sun mode",
        "aria-pressed": String(isSunTheme()),
        onclick: () => {
          toggleSunTheme();
          draw();
        },
      }),
    );
  /** @type {{ root: HTMLElement, draw: (course: any) => void } | null} */
  let solo = null;
  const soloHost = h("div", {});
  /** The part for someone on their own. It loads when it's opened. */
  function alone() {
    const show = () =>
      solo?.draw({
        ...COURSES[state.course],
        line: (text) => forCourse(text, state.course),
        tools: [lengthPicker(), readable()],
      });
    if (solo) show();
    else {
      // The position comes with who is signed in, so the offline page does without it.
      Promise.all([
        import("./solo-swims.js?v=__BUILD__"),
        offline ? null : import("./my-position.js?v=__BUILD__"),
      ]).then(([{ soloSwims }, mine]) => {
        if (solo) return;
        solo = soloSwims({
          who,
          offline,
          open,
          position: mine?.myPosition,
          swims: GROUPS.find((g) => g.id === "solo")?.sets || [],
          setCard: (s) => setCard(s, (line) => forCourse(line, state.course), 0, mark),
        });
        fill(soloHost, solo.root);
        show();
        if (GROUPS.some((g) => g.id === "solo" && g.sets.some((s) => s.id === open))) {
          requestAnimationFrame(() => document.getElementById(open)?.scrollIntoView({ block: "start" }));
        }
      }).catch(() => fill(soloHost, h("p", { text: "This didn't load. Check your connection and open it again." })));
    }
    return soloHost;
  }
  /** @type {{ root: HTMLElement, draw: () => void } | null} */
  let maker = null;
  const makerHost = h("div", {});
  /** The page where someone makes their own set. It loads when it's opened. */
  function making() {
    if (maker) maker.draw();
    else {
      import("./set-maker.js?v=__BUILD__").then(({ setMaker }) => {
        if (maker) return;
        maker = setMaker({
          open,
          pool: () => ({
            swim: (text) => forCourse(text, state.course),
            slower: (COURSES[state.course] || COURSES["25yd"]).slower,
          }),
          onBack: () => {
            state.making = false;
            draw();
          },
        });
        fill(makerHost, maker.root);
      }).catch(() => fill(makerHost, h("p", { text: "This didn't load. Check your connection and open it again." })));
    }
    return [lengthPicker(), makerHost];
  }
  /** @type {{ root: HTMLElement, draw: () => void } | null} */
  let racing = null;
  const raceHost = h("div", {});
  /** Photo Finish, the race. It loads when it's opened. */
  function race() {
    if (racing) racing.draw();
    else {
      import("./photo-finish.js?v=__BUILD__").then(({ photoFinish }) => {
        racing ??= photoFinish({
          onBack: () => {
            state.racing = false;
            draw();
          },
        });
        fill(raceHost, racing.root);
      }).catch(() => fill(raceHost, h("p", { text: "This didn't load. Check your connection and open it again." })));
    }
    return raceHost;
  }
  /** A set to read out, for however long there is. */
  function written() {
    const s = WRITTEN_SETS.find((x) => x.id === writtenId(state.focus, state.minutes, state.mix));
    const line = (/** @type {string} */ text) => forCourse(text, state.course);
    const choose = (/** @type {string} */ label, /** @type {[any, string][]} */ of, /** @type {string} */ key) =>
      h(
        "div",
        { class: "seg " + (of.length === 4 ? "four" : "three"), role: "group", "aria-label": label },
        of.map(([value, text]) =>
          h("button", {
            text,
            "aria-pressed": String(state[key] === value),
            onclick: () => {
              state[key] = value;
              if (key === "course") saveCourse(value);
              draw();
            },
          })
        ),
      );
    const said = h("span", { role: "status", class: "muted" });
    return h(
      "div",
      { class: "swim-written" },
      h("h3", { text: "A set to read out" }),
      h("p", { class: "muted", text: "For whoever is leading practice. Pick one, and call it from the deck." }),
      choose("How long", WRITTEN_MINUTES.map((n) => [n, n + " min"]), "minutes"),
      choose("What to work on", Object.entries(FOCUS), "focus"),
      choose("Pool length", Object.entries(COURSES).map(([key, c]) => [key, c.label]), "course"),
      setCard(s, line, 0, mark),
      h(
        "div",
        { class: "row wrap" },
        mixed(state.focus) && h("button", {
          class: "btn sm",
          text: "Show different sprints",
          onclick: () => {
            state.mix = (state.mix + 1) % SPRINT_MIXES;
            draw();
            /** @type {HTMLElement} */ (host.querySelector(".swim-written .row .btn")).focus({ preventScroll: true });
          },
        }),
        h("button", {
          class: "btn sm",
          text: "Copy the set",
          onclick: async () => {
            const text = [s.title, ...s.steps.map((x) => "• " + line(x)), "Easier: " + s.levels.Easier].join("\n");
            try {
              await navigator.clipboard.writeText(text);
              said.textContent = "Copied. Paste it into WhatsApp or a note.";
            } catch (_) {
              said.textContent = "It couldn't be copied. Press and hold the set to copy it yourself.";
            }
          },
        }),
        h("button", {
          class: "btn sm",
          text: "Make your own set",
          onclick: () => {
            state.making = true;
            draw();
            host.scrollIntoView({ block: "start" });
          },
        }),
        said,
      ),
    );
  }
  const pick = (/** @type {string} */ id) => () => {
    state.group = id;
    draw();
  };

  function draw() {
    host.classList.toggle("deck-big", state.big);
    const active = GROUPS.find((g) => g.id === state.group) || GROUPS[0];
    const part = PARTS.find(([, ids]) => ids.includes(active.id)) || PARTS[0];
    const swim = (line) => (swims(active) ? forCourse(line, state.course) : line);
    fill(
      host,
      h(
        "div",
        { class: "seg sets-parts", role: "group", "aria-label": "Show" },
        PARTS.map(([text, ids]) =>
          h("button", { text, "aria-pressed": String(part[1] === ids), onclick: pick(ids[0]) })
        ),
      ),
      part[1].length > 1
        ? h(
          "div",
          { class: "filters", role: "group", "aria-label": "Who it's for" },
          part[1].map((id) =>
            h("button", {
              class: "fchip",
              text: GROUPS.find((g) => g.id === id)?.label,
              "aria-pressed": String(id === active.id),
              onclick: pick(id),
            })
          ),
        )
        : null,
      active.id === "solo" ? null : readable(
        h("button", {
          class: "btn sm",
          text: "Deck timer",
          "aria-pressed": String(!!state.timer),
          onclick: () => {
            // Open already: show it, so a stray tap doesn't stop a running clock.
            state.timer ??= deckTimer({
              onClose: () => {
                state.timer = null;
                draw();
              },
            });
            draw();
            state.timer.scrollIntoView({ block: "nearest" });
          },
        }),
      ),
      state.timer,
      active.id === "solo" ? null : swims(active)
        ? h(
          "div",
          { class: "sets-course" },
          lengthPicker(),
          h("p", {
            class: "muted",
            text: "Distances and send-offs match this pool length. Add rest if you need it to hold form.",
          }),
        )
        : active.hint && active.id !== "team"
        ? h("p", { class: "muted", text: active.hint })
        : null,
      active.id === "team"
        ? state.racing ? race() : [
          state.making ? making() : written(),
          h("h3", { text: "Or let the phone run it" }),
          h("p", { class: "muted", text: active.hint }),
          h("div", { class: "swim-cards" }, teamCards()),
          h(
            "article",
            { class: "set-card" },
            h("h3", { text: "Photo Finish" }),
            h("p", {
              text:
                "A race where everyone gets a head start that fits their own speed, so the newest swimmer and the fastest one reach the end together.",
            }),
            h("button", {
              class: "btn",
              text: "Set up the race",
              onclick: () => {
                state.racing = true;
                draw();
                host.scrollIntoView({ block: "start" });
              },
            }),
          ),
        ]
        : active.id === "solo"
        ? alone()
        : active.sets.map((s) => setCard(s, swim, 0, mark)),
      active.id === "solo"
        ? whereFrom([FIELD.sets, ...books(SET_FROM.solo.from)], SET_FROM.solo.note)
        : active.id === "team"
        ? whereFrom(
          [...books(SET_FROM.team.from), {
            ...FIELD.sets,
            backs: "Swim-off sprints: short races against a teammate, like the one for the ball that starts a quarter.",
          }],
          SET_FROM.team.note,
        )
        : fromBooks(SET_FROM[active.id].from, SET_FROM[active.id].note),
    );
  }

  draw();
  if (TEAM_SWIMS.some((s) => s.id === open)) {
    requestAnimationFrame(() => document.getElementById(open)?.scrollIntoView({ block: "start" }));
  }
  return [
    offline ? null : h("a", { href: "#training/water", class: "link", text: "← In the water" }),
    h("h2", { class: "page-title", text: "Swim sets & drills" }),
    h("p", { class: "sub", text: "For practice or on your own. This page opens without a signal too." }),
    host,
  ];
}
