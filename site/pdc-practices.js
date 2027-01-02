// @ts-check
// Practices from the Player Development Committee (PDC): its chalk talks, drills and scrimmage rules, and whole plans to
// copy. They follow "A Few Good Practices", the PDC's own list, where each topic has two or three points, one drill, a
// clip and a scrimmage. Six of its twelve topics were finished, though 6-on-5 and wing out had no points, so those are
// ours. The other six, and the small turnout plan, have draft: true until the PDC checks them.
// swim-sets.js puts the parts on its page and in the list for a plan, and practice-plan.js offers the plans.

const CWPA = "https://collegiatewaterpolo.org/kap7-tip-of-the-week-";
/** Short videos to watch before practice. The pages are College water polo's, each with one video on it.
 * @type {(text: string, page: string) => [string, string]} */
const clip = (text, page) => [text, CWPA + page + "/"];

/** What whoever leads practice says before people get in.
 * @type {{ id: string, title: string, steps: string[], clips: [string, string][] }[]} */
const POINTS = [
  {
    id: "talk-6-on-5",
    title: "6-on-5",
    steps: [
      "Know your spot before you get there: four players near 2 m and two outside.",
      "Look at the goal every time you catch the ball. If nobody comes out to you, shoot.",
      "Get to your spot fast. The 20 seconds start at the kickout, so the swim up the pool counts too.",
    ],
    clips: [
      clip("Two ways to set up a 6-on-5", "rewind-chalk-talk-6-vs-5-offensive-formations"),
      clip("Defending with five", "rewind-chalk-talk-5-6-defensive-fundamentals"),
    ],
  },
  {
    id: "talk-wing-out",
    title: "Wing out on the counter",
    steps: [
      "Your goalie has the ball and needs someone to throw to. Sprint first, then turn sharply toward the side of the pool.",
      "One player turns out before half and gets the first pass. The next turns out near 5 m on the other side.",
      "After you pass, swim to the goal. The ball should come back to you there.",
    ],
    clips: [clip("Staying ahead on a counterattack", "rewind-maintaining-the-lead-on-counterattacks")],
  },
  {
    id: "talk-counter",
    title: "Counterattack with extra players",
    steps: [
      "2-on-1: spread out to the two posts. 3-on-2: make a triangle, with two low and one high. 4-on-3: three across the " +
      "front and one high.",
      "When a defender comes to you, someone else is free. Move away from your defender and let the others play it.",
      "On defense, listen to your goalie, guard the player without the ball, and take away the pass across the goal.",
    ],
    clips: [
      clip("Staying ahead on a counterattack", "rewind-maintaining-the-lead-on-counterattacks"),
      clip("Slowing a counterattack down", "rewind-chalk-talk-limiting-the-counterattack"),
    ],
  },
  {
    id: "talk-penalty",
    title: "5 m penalty shot",
    steps: [
      "Pick your corner before the whistle. Then shoot right away, in one movement, because a fake or a pause isn't allowed.",
      "Get up on your legs with the ball already in your hand, and keep your hips high until the ball is gone.",
      "Everyone else waits outside 6 m, then goes for the rebound. Decide who goes to which side.",
    ],
    clips: [clip("How to take a penalty shot", "classic-edition-penalty-shot-strategy")],
  },
  {
    id: "talk-blocking",
    title: "Blocking shots",
    steps: [
      "Match hands. If the shooter is right-handed, put up your left arm. Get height from your legs, and move toward them.",
      "Cover about 1 foot inside one post, and leave the rest to your goalie. A block in the middle hides the ball from them. " +
      "If the shot misses on your side, or goes to the goalie, your block worked.",
      "If you're between a shooter and the goal, have a hand up. Look back quickly if you aren't sure where the goal is.",
    ],
    clips: [clip("How to block a shot", "rewind-shot-blocking-tips")],
  },
  {
    id: "talk-drop",
    title: "Dropping on defense",
    steps: [
      "A drop puts a second defender in front of set. The numbers say who drops: in a 2/4, it's the defenders on 2 and 4.",
      "Drop when the ball is away from your player. Keep a hand in the lane to set, and watch the ball and your player.",
      "When the pass goes to your player, swim out with your hand up. Whoever is nearest to set takes over the drop.",
    ],
    clips: [
      clip("How a college team drops off 4", "rewind-chalk-talk-4-drop-collegiate-tactics-with-wolf-wigo-2"),
      clip("How the other team will try to beat it", "rewind-chalk-talk-beating-a-4-drop-2"),
    ],
  },
  {
    id: "talk-press",
    title: "Press without fouling",
    steps: [
      "Stay close with your legs and hips. Keep one hand up in the passing lane and the other on the water.",
      "If your player isn't holding the ball, you can't grab, sink or pull them. Show the referee an open hand.",
      "When they drive, turn your hips and swim with them. Reaching over their back can get you kicked out.",
    ],
    clips: [
      clip("Pressing outside without getting kicked out", "rewind-avoiding-exclusions-during-a-perimeter-press-2"),
    ],
  },
  {
    id: "talk-pressure",
    title: "Passing under pressure",
    steps: [
      "Leave the ball on the water, and put your hip and shoulder between it and your defender.",
      "Go toward your defender, not away. A half turn into them makes room or draws the foul.",
      "Pick the ball up and pass in one movement. If you draw the foul, take the free throw quickly.",
    ],
    clips: [
      clip("Drawing a foul against a press", "rewind-drawing-a-foul-on-a-press"),
      clip("Passing on the move", "rewind-passing-drill-focused-on-mobility"),
    ],
  },
  {
    id: "talk-release",
    title: "V release, and finding set",
    steps: [
      "To get open, swim two or three strokes at the goal, then push off and swim back out at an angle. That's the V.",
      "Time it so you're open when the passer is ready, with your hand up on the side away from your defender.",
      "Look at set each time you catch the ball. If they have their side, pass in. If not, keep the ball moving.",
    ],
    clips: [clip("Getting a shot off quickly after the catch", "rewind-quick-release-shooting-drill")],
  },
  {
    id: "talk-wet-shots",
    title: "Ball-side drives and wet shots",
    steps: [
      "Drive when the offense is stuck, set is covered, and the ball is on the strong side.",
      "Take one or two strokes left, cross over, and cut to the ball side. Get your hips past your defender's.",
      "The pass lands on the water just in front of the driver's face. Then shoot without stopping: a T shot, a pop shot " +
      "or a screw shot.",
    ],
    clips: [
      ["Getting past your defender", "https://youtu.be/iOhn7BwOrlk"],
      ["T shot", "https://www.youtube.com/watch?v=_TCGelP-nrg"],
      ["Pop shot", "https://youtu.be/x56MGG-Yxcg"],
      ["Screw shot", "https://youtu.be/xGSNj5RwswM"],
    ],
  },
  {
    id: "talk-driving",
    title: "Driving offense",
    steps: [
      "Drive when your defender looks at the ball or reaches for you, and the passer is ready to throw.",
      "If the pass doesn't come and you have inside water, stop and keep it. If you don't, swim out to the wing so set has " +
      "room, and the next player fills your spot.",
      "One drive at a time. Everyone else moves the ball and watches for the defender who helps.",
    ],
    clips: [
      clip("Driving on offense", "rewind-water-polo-drive-offense"),
      clip("Driving on the ball side", "rewind-ball-side-drive-technique"),
    ],
  },
  {
    id: "talk-beat-press",
    title: "Beat the press",
    steps: [
      "Defense: commit to it. Be in the passing lane with your hips to the ball and a hand up, so nobody can pass " +
      "across. When they drive, spin and match their strokes, without grabbing.",
      "Offense: go toward your defender. Take two strokes and jump back, or turn halfway to draw the foul. Righties, pass " +
      "to your right and then drive. Lefties, do the opposite.",
      'Drive right after the passer draws a foul. Expect the ball, a kickout or inside water. Say "hold" or "wait" if you ' +
      "aren't ready.",
    ],
    clips: [
      clip("Drawing a foul against a press", "rewind-drawing-a-foul-on-a-press"),
      clip("Staying with a driver", "rewind-drive-defense"),
    ],
  },
];
export const TALKS = POINTS.map((x) => ({ ...x, time: "10 min · before you get in" }));

export const PDC_DRILLS = [
  {
    id: "drill-three-teams",
    title: "6-on-5 with three teams",
    time: "6-on-5",
    steps: [
      "Make teams A, B and C. A attacks B 6-on-5 for four rounds. A round ends with a shot, unless A gets the ball right back.",
      "After round 4, B swims across and attacks C. Then C attacks A. That swim into the 6-on-5 is round 1 of the next four.",
      "You need 18 field players. With fewer, make two teams and trade jobs after four rounds.",
    ],
    levels: {
      Easier: "Start every round with everyone already in their spots.",
      Standard: "Swim into the 6-on-5, and shoot within 20 seconds.",
      Harder: "The sixth defender starts in the corner and comes back in after 20 seconds.",
    },
  },
  {
    id: "drill-wing-out",
    title: "Wing out from the corners",
    time: "Transition",
    steps: [
      "Make two lines in opposite corners, such as bottom right and top left. The goalie has the balls.",
      "The first player sprints, turns out before half and gets the pass. The second turns out at 5 m on the other side " +
      "and gets the next pass.",
      "The first player swims to the goal, gets the ball back and shoots. Later, switch to the other two corners.",
    ],
    levels: {
      Easier: "Go at half speed with no defenders until everyone has been through once.",
      Standard: "Swim at full speed, and keep every pass off the water.",
      Harder: "Add a defender who starts one stroke behind each swimmer.",
    },
  },
  {
    id: "drill-build-up",
    title: "2-on-1, 3-on-2, 4-on-3",
    time: "Transition",
    steps: [
      "Put caps on. Two attack one. After the shot, two players join the one, and they go back the other way 3-on-2.",
      "After that shot, two more join the other team for a 4-on-3. Then a new group comes in.",
    ],
    levels: {
      Easier: "Stop after each shot, so everyone can find their spot before the next one starts.",
      Standard: "Keep going from one to the next without stopping.",
      Harder: "Shoot within 8 seconds of crossing half.",
    },
  },
  {
    id: "drill-blocking",
    title: "Two lines, two blockers",
    time: "Shot blocking",
    steps: [
      "Make two shooting lines with a blocker in front of each. Each blocker covers one edge of the goal.",
      "The shooter catches, moves to one side and shoots. The blocker matches hands and moves with them.",
      "The goalie says what they could see after each shot. Switch blockers every five shots.",
    ],
    levels: {
      Easier: "The shooter stays still, so the blocker can find the right arm and the edge of the goal.",
      Standard: "The shooter takes one or two strokes to the side before the shot.",
      Harder: "The shooter can fake or pass to the other line.",
    },
  },
  {
    id: "drill-pass-and-go",
    title: "Drive for a wet shot",
    time: "Driving and shooting",
    steps: [
      "One passer is at 2 and one driver at 3. Everyone else lines up behind 3 with the balls. Use both goals with more than " +
      "10 players.",
      "The driver passes to 2 and drives to the post. The pass back lands on the water in front of them, and they shoot.",
      "The driver gets their ball and becomes the passer. Take at least three shots each: one T, one pop and one screw shot.",
    ],
    levels: {
      Easier: "Play without a goalie, and use the same shot until it works.",
      Standard: "Play with a goalie, and change shots each time.",
      Harder: "Add a defender who swims with the driver and doesn't steal the ball.",
    },
  },
  {
    id: "drill-press-swim",
    title: "Stop, go and spin",
    time: "Swimming for defense",
    steps: [
      "Swim across in waves. On the whistle, stop with your hips up, then sprint again on the next one.",
      "Next, zigzag across, three strokes each way with your head up.",
      "Last, go in pairs. One drives, and the other spins and matches their strokes.",
    ],
    levels: {
      Easier: "Swim at your own pace, and use eggbeater for the turns.",
      Standard: "Go at full speed between whistles.",
      Harder: "The driver in each pair has a ball.",
    },
  },
  {
    id: "drill-release-3s",
    title: "Get open in groups of 3",
    time: "Passing under pressure",
    steps: [
      "One passer, one player trying to get open, and one defender pressing them.",
      "Get open by swimming at the defender and jumping back. If you can't, turn halfway and draw the foul.",
      "Switch jobs after five catches.",
    ],
    levels: {
      Easier: "The defender stays close with their hands off.",
      Standard: "The defender presses at full speed, and a dropped catch doesn't count.",
      Harder: "Pass back within 2 seconds, with the defender on you.",
    },
  },
  {
    id: "drill-half-court-press",
    title: "Half-court press, every spot",
    time: "Pressing",
    steps: [
      "Play 6-on-6 in half the pool. Everyone presses. Nobody drops to help, and nobody passes to set.",
      "After each possession, the defenders move over one spot. Everyone gets a turn at guarding set.",
    ],
    levels: {
      Easier: "The offense keeps the ball moving and doesn't drive.",
      Standard: "The offense can drive, and can shoot after three passes.",
      Harder: "If the ball gets from one side to the other, the defense stays in for another turn.",
    },
  },
  {
    id: "drill-penalty",
    title: "Penalty shots, tired",
    time: "Shooting",
    steps: [
      "Use both goals. Swim to half and back, then go straight to 5 m. Say your corner to the person leading the drill, quietly.",
      "On the whistle, shoot in one movement. Two players outside 6 m go for the rebound.",
      "Keep score by team, three shots each. Switch goalies halfway.",
    ],
    levels: {
      Easier: "Leave out the swim. Practice getting up on your legs with the ball in your hand.",
      Standard: "Swim first, then shoot within 10 seconds of getting there.",
      Harder: "Sprint the swim, and shoot within 5 seconds of getting there.",
    },
  },
  {
    id: "drill-drop-slide",
    title: "Drop, then go out",
    time: "Defense",
    steps: [
      "Put three players outside at 2, 3 and 4, with set and their defender inside. Three defenders guard the outside.",
      "The offense passes around the outside. Whoever is away from the ball drops in front of set, then goes out when their " +
      "player gets the ball.",
      'Call it out loud: "Drop" when you go in, and "Ball" when you go out. Switch after six passes.',
    ],
    levels: {
      Easier: "The offense holds the ball for 3 seconds before each pass.",
      Standard: "The offense passes at full speed and tries to get it into set.",
      Harder: "The offense can shoot whenever a defender goes out late.",
    },
  },
  {
    id: "drill-press-hands",
    title: "Press with one hand up",
    time: "Pressing",
    steps: [
      "Pair up, with one ball and a passer for each pair. The defender presses for 20 seconds with one hand up.",
      "The passer calls a foul each time the defender grabs, leans on or reaches over their player.",
      "Win by taking the pass away with no fouls. Switch after each turn.",
    ],
    levels: {
      Easier: "The offense stays in one place and moves their hips only.",
      Standard: "The offense can swim anywhere within 3 m of where they started.",
      Harder: "The offense can drive, and the defender has to get back in front.",
    },
  },
  {
    id: "drill-v-release",
    title: "V release around the outside",
    time: "Getting open",
    steps: [
      "Put five players outside, 1 to 5, and one at set. Pass around the outside, one spot at a time.",
      "Before you catch, swim in two or three strokes and come back out at an angle.",
      "Set picks a side. Whoever catches the ball on that side passes in, and set passes back out.",
    ],
    levels: {
      Easier: "Play without defenders, and call the name of the player you're passing to.",
      Standard: "Add defenders at 2 and 4, and one on set.",
      Harder: "Defend everyone. The ball has to go around once before it can go to set.",
    },
  },
  {
    id: "drill-drive-clear",
    title: "Drive, clear and fill",
    time: "Driving",
    steps: [
      "Put three attackers on one side at 1, 2 and 3, with the ball at 3. 2 drives to the post.",
      "3 looks at the driver first. If 2 isn't open and doesn't have inside water, 2 swims out to the wing and 1 " +
      "slides up to where 2 was.",
      "Pass to 1, who shoots. Run it on both sides.",
    ],
    levels: {
      Easier: "Play without defenders. Say who is driving before they go.",
      Standard: "Add a defender on the driver.",
      Harder: "Defend all three, and let the passer choose the driver or the player who fills.",
    },
  },
  {
    id: "drill-goalie-station",
    title: "Goalie station",
    time: "Goalies, while everyone else passes",
    steps: [
      "Move along the goal line from post to post in eggbeater, with your hands and elbows out of the water on every third trip.",
      "Lunge from the middle to each corner, five each side, and get back to the middle before the next one.",
      "Throw outlet passes to a player at half. Bring the ball up, move forward and aim for their hand.",
    ],
    levels: {
      Easier: "Keep your hands on the water, and take as long as you need between lunges.",
      Standard: "Someone points to the corner, and you go when they do.",
      Harder: "Someone shoots from 5 m after each lunge, to the other side.",
    },
  },
];

export const PDC_RULES = [
  {
    id: "scrim-dry-shot",
    title: "Shoot only off a dry pass",
    time: "Works on passing and catching",
    steps: [
      "You can shoot only if you caught the last pass without it touching the water.",
      "Any other shot is a turnover.",
    ],
  },
  {
    id: "scrim-make-it",
    title: "Score and keep the ball",
    time: "Works on defending after a goal",
    steps: [
      "The team that scores gets the ball back and starts again from half.",
      "After three goals in a row, the other team gets the ball.",
    ],
  },
  {
    id: "scrim-goal-kickout",
    title: "A goal earns a 6-on-5",
    time: "Works on 6-on-5, both ways",
    steps: [
      "After a goal, the team that scored gets the ball again with a 6-on-5.",
      "One defender waits in the corner for 20 seconds, then comes back in.",
    ],
  },
  {
    id: "scrim-wait-for-set",
    title: "No passes to set at first",
    time: "Works on driving and moving the ball",
    steps: [
      "For the first 5 minutes, nobody can pass to set. Score from a drive or an outside shot.",
      "After that, play the regular way.",
    ],
  },
  {
    id: "scrim-swim-for-goals",
    title: "Swim a lap for each goal",
    time: "Works on getting back on defense",
    steps: [
      "When a goal goes in, the team that let it in swims to the far wall and back.",
      "The next possession starts when everyone is back.",
    ],
  },
  {
    id: "scrim-5-seconds",
    title: "5 seconds with the ball",
    time: "Works on moving the ball",
    steps: [
      "Pass, shoot or start a drive within 5 seconds of getting the ball.",
      "A player nearby counts out loud. After 5, it's a turnover.",
    ],
  },
  {
    id: "scrim-press-rounds",
    title: "Press in three rounds",
    time: "Works on beating a press",
    steps: [
      "Round 1, 8 minutes: everyone presses, and nobody passes to set.",
      "Round 2, 8 minutes: everyone presses, and passes to set are allowed. Nobody drops to help.",
      "Round 3, the rest of the time: play the regular way.",
    ],
  },
  {
    id: "scrim-levels",
    title: "Games by level",
    time: "Works on playing people near your own level",
    steps: [
      "Split the group by level, then make even teams in each half. With enough players and four goals, run two games across " +
      "the pool.",
      "With one game, each level plays 7 minutes and then switches.",
      "Let people choose their level, and let them switch.",
    ],
  },
  {
    id: "scrim-half-court",
    title: "Half-court 3-on-3",
    time: "For 6 to 14 players",
    steps: [
      "Play 3-on-3 at one goal. After a steal or a save, pass out past 6 m before you attack.",
      "With 7 to 11 players, whoever scores stays in and the next three come in on defense. With 12 or more, play at both goals.",
      "No goalie? Aim for the corners, and count only the goals that go in off a pass.",
    ],
  },
];

/** @typedef {{ name: string, draft?: boolean, skills: string[], sets: string[], plays: string[],
 * minutes: Record<string, number>, note: string }} Starter */

const SWIM = "written-sprints-10";
/** Practice starts at 6:45 and the pool is ready at 7. Announcements and stretching take 5 of those 15 minutes before a
 * chalk talk, or all of them without one. @type {[string, number]} */
const DECK = ["deck-announcements", 5];
/** Each part with its minutes, in order. A part with 0 runs beside another one, so it has no time of its own. A play is
 * found by its name in the club's playbook, and left out if it isn't there.
 * @param {string} name @param {string[]} skills @param {[string, number][]} parts @param {string} note
 * @param {boolean} [draft] @returns {Starter} */
const plan = (name, skills, parts, note, draft) => ({
  name,
  draft,
  skills,
  sets: parts.map(([id]) => id).filter((id) => !/ /.test(id)),
  plays: parts.map(([id]) => id).filter((id) => / /.test(id)),
  minutes: Object.fromEntries(parts.filter(([, n]) => n)),
  note,
});

/** Plans to start from. Each adds up to 100 minutes, announcements and chalk talk included, which leaves 5 of Tsunami's
 * 105 for a huddle.
 * @type {Starter[]} */
export const STARTERS = [
  plan(
    "6-on-5",
    ["int-drop-manup", "comp-6on5", "int-man-down"],
    [DECK, ["talk-6-on-5", 10], [SWIM, 10], ["drill-triangle", 10], ["drill-three-teams", 25], ["scrim-6-on-5", 30], [
      "6 on 5: 6 in",
      10,
    ]],
    "We're working on 6-on-5, attacking and defending. Bring a dark cap and a light cap.",
  ),
  plan(
    "Wing out on the counter",
    ["comp-counter-iq", "comp-release"],
    [DECK, ["talk-wing-out", 10], [SWIM, 10], ["drill-3s", 10], ["drill-wing-out", 20], ["scrim-counter", 35], [
      "Wing Out & Counter-Attack 3v2",
      10,
    ]],
    "We're working on getting open for the goalie's first pass when the ball changes hands.",
  ),
  plan(
    "Counterattack",
    ["comp-counter-iq", "int-counter-d"],
    [DECK, ["talk-counter", 10], [SWIM, 10], ["drill-2-line", 10], ["drill-build-up", 25], ["scrim-counter", 40]],
    "We're working on counterattacks: 2-on-1, 3-on-2 and 4-on-3. Bring a dark cap and a light cap.",
  ),
  plan(
    "Shot blocking",
    ["int-field-block", "comp-field-block"],
    [DECK, ["talk-blocking", 10], ["swim-legs", 10], ["drill-post-to-post", 10], ["drill-blocking", 25], [
      "scrim-dry-shot",
      40,
    ]],
    "We're working on field blocking: which arm to put up, and which part of the goal to cover.",
  ),
  plan(
    "Ball-side drives and wet shots",
    ["int-drives", "rec-shooting"],
    [DECK, ["talk-wet-shots", 10], [SWIM, 10], ["drill-triangle", 10], ["drill-post-to-post", 5], [
      "drill-pass-and-go",
      15,
    ], [
      "scrim-no-swimming",
      45,
    ]],
    "We're working on driving to the ball side and shooting off the water. Watch the clips before you come.",
  ),
  plan(
    "Beat the press",
    ["rec-defense", "int-pressure-pass", "int-drives"],
    [
      DECK,
      ["talk-beat-press", 10],
      ["drill-press-swim", 10],
      ["drill-release-3s", 15],
      ["drill-half-court-press", 15],
      [
        "drill-post-to-post",
        10,
      ],
      ["scrim-press-rounds", 35],
    ],
    "We're working on pressing, and on beating a press. Everyone gets a turn at guarding set.",
  ),
  plan(
    "Tuesday games by level",
    [],
    [["deck-announcements", 15], [SWIM, 10], ["drill-3s", 10], ["drill-2-line", 10], ["scrim-levels", 55]],
    "Tonight is mostly games, split by level. There's no chalk talk.",
  ),
  plan(
    "5 m penalty shot",
    ["rec-shooting"],
    [DECK, ["talk-penalty", 10], [SWIM, 10], ["drill-post-to-post", 10], ["drill-penalty", 20], ["scrim-make-it", 45]],
    "We're working on the 5 m penalty shot, and who goes for the rebound.",
    true,
  ),
  plan(
    "Drop defense",
    ["comp-6on6", "int-field-block"],
    [DECK, ["talk-drop", 10], [SWIM, 10], ["drill-3s", 10], ["drill-drop-slide", 20], ["scrim-set", 35], [
      "2/4 Drop",
      10,
    ]],
    "We're working on dropping to help on set, and getting back out to your player.",
    true,
  ),
  plan(
    "Press without fouling",
    ["rec-defense", "int-contact-legs"],
    [DECK, ["talk-press", 10], ["drill-press-swim", 10], ["drill-release-3s", 10], ["drill-press-hands", 20], [
      "drill-half-court-press",
      10,
    ], ["scrim-press", 35]],
    "We're working on pressing with your legs and hips, so you don't get kicked out.",
    true,
  ),
  plan(
    "Passing under pressure",
    ["int-pressure-pass", "int-contact-legs"],
    [DECK, ["talk-pressure", 10], ["swim-legs", 10], ["drill-release-3s", 15], ["drill-monkey", 20], [
      "scrim-everyone",
      40,
    ], [
      "drill-goalie-station",
      0,
    ]],
    "We're working on passing with a defender on you. Change partners each round so you face different defenders.",
    true,
  ),
  plan(
    "V release, and finding set",
    ["comp-release", "comp-set-od"],
    [DECK, ["talk-release", 10], [SWIM, 10], ["drill-3s", 10], ["drill-v-release", 25], ["scrim-set", 40], [
      "drill-goalie-station",
      0,
    ]],
    "We're working on getting open around the outside, and seeing set when you catch the ball.",
    true,
  ),
  plan(
    "Driving offense",
    ["int-drives", "comp-6on6"],
    [DECK, ["talk-driving", 10], [SWIM, 10], ["drill-triangle", 10], ["drill-drive-clear", 20], [
      "scrim-no-swimming",
      35,
    ], [
      "6 on 6: Driving Through a Stuck Set",
      10,
    ]],
    "We're working on driving, then clearing out so the next player can fill your spot.",
    true,
  ),
  plan(
    "Small turnout, under 15 players",
    ["int-pressure-pass", "int-drives"],
    [["deck-announcements", 15], [SWIM, 10], ["drill-monkey", 15], ["drill-pass-and-go", 15], ["drill-counter", 15], [
      "scrim-half-court",
      30,
    ]],
    "It's a small group tonight, so everyone gets a lot of time with the ball.",
    true,
  ),
];

/** When a starter plan's chalk talk or main drill was last in another practice's plan, or null.
 * @param {Starter} starter @param {{ starts_at: string, sets: string[] }[]} others the latest plans, in any order */
export function lastUsed(starter, others) {
  const own = starter.sets.find((id) => id.startsWith("talk-"));
  const dates = own ? others.filter((x) => x.sets.includes(own)).map((x) => x.starts_at).sort() : [];
  return dates.length ? dates[dates.length - 1] : null;
}

// What other teams and a few studies found, beside the part of the plan it's about. Each one says what was found and who
// found it, and leaves the choice to whoever is planning (James, January 2, 2027). Someone opened and read every source.
const USAWP_MANUAL = "https://usawaterpolo.org/documents/2021/1/13/USAWP_Coaching_Manual_2021_Update.pdf";
/** @type {Record<string, { text: string, from: string, link: string }>} */
export const PLAN_NOTES = {
  focus: {
    text: "USA Water Polo's sample practice teaches drive defense, then works on it again in the scrimmage.",
    from: "USA Water Polo's coaching manual, page 69",
    link: USAWP_MANUAL + "#page=69",
  },
  order: {
    text: "USA Water Polo suggests changing the order now and then, so players don't go on autopilot.",
    from: "USA Water Polo's coaching manual, page 21",
    link: USAWP_MANUAL + "#page=21",
  },
  minutes: {
    text:
      "Late in the season, U.S. Olympic coach Monte Nitzkowski seldom spent more than 12 minutes on one part of the game.",
    from: "Monte Nitzkowski, Water Polo Planet",
    link: "http://www.waterpoloplanet.com/HTML_Monte_pages/mn02_Design_Practice_Schedule.html",
  },
  // These two go under the heading of their group in PLAN_ITEMS (swim-sets.js).
  Drills: {
    text:
      "In a study of 16 teenage players, each one got the ball about 25 times in a small 4-on-4 game with one goal, and " +
      "17 times in a bigger one with two.",
    from: "Perazzetti and others, Sports, 2026",
    link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC13307659/",
  },
  Scrimmages: {
    text:
      "A Texas high school plan saves the last 40 minutes of a two-hour practice for scrimmage. The first half of that " +
      "works on the day's skill.",
    from: "Texas high school coaching manual, page 5",
    link:
      "https://www.txwaterpolo.com/wp-content/uploads/2019/09/TISCA-Water-Polo-High-School-Coaching-Manual.pdf#page=5",
  },
};
