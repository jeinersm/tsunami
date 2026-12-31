// @ts-check
// The words in the rules guide (rules-guide.js): the plays, the signals, the 2027 changes, where World Aquatics differs and the
// questions. They load nothing else, so the search can read them too. Every call has the rule it comes from. "WP" numbers are
// USA Water Polo's rules for 2027-2028.

/** The calls, from smallest to biggest. White has the ball in the plays, and Blue defends. */
export const CALLS = {
  none: { name: "No foul", means: "Nothing happened, or it was fair. Keep swimming." },
  blue: {
    name: "Ordinary foul on Blue",
    means: "Something small. White gets a quick free throw, and nobody has to stop.",
  },
  white: {
    name: "Ordinary foul on White",
    means: "The same small foul, by the team with the ball. Blue gets it. Also called a turnover or a contra foul.",
  },
  out: {
    name: "Kickout",
    means:
      "Someone was held, sunk, blocked or splashed. They're out for up to 20 seconds. The rulebook says exclusion.",
  },
  pen: {
    name: "Penalty shot",
    means: "The foul stopped a likely goal. White shoots from 5 m with only the goalie in the way.",
  },
};
/** @typedef {keyof typeof CALLS} Call */

/** What a referee asks, in order. */
export const QUESTIONS = [
  {
    q: "Is that player holding the ball?",
    a: "Touching it, lifting it or carrying it counts. Swimming with it in front of you doesn't. If they're holding it, you can grab them. If they aren't, you can't.",
  },
  {
    q: "Where are they?",
    a: "Outside 6 m, a grab is a kickout. Inside 6 m, the same grab can be a penalty shot.",
  },
  {
    q: "Would they probably have scored?",
    a: "They're facing the goal, nobody but the goalie is in the way, and the ball is in reach. If the foul stopped that, it's a penalty shot.",
  },
  {
    q: "Who would the whistle help?",
    a: "If stopping play would help the team that fouled, the referee lets it go. It looks like a missed call, and it's a good one.",
  },
];

/** What happens when Blue grabs White from behind, for the tool. The key is what White has, then where they are.
 * @type {Record<string, { call: Call, why: string, rule: string }>} */
export const GRABS = {
  "hold out": {
    call: "none",
    why: "White is holding the ball, so Blue can grab, pull and fight for it.",
    rule: "WP 22.9",
  },
  "hold back": {
    call: "none",
    why: "White is close to the goal but has their back to it, and is holding the ball. Blue can fight for it.",
    rule: "WP 22.9 and 23.9",
  },
  "hold face": {
    call: "pen",
    why:
      "White is facing the goal and about to shoot. From behind, Blue may touch only the ball or the hand that's holding it.",
    rule: "WP 23.9",
  },
  "reach out": {
    call: "out",
    why: "White was reaching for the ball but wasn't holding it yet. Blue has to wait until they touch it.",
    rule: "WP 22.9",
  },
  "reach back": {
    call: "out",
    why:
      "White wasn't holding the ball. With their back to the goal, a goal wasn't likely yet, so it's not a penalty shot.",
    rule: "WP 22.9",
  },
  "reach face": {
    call: "pen",
    why: "White was facing the goal with the ball in reach. Without the grab, that's probably a goal.",
    rule: "WP 23.2",
  },
  "far out": {
    call: "out",
    why:
      "The rule asks if White was holding the ball, not if the pass was any good. If the grab changed nothing, though, the referee may let play go on.",
    rule: "WP 22.9 and 7.3",
  },
  "far back": {
    call: "out",
    why: "White never had the ball, so Blue can't hold them. White couldn't have scored either, so it's a kickout.",
    rule: "WP 22.9",
  },
  "far face": {
    call: "out",
    why:
      "White was in a great spot, but the ball was out of reach. A goal wasn't likely, so it's a kickout and not a penalty shot.",
    rule: "WP 22.9 and 23.2",
  },
};

/** A play to watch and call. scene is two players in the water (rules-scenes.js), and pool is the pool from above, in meters:
 * across from the middle of the goal, and out from the goal line. clock is the shot clock and time is what's left in the game. W is White and B is Blue, and the number is the cap.
 * right is a call, or the number of the right answer when the play has its own answers. change says what would make it another call.
 * @typedef {{ at: Record<string, [number, number]>, ball?: [number, number], clock?: number, time?: number, foul?: [number, number],
 *   under?: string[] }} Frame
 * @typedef {{ id: string, title: string, what: string, scene?: string, at?: [number, number], pool?: Frame[], ask?: string,
 *   answers?: string[], right: Call | number, signals: string[], why: string, change?: string, abroad?: string, isNew?: boolean,
 *   rule: string }} Play */

const GOALIE = /** @type {[number, number]} */ ([0, 0.6]);

/** @type {{ id: string, name: string, line: string, intro: string, plays: Play[] }[]} */
export const LEVELS = [
  {
    id: "brand-new",
    name: "Brand new",
    line: "You've never seen a game",
    intro: "White has the ball and wants to score. Blue is in the way. That's enough to start.",
    plays: [
      {
        id: "push",
        title: "A little shove",
        what: "The ball lands near White. Blue shoves White in the back before White gets to it.",
        scene: "push",
        at: [2, 8],
        right: "blue",
        signals: ["foul", "pushing"],
        why:
          "It's an ordinary foul, the most common call there is. White gets a quick free throw. Nobody stops and nobody is in trouble.",
        change: "If White had the ball in hand, pushing them would be fair.",
        rule: "WP 21.9",
      },
      {
        id: "two-hands",
        title: "Two hands on the ball",
        what: "White catches a pass with both hands.",
        scene: "two",
        at: [-3, 8],
        right: "white",
        signals: ["turnover"],
        why: "Field players use one hand at a time. It's an ordinary foul on White, so Blue gets the ball.",
        change: "A goalie can use two hands within 6 m of their own goal.",
        rule: "WP 21.8",
      },
      {
        id: "wall",
        title: "A hand on the wall",
        what: "White holds on to the end of the pool and catches a pass.",
        scene: "wall",
        at: [-8, 0.6],
        right: "white",
        signals: ["turnover"],
        why: "You can't hold or push off the wall while the game is going. Yes, it's tiring. That's the sport.",
        change: "At practice, hold the wall whenever you need to. Nobody blows a whistle at you for resting.",
        rule: "WP 21.4",
      },
      {
        id: "standing",
        title: "Tall all of a sudden",
        what: "In the shallow end, White rises up to catch a high pass. Look underwater before you decide.",
        scene: "stand",
        at: [4, 9],
        right: "white",
        signals: ["standing", "turnover"],
        why: "White is standing on the bottom. You can't play the ball, walk or jump while you're touching the floor.",
        change: "A goalie can stand within 6 m of their own goal.",
        rule: "WP 21.5",
      },
      {
        id: "fair-grab",
        title: "A grab that looks bad",
        what: "White catches the ball and holds it up. Blue grabs them, pulls them back and knocks the ball loose.",
        scene: "hold",
        at: [1, 8],
        right: "none",
        signals: ["none"],
        why:
          "White is holding the ball, so Blue can grab, pull and even sink them. This is why people say to get rid of it quickly.",
        change: "Kicking, hitting or splashing someone in the face is never fair, ball or no ball.",
        rule: "WP 22.8 and 22.9",
      },
      {
        id: "grab",
        title: "The same grab, a second earlier",
        what: "White reaches for the ball. Blue grabs them and pulls them back before they touch it.",
        scene: "reach",
        at: [1, 8],
        right: "out",
        signals: ["exclusion", "pullback"],
        why:
          "White wasn't holding the ball yet, so Blue can't hold them. Blue is kicked out, and White's team has one more player for up to 20 seconds.",
        change: "Close to the goal, with White about to score, it's a penalty shot.",
        abroad: "The kickout is 18 seconds.",
        rule: "WP 22.9",
      },
      {
        id: "free-throw",
        title: "White was fouled. Now what?",
        what: "The whistle goes for White. White lifts the ball, drops it on the water and swims. Blue backs away.",
        scene: "free",
        at: [0, 8],
        ask: "What should White do after the whistle?",
        answers: ["Wait until everyone stops", "Get the ball moving right away", "Shake Blue's hand"],
        right: 1,
        signals: ["foul:Free throw"],
        why: "A free throw is quick. Pass it, or drop it from your hand and go. Everyone else is already moving.",
        change: "Take too long and Blue gets the ball.",
        rule: "WP 20.2 and 21.12",
      },
      {
        id: "sent-out",
        title: "You're kicked out",
        what: "The referee points at Blue 3, then out to the side.",
        pool: [
          { at: { B1: GOALIE, B3: [1, 4], W3: [2, 4.4], W2: [-4, 7] }, ball: [-3.4, 7], foul: [1.5, 4.2] },
          { at: { B1: GOALIE, B3: [5.5, 4], W3: [2, 4.4], W2: [-4, 7] }, ball: [-3.4, 7] },
          { at: { B1: GOALIE, B3: [9, 1], W3: [2, 4.4], W2: [-4, 7] }, ball: [-3.4, 7] },
        ],
        ask: "Where does Blue 3 go?",
        answers: ["Out of the water, to the bench", "To the corner by their own goal", "To the middle of the pool"],
        right: 1,
        signals: ["exclusion"],
        why:
          "Stay in the water and swim to the corner by your own goal, around everyone and not through them. Then wait for the wave.",
        change: "Climb out of the pool and you're out for the rest of the game.",
        rule: "WP 22.2",
      },
      {
        id: "side-line",
        title: "Over the side",
        what: "White 2 throws a pass to White 4. It goes over the side line, and nobody touches it.",
        pool: [
          { at: { B1: GOALIE, W2: [-3, 7], W4: [6, 6], B4: [5, 5], B2: [-2.5, 5.6] }, ball: [-2.4, 7] },
          { at: { B1: GOALIE, W2: [-3, 7], W4: [7.5, 6.2], B4: [6, 5.4], B2: [-2.5, 5.6] }, ball: [10.4, 7.2] },
        ],
        ask: "Whose ball is it?",
        answers: ["White's. They were attacking", "Blue's", "Whoever gets there first"],
        right: 1,
        signals: ["turnover"],
        why: "The last team to touch it loses it.",
        change: "If a Blue field player blocks a shot over the side, it's still Blue's ball.",
        rule: "WP 21.13",
      },
    ],
  },
  {
    id: "first-season",
    name: "First season",
    line: "You play, and you wonder what just happened",
    intro: "These come up every single night.",
    plays: [
      {
        id: "ball-under",
        title: "They pushed it under",
        what: "White holds the ball up. Blue grabs White's arm and pushes it down until the whole ball is underwater.",
        scene: "under",
        at: [-2, 7],
        right: "white",
        signals: ["under", "turnover"],
        why:
          "It doesn't matter who pushed. When a player is tackled and the ball goes under, the foul is on the one holding it.",
        change: "The whole ball has to go under. If any of it shows, keep playing.",
        abroad: "Hiding the ball underwater is a foul even when nobody is tackling you.",
        rule: "WP 21.6",
      },
      {
        id: "two-meters",
        title: "Too close, too soon",
        what:
          "White 2 waits right in front of the goal while the ball is still out at White 4. Then the pass comes in.",
        pool: [
          { at: { B1: GOALIE, W2: [-1.5, 1.3], W4: [3, 7], B2: [-1.8, 2.6], B4: [2.6, 5.8] }, ball: [3.6, 7] },
          {
            at: { B1: GOALIE, W2: [-1.5, 1.3], W4: [3, 7], B2: [-1.8, 2.6], B4: [2.6, 5.8] },
            ball: [-1.1, 1.5],
            foul: [-1.5, 1.3],
          },
        ],
        right: "white",
        signals: ["two", "turnover"],
        why:
          "Attackers can't be in the box in front of the goal unless the ball got there before them. The box is 2 m deep and goes 2 m past each post.",
        change: "Out to the side of the box, White can be as close to the end line as they like.",
        rule: "WP 21.10",
      },
      {
        id: "goal-throw",
        title: "Wide of the goal",
        what: "White 3 shoots. The ball misses the goal and goes out over the end. Nobody touches it.",
        pool: [
          { at: { B1: GOALIE, W3: [2, 6], B3: [1.4, 4.6], W2: [-4, 4], B2: [-3.4, 3] }, ball: [2.5, 6] },
          { at: { B1: [1, 0.6], W3: [2, 6], B3: [1.4, 4.6], W2: [-4, 4], B2: [-3.4, 3] }, ball: [3.4, -0.9] },
        ],
        ask: "What's next?",
        answers: ["A corner throw for White", "A goal throw for Blue", "White tries again"],
        right: 1,
        signals: ["foul:Goal throw"],
        why:
          "Blue starts again from within 2 m of their goal. It's the same if a Blue field player blocks the shot and it goes over the end.",
        change: "If Blue's goalie touches it last, White gets a corner throw.",
        rule: "WP 17.1",
      },
      {
        id: "corner-throw",
        title: "Off the goalie's fingers",
        what: "White 3 shoots. Blue's goalie tips it over the end line, beside the goal.",
        pool: [
          { at: { B1: GOALIE, W3: [2, 6], B3: [1.4, 4.6], W2: [-4, 4], B2: [-3.4, 3] }, ball: [2.5, 6] },
          { at: { B1: [1.5, 0.6], W3: [2, 6], B3: [1.4, 4.6], W2: [-4, 4], B2: [-3.4, 3] }, ball: [1.6, 0.4] },
          { at: { B1: [1.5, 0.6], W3: [2, 6], B3: [1.4, 4.6], W2: [-4, 4], B2: [-3.4, 3] }, ball: [3.4, -0.9] },
        ],
        ask: "What's next?",
        answers: ["A corner throw for White", "A goal throw for Blue", "A penalty shot"],
        right: 0,
        signals: ["foul:Corner throw"],
        why:
          "White takes it from 2 m, on the side where it went out. Everyone else on White has to be outside 2 m until it's thrown.",
        change: "It's also a corner if a Blue player sends it over the end any other way than blocking a shot.",
        rule: "WP 18.1 to 18.3",
      },
      {
        id: "splash",
        title: "A face full of water",
        what: "White holds the ball up to pass. Blue sweeps a wave of water into White's face.",
        scene: "splash",
        at: [-1, 7],
        right: "out",
        signals: ["exclusion"],
        why:
          "White is holding the ball, and it's still a kickout. Splashing someone in the face on purpose is never fair.",
        change: "If White was inside 6 m and shooting, it's a penalty shot.",
        abroad: "It's a kickout there too, for 18 seconds.",
        rule: "WP 22.7",
      },
      {
        id: "two-hand-block",
        title: "Jazz hands",
        what: "White throws from 8 m out. Blue rises up and blocks it with both hands.",
        scene: "block",
        at: [0, 8],
        right: "out",
        signals: ["exclusion"],
        why: "Field players block with one arm. Two hands outside 6 m is a kickout.",
        change: "Inside 6 m, two hands on a shot that was going in is a penalty shot.",
        abroad: "In front of the goal, two hands on any pass or shot is a penalty shot, even if it wasn't going in.",
        rule: "WP 22.6 and 23.2",
      },
      {
        id: "crowding",
        title: "Not giving them room",
        what:
          "The referee gives White a free throw. Blue stays right there and puts an arm up in White's face to block it.",
        scene: "crowd",
        at: [3, 7],
        right: "out",
        signals: ["exclusion"],
        why:
          "After a foul, Blue has to move away before they put an arm up. This is the easiest kickout in the sport to avoid.",
        change: "Back off first, then raise your arm, and it's fair.",
        abroad: "You have to back off at least 1 meter. USA Water Polo doesn't give a number.",
        rule: "WP 20.2 and 22.5",
      },
      {
        id: "shot-clock",
        title: "Your own rebound",
        what: "White shoots with 6 seconds on the shot clock. Blue's goalie blocks it, and White 2 gets the ball back.",
        pool: [
          {
            at: { B1: GOALIE, W3: [2, 6.5], W2: [-3, 3.6], B2: [-2.4, 2.6], B3: [1.4, 5] },
            ball: [2.5, 6.5],
            clock: 6,
          },
          {
            at: { B1: [0.6, 0.6], W3: [2, 6.5], W2: [-3, 3.6], B2: [-2.4, 2.6], B3: [1.4, 5] },
            ball: [0.6, 1.2],
            clock: 6,
          },
          { at: { B1: [0.6, 0.6], W3: [2, 6.5], W2: [-2.6, 3.8], B2: [-2, 2.6], B3: [1.4, 5] }, ball: [-2.1, 3.8] },
        ],
        ask: "What does the shot clock say now?",
        answers: ["6 seconds", "20 seconds", "30 seconds"],
        right: 1,
        signals: ["none"],
        why:
          "A shot that comes back to you is worth 20 more seconds. A corner throw and a kickout give you 20 too. A new possession is 30.",
        change: "After a kickout with more than 20 seconds left, the clock just keeps going.",
        abroad: "It's 18 seconds for a rebound, and 28 for a new possession.",
        rule: "WP 21.14 and 2027 change 6",
      },
      {
        id: "early-return",
        title: "Back too early",
        what: "Blue 3 is in the corner after a kickout. White has the ball. Blue 3 swims in before anyone waves.",
        pool: [
          { at: { B1: GOALIE, B3: [9, 1], W4: [3, 7], W2: [-3, 3], B2: [-2, 3] }, ball: [3.6, 7] },
          { at: { B1: GOALIE, B3: [5.5, 3], W4: [3, 7], W2: [-3, 3], B2: [-2, 3] }, ball: [3.6, 7], foul: [5.5, 3] },
        ],
        right: "pen",
        signals: ["penalty"],
        why:
          "Wait for the wave from the referee or the flag from the desk. Coming in without it gives White a penalty shot, and Blue 3 gets another personal foul.",
        change: "If Blue had the ball, Blue 3 would be kicked out again and White would get the ball.",
        abroad: "It's a penalty shot whichever team has the ball.",
        rule: "WP 22.17",
      },
    ],
  },
  {
    id: "intermediate",
    name: "Intermediate",
    line: "You know the calls. Now you use them",
    intro: "Knowing these is worth a goal a game, and it costs you nothing.",
    plays: [
      {
        id: "direct-shot",
        title: "Fouled at 7 meters",
        what: "Blue 4 fouls White 4 at 7 m. White 4 picks up the ball and shoots right away. It goes in.",
        pool: [
          {
            at: { B1: GOALIE, W4: [2, 7], B4: [1.4, 6.2], W2: [-3, 3], B2: [-2.2, 2.6] },
            ball: [2.6, 7],
            foul: [1.7, 6.6],
          },
          { at: { B1: [0.6, 0.6], W4: [2, 7], B4: [1, 5.6], W2: [-3, 3], B2: [-2.2, 2.6] }, ball: [-1, -0.4] },
        ],
        ask: "Does it count?",
        answers: ["Yes", "No. White had to pass first", "No. Everyone has to be ready"],
        right: 0,
        signals: ["goal"],
        why:
          "If the ball and the player are outside 6 m, a free throw can go straight at the goal. It has to be one quick motion.",
        change:
          "After a goal, a timeout, an injury or a ball over the side, you have to put it in play before you shoot.",
        rule: "WP 15.3",
      },
      {
        id: "inside-six",
        title: "Fouled at 5 meters",
        what: "Blue 4 fouls White 4 at 5 m. White 4 picks up the ball and shoots right away. It goes in.",
        pool: [
          {
            at: { B1: GOALIE, W4: [2, 5], B4: [1.4, 4.2], W2: [-4, 3], B2: [-3.2, 2.6] },
            ball: [2.6, 5],
            foul: [1.7, 4.6],
          },
          { at: { B1: [0.6, 0.6], W4: [2, 5], B4: [1, 3.6], W2: [-4, 3], B2: [-3.2, 2.6] }, ball: [-1, -0.4] },
        ],
        ask: "Does it count?",
        answers: ["Yes", "No. It was too close for a direct shot", "Only if the goalie touched it"],
        right: 1,
        signals: ["turnover"],
        why:
          "Inside 6 m you can't shoot straight from a free throw. Pass it, or put it in play and swim out past 6 m. After that you can shoot from anywhere.",
        change: "At 7 m it would have counted.",
        rule: "WP 15.3",
      },
      {
        id: "swim-off",
        title: "Just swim",
        what: "White 5 is fouled, and the ball is floating. White 5 swims to it and keeps going without picking it up.",
        pool: [
          {
            at: { B1: GOALIE, W5: [-4, 9.5], B5: [-4.4, 8.4], W2: [3, 4], B2: [2.4, 3] },
            ball: [-3.2, 8.8],
            foul: [-4.2, 9],
          },
          { at: { B1: GOALIE, W5: [-3.2, 8.9], B5: [-4.8, 8], W2: [3, 4], B2: [2.4, 3] }, ball: [-2.8, 8.2] },
          { at: { B1: GOALIE, W5: [-1.6, 6.4], B5: [-3.6, 6.8], W2: [3, 4], B2: [2.4, 3] }, ball: [-1.3, 5.7] },
        ],
        right: "none",
        signals: ["none"],
        why:
          "From January 1, 2027, swimming with the ball puts it in play. You don't have to pick it up and drop it anymore.",
        change: "Passing it from one hand to the other along the water still doesn't count.",
        abroad: "Swimming off counts there too, and so does passing it from one hand to the other.",
        isNew: true,
        rule: "WP 20.4 and 2027 change 5",
      },
      {
        id: "from-behind",
        title: "Caught from behind",
        what: "White is 4 m out, facing the goal, with the ball up. Blue catches up and pulls the shooting arm back.",
        scene: "behind",
        at: [0.5, 4],
        right: "pen",
        signals: ["penalty"],
        why:
          "Inside 6 m, you can't foul someone from behind who's going at the goal. It counts even though White is holding the ball.",
        change:
          "Blue may touch only the ball or the hand on it. If White scores anyway, the goal counts and there's no penalty shot.",
        abroad:
          "White has to be shooting, not only swimming at the goal, and in the area in front of it. And Blue may touch only the ball, not the hand.",
        rule: "WP 23.9",
      },
      {
        id: "swim-over",
        title: "Over the top",
        what: "White is swimming to get open. Blue swims up onto White's back and pushes them under.",
        scene: "over",
        at: [-3, 9],
        right: "out",
        signals: ["exclusion", "impeding"],
        why:
          "Swimming over someone's back, shoulders or legs is impeding. White didn't have the ball, so it's a kickout.",
        change: "White can be kicked out for this too. Swimming across a defender's legs is the same foul.",
        abroad: "When the attacker does it, it's an ordinary foul, and the other team gets the ball.",
        rule: "WP 22.8",
      },
      {
        id: "sinking",
        title: "Down you go",
        what: "White is waiting for a pass. Blue puts a hand on White's shoulder and pushes them down.",
        scene: "sink",
        at: [0, 3],
        right: "out",
        signals: ["exclusion", "sinking"],
        why:
          "White wasn't holding the ball, so Blue can't sink them. In front of the goal, this is the most common kickout there is.",
        change: "If the pass was in White's reach with an open goal, it could be a penalty shot.",
        rule: "WP 22.9",
      },
      {
        id: "tactical",
        title: "Stopping the counter",
        what:
          "White steals the ball, and White 6 breaks away. White 5 swims with the ball, and Blue 5 shoves them to slow them down.",
        pool: [
          { at: { B1: GOALIE, W5: [-3, 11.5], B5: [-3.4, 10.6], W6: [3, 8], B6: [4, 9.4] }, ball: [-2.4, 11.5] },
          {
            at: { B1: GOALIE, W5: [-2.8, 11], B5: [-3.2, 10.5], W6: [2.4, 5.6], B6: [3.8, 7.6] },
            ball: [-2.2, 11],
            foul: [-3, 10.8],
          },
        ],
        right: "out",
        signals: ["exclusion"],
        why:
          "A foul on purpose to stop an attack is a kickout, anywhere in the pool. Even a small one. The rulebook calls it a tactical foul.",
        change: "The same shove in a slow attack, with everyone back, is only an ordinary foul.",
        rule: "WP 22.11",
      },
      {
        id: "good-pick",
        title: "A wall of one",
        what: "White 3 stops and holds still, hands up. White 2 swims past, and Blue 2 runs into White 3.",
        pool: [
          {
            at: { B1: GOALIE, W2: [-5, 6], B2: [-4.2, 5.2], W3: [-2, 5.4], B3: [-1.4, 4.4], W4: [3, 8] },
            ball: [3.6, 8],
          },
          {
            at: { B1: GOALIE, W2: [-2.2, 6.8], B2: [-2.9, 5.6], W3: [-2, 5.4], B3: [-1.4, 4.4], W4: [3, 8] },
            ball: [3.6, 8],
          },
          {
            at: { B1: GOALIE, W2: [0.4, 5.4], B2: [-2.8, 5.4], W3: [-2, 5.4], B3: [-1.2, 4.4], W4: [3, 8] },
            ball: [0.9, 5.6],
          },
        ],
        right: "none",
        signals: ["none"],
        why: "That's a fair pick. White 3 was still before Blue 2 got there, and didn't grab or stick their arms out.",
        change:
          "If White 3 holds Blue 2, or moves into them, it's a foul on White. The details here come from college rules, because USA Water Polo's rulebook doesn't describe picks.",
        rule: "WP 22.8, with the NCAA's 2026 notes on picks",
      },
      {
        id: "duck-under",
        title: "The submarine",
        what:
          "White 6 and Blue 6 are fighting for the spot in front of the goal. White 6 ducks underwater and comes up on the inside.",
        pool: [
          { at: { B1: GOALIE, W6: [0, 3.6], B6: [0, 2.6], W3: [1, 7.5] }, ball: [1.6, 7.5] },
          {
            at: { B1: GOALIE, W6: [0.4, 2.8], B6: [0, 2.8], W3: [1, 7.5] },
            ball: [1.6, 7.5],
            under: ["W6"],
            foul: [0.2, 2.8],
          },
          { at: { B1: GOALIE, W6: [0.2, 2.2], B6: [0, 3.2], W3: [1, 7.5] }, ball: [1.6, 7.5] },
        ],
        right: "white",
        signals: ["turnover"],
        why: "An attacker can't go under to win a better spot. Blue gets the ball.",
        change: "If Blue 6 ducks under to take the inside away, it's worse. That's a kickout.",
        rule: "WP 21.18",
      },
    ],
  },
  {
    id: "competitive",
    name: "Competitive",
    line: "The calls that decide close games",
    intro: "Know these before the last two minutes, when nobody can think.",
    plays: [
      {
        id: "advantage",
        title: "The foul nobody called",
        what: "White 6 swims at the goal alone. Blue 6 shoves them from the side at 8 m. White 6 keeps going.",
        pool: [
          { at: { B1: GOALIE, W6: [0.6, 8.6], B6: [1.6, 8.4] }, ball: [0.5, 7.8] },
          { at: { B1: GOALIE, W6: [0.2, 7.4], B6: [1.2, 7.8] }, ball: [0.1, 6.6], foul: [0.7, 7.6] },
          { at: { B1: GOALIE, W6: [0, 5], B6: [1.4, 6.6] }, ball: [-0.1, 4.2] },
        ],
        ask: "What does a good referee do?",
        answers: ["Blow the whistle for White", "Let it go", "Kick Blue 6 out every time"],
        right: 1,
        signals: ["none"],
        why:
          "White 6 has the goal to themselves. Stopping for a free throw would only help Blue. It's a rule, and it's called advantage.",
        change: "If the foul takes the chance away, the referee calls it, and it's a kickout or a penalty shot.",
        rule: "WP 7.3",
      },
      {
        id: "likely-goal",
        title: "Alone in front",
        what:
          "The pass drops right in front of White 6, who is facing the goal at 3 m. Only the goalie is there. Blue 6 pulls White 6 back.",
        pool: [
          { at: { B1: GOALIE, W6: [0, 3.4], B6: [0.5, 4.3], W4: [4, 7.5], B4: [3.2, 6.4] }, ball: [4.6, 7.5] },
          {
            at: { B1: GOALIE, W6: [0, 3.2], B6: [0.4, 4], W4: [4, 7.5], B4: [3.2, 6.4] },
            ball: [-0.2, 2.3],
            foul: [0.2, 3.6],
          },
        ],
        right: "pen",
        signals: ["penalty"],
        why: "White 6 was facing the goal, nobody was in between, and the ball was in reach. That's a likely goal.",
        change: "Take away any one of those and it's a kickout.",
        abroad: "It has to be in the area in front of the goal. That's 6 m deep, and 2 m past each post.",
        rule: "WP 23.2",
      },
      {
        id: "back-to-goal",
        title: "Same spot, other way around",
        what: "White 6 is at 3 m with their back to the goal. As the pass comes in, Blue 6 pulls them back.",
        pool: [
          { at: { B1: GOALIE, W6: [0, 3.2], B6: [0, 2.2], W4: [4, 7.5], B4: [3.2, 6.4] }, ball: [4.6, 7.5] },
          {
            at: { B1: GOALIE, W6: [0, 3], B6: [0, 2.1], W4: [4, 7.5], B4: [3.2, 6.4] },
            ball: [0.4, 4.2],
            foul: [0, 2.6],
          },
        ],
        right: "out",
        signals: ["exclusion", "pullback"],
        why: "White 6 still had to turn around with Blue 6 in the way. A goal was possible, but not likely.",
        change: "If White 6 gets turned and is facing the goal, holding them becomes a penalty shot.",
        rule: "WP 22.9 and 23.2",
      },
      {
        id: "both-out",
        title: "You both go",
        what:
          "White has the ball outside. In front of the goal, White 6 and Blue 6 have both got hold of each other. The referee kicks out both.",
        pool: [
          {
            at: { B1: GOALIE, W6: [0, 3], B6: [0.9, 3], W4: [4, 7.5], B4: [3.2, 6.4] },
            ball: [4.6, 7.5],
            clock: 14,
            foul: [0.45, 3],
          },
        ],
        ask: "What happens next?",
        answers: [
          "White keeps the ball, with 14 seconds left",
          "White keeps the ball, with 20 seconds",
          "The referee throws the ball in for anyone",
        ],
        right: 0,
        signals: ["both"],
        why:
          "Both are out for 20 seconds, or until the ball changes hands. White had the ball, so White keeps it, and the shot clock doesn't move.",
        change: "If nobody had the ball, the referee throws it in for both teams, with 30 seconds on the clock.",
        abroad: "Both are out for 18 seconds.",
        rule: "WP 22.16",
      },
      {
        id: "in-the-way",
        title: "The scenic route",
        what: "Blue 3 is kicked out and swims straight through the middle of White's attack. A pass hits them.",
        pool: [
          { at: { B1: GOALIE, B3: [-3, 4.6], W2: [-4, 2.6], W3: [4, 2.6], W4: [2, 6.6] }, ball: [2.6, 6.6] },
          { at: { B1: GOALIE, B3: [0, 4], W2: [-4, 2.6], W3: [4, 2.6], W4: [2, 6.6] }, ball: [0.6, 4.6], foul: [0, 4] },
        ],
        right: "pen",
        signals: ["penalty"],
        why:
          "Blue 3 chose to swim through the play, and got in the way. It's a penalty shot, and another personal foul for Blue 3.",
        change:
          "If Blue 3 was going around and got hit by a wild pass, it wasn't on purpose. Then it isn't a penalty shot.",
        rule: "WP 22.21 and 23.4",
      },
      {
        id: "eighth-player",
        title: "Eight is a party",
        what: "After a substitution, Blue has eight players in the water. Blue 9 jumped in too soon.",
        pool: [
          {
            at: { B1: GOALIE, B2: [-4, 3], B3: [-2, 4], B4: [0, 3], B5: [2, 4], B6: [4, 3], B7: [0, 6], W4: [2, 8] },
            ball: [2.6, 8],
          },
          {
            at: {
              B1: GOALIE,
              B2: [-4, 3],
              B3: [-2, 4],
              B4: [0, 3],
              B5: [2, 4],
              B6: [4, 3],
              B7: [0, 6],
              B9: [7, 5],
              W4: [2, 8],
            },
            ball: [2.6, 8],
            foul: [7, 5],
          },
        ],
        ask: "What happens to Blue 9?",
        answers: [
          "One personal foul, and White gets a penalty shot",
          "Out for the rest of the game, and White gets a penalty shot",
          "Nothing, if they leave quickly",
        ],
        right: 0,
        signals: ["penalty"],
        why: "Until 2027, Blue 9 was out for the rest of the game. Now they get one personal foul and can play again.",
        change:
          "Someone who isn't allowed to play anymore, such as after three personal fouls, is still out for the game.",
        isNew: true,
        rule: "WP 23.6 and 2027 change 8",
      },
      {
        id: "say-no",
        title: "No thank you",
        what: "White is up by one goal with 40 seconds left. White gets a penalty shot.",
        pool: [
          {
            at: { B1: GOALIE, W4: [0, 5], B2: [-2, 6.4], B3: [2, 6.4], W2: [-4, 6.6], W3: [4, 6.6] },
            ball: [0.6, 5],
            time: 40,
          },
        ],
        ask: "Does White have to shoot?",
        answers: ["Yes, always", "No. White can keep the ball instead", "No, but then Blue gets it"],
        right: 1,
        signals: ["penalty"],
        why:
          "In the last minute, White's coach can choose to keep the ball, with a new 30 seconds. With 40 left and a one-goal lead, that's nearly the whole game.",
        change: "The coach has to say so right away. Decide who does that before the game.",
        abroad: "You get 28 seconds.",
        rule: "WP 23.10",
      },
      {
        id: "buzzer",
        title: "In the air at the buzzer",
        what: "White 3 shoots. The buzzer goes while the ball is in the air. It hits the post, then goes in.",
        pool: [
          { at: { B1: GOALIE, W3: [-2, 6.5], B3: [-1.6, 5.2] }, ball: [-1.4, 6.5], time: 1 },
          { at: { B1: [-0.8, 0.6], W3: [-2, 6.5], B3: [-1.6, 5.2] }, ball: [1.5, 0.1], time: 0 },
          { at: { B1: [-0.8, 0.6], W3: [-2, 6.5], B3: [-1.6, 5.2] }, ball: [0.8, -0.5], time: 0 },
        ],
        ask: "Does it count?",
        answers: ["Yes", "No. Time was up", "Only if it goes straight in"],
        right: 0,
        signals: ["goal"],
        why:
          "It left White 3's hand in time. It can bounce off the post, the goalie, a defender or the water and still count.",
        change: "If another White player touches it on purpose on the way in, it doesn't count.",
        rule: "WP 15.4",
      },
      {
        id: "end-line",
        title: "Off the lane line",
        what:
          "White's shot misses. The ball hits the lane line beside the goal and drops back into the pool. White 2 grabs it.",
        pool: [
          { at: { B1: GOALIE, W3: [1, 6], W2: [-4, 2], B2: [-3.2, 2.6], B3: [0.6, 4.6] }, ball: [1.6, 6] },
          { at: { B1: [-0.6, 0.6], W3: [1, 6], W2: [-4, 2], B2: [-3.2, 2.6], B3: [0.6, 4.6] }, ball: [-3, -0.3] },
          { at: { B1: [-0.6, 0.6], W3: [1, 6], W2: [-3.6, 1.6], B2: [-3, 2.6], B3: [0.6, 4.6] }, ball: [-3.2, 1.1] },
        ],
        right: "none",
        signals: ["none"],
        why:
          "From 2027, the ball is live until it goes all the way over the line. It's the same for the ends as for the sides.",
        change:
          "Not every pool has that line on the goal. Without one, it's out when it crosses the goal line. Ask before the game.",
        abroad: "It's the same there, since November 2026.",
        isNew: true,
        rule: "WP 17.1, 18.1 and 2027 change 3",
      },
    ],
  },
  {
    id: "referee",
    name: "In the referee's shoes",
    line: "Two people see it differently, and both have a point",
    intro: "You get one look, from the side, with splashing. Good luck.",
    plays: [
      {
        id: "dive",
        title: "And the award goes to",
        what: "White is waiting for a pass. White throws both arms up and falls back with a cry. Watch Blue's hands.",
        scene: "flop",
        at: [0, 4],
        right: "white",
        signals: ["turnover"],
        why:
          "Blue never touched them. Pretending to be fouled is an ordinary foul on White. A lovely performance, though.",
        change: "If a team keeps doing it, the referee can show a yellow card, and then it's misconduct.",
        rule: "WP 21.17",
      },
      {
        id: "bad-pass",
        title: "It was a terrible pass",
        what: "Blue holds White. The pass sails far over both of them. White was never going to reach it.",
        scene: "far",
        at: [0, 3],
        right: "out",
        signals: ["exclusion", "holding"],
        why:
          "The rule asks if White was holding the ball. They weren't, so Blue can't hold them. How good the pass was doesn't matter.",
        change: "It does matter for a penalty shot. If White couldn't reach the ball, a goal wasn't likely.",
        rule: "WP 22.9 and 23.2",
      },
      {
        id: "who-first",
        title: "They started it",
        what:
          "The ball is loose. White 4 and Blue 4 shove each other at the same moment. You can't tell who was first.",
        pool: [
          { at: { B1: GOALIE, W4: [2, 7], B4: [2.9, 7], W2: [-3, 4], B2: [-2.4, 3] }, ball: [2.5, 8.4] },
          {
            at: { B1: GOALIE, W4: [1.8, 7], B4: [3.1, 7], W2: [-3, 4], B2: [-2.4, 3] },
            ball: [2.5, 8.6],
            foul: [2.45, 7],
          },
        ],
        ask: "What do you do?",
        answers: ["Give it to White, who had it last", "Throw the ball in for both teams", "Kick them both out"],
        right: 1,
        signals: ["neutral"],
        why:
          "When both foul at once and you can't tell who was first, it's a neutral throw. Both thumbs up, call for the ball, and toss it where both can reach it.",
        change: "If they were holding or sinking each other, both are kicked out.",
        rule: "WP 19.1",
      },
      {
        id: "two-whistles",
        title: "Two referees, two whistles",
        what: "Two referees whistle at the same moment. One gives an ordinary foul. The other gives a kickout.",
        pool: [
          {
            at: { B1: GOALIE, W6: [0, 3], B6: [0.6, 2.4], W4: [4, 7.5], B4: [3.4, 6.6] },
            ball: [2.6, 5.6],
            foul: [0.3, 2.7],
          },
          {
            at: { B1: GOALIE, W6: [0, 3], B6: [0.6, 2.4], W4: [4, 7.5], B4: [3.4, 6.6] },
            ball: [2.6, 5.6],
            foul: [3.7, 7],
          },
        ],
        ask: "Which one counts?",
        answers: ["The one on the attacking side", "The kickout", "Neither. Do it over"],
        right: 1,
        signals: ["exclusion"],
        why: "The bigger call wins. A kickout or a penalty shot beats an ordinary foul.",
        change: "Two ordinary fouls for opposite teams make a neutral throw.",
        rule: "Appendix A, 10 and 11",
      },
      {
        id: "loose-ball",
        title: "Whose ball is it, really?",
        what:
          "Blue 3 waits in the corner after a kickout. Blue's goalie blocks a shot, and the ball floats free. Blue 3 swims in.",
        pool: [
          { at: { B1: GOALIE, B3: [9, 1], W3: [1, 6], W2: [-3, 3], B2: [-1.6, 3.4] }, ball: [1.6, 6] },
          { at: { B1: GOALIE, B3: [9, 1], W3: [1, 6], W2: [-3, 3], B2: [-1.6, 3.4] }, ball: [0.2, 1.2] },
          {
            at: { B1: GOALIE, B3: [6, 2.4], W3: [1, 5.4], W2: [-3, 2.8], B2: [-1.8, 3.2] },
            ball: [-2.3, 2.2],
            foul: [6, 2.4],
          },
        ],
        right: "pen",
        signals: ["penalty"],
        why:
          "Nobody had the ball yet. Blue 3 can come in when Blue has control of it and the referee waves, and a loose ball isn't control.",
        change: "If a Blue player picks it up first and the referee waves, Blue 3 can come in right away.",
        rule: "WP 22.3 and 22.17",
      },
      {
        id: "goalie-under",
        title: "The goalie drowns it",
        what:
          "The ball drops at Blue's goalie, right on the goal line. White 2 goes for it, and the goalie pulls the ball underwater.",
        pool: [
          { at: { B1: [-0.6, 0.6], W2: [-1, 2.6], B2: [0.4, 3], W3: [2, 6] }, ball: [2.6, 6] },
          {
            at: { B1: [-0.6, 0.5], W2: [-0.8, 1.6], B2: [0.4, 2.6], W3: [2, 6] },
            ball: [-0.6, 1.1],
            foul: [-0.6, 0.9],
          },
        ],
        right: "pen",
        signals: ["under", "penalty"],
        why:
          "Goalies can do many things that others can't, but not this. White 2 was about to score, so taking the ball under is a penalty shot.",
        change: "If nobody was tackling the goalie, there's no foul. If a goal wasn't likely, it's an ordinary foul.",
        abroad: "Any foul by the goalie in front of the goal is a penalty shot, even if a goal wasn't likely.",
        rule: "WP 21.6 and 23.2",
      },
      {
        id: "slow-clap",
        title: "The slow clap",
        what: "After a call, White 4 claps slowly at the referee. It's their first time today.",
        pool: [
          { at: { B1: GOALIE, W4: [3, 7], B4: [2.2, 6], W2: [-3, 4], B2: [-2.4, 3] }, ball: [-2.5, 4], foul: [3, 7] },
        ],
        ask: "What can the referee do from 2027?",
        answers: [
          "Nothing. Clapping isn't a foul",
          "Kick White 4 out for 20 seconds",
          "Only throw them out of the game",
        ],
        right: 1,
        signals: ["exclusion", "minor"],
        why: "It's called a minor act of misconduct, and it's new. The referee kicks them out, then rolls one hand.",
        change: "Do it twice and you're out for the game. Something serious puts you out the first time.",
        abroad:
          "There's no 20-second version. The referee can warn the whole team with a yellow card, or put White 4 out for the game.",
        isNew: true,
        rule: "WP 22.14 and 2027 change 7",
      },
      {
        id: "sprint-shot",
        title: "Straight from the sprint",
        what: "White 5 wins the sprint, looks up and sees Blue's goalie out of the goal. White 5 shoots. It goes in.",
        pool: [
          { at: { B1: [2.4, 2.6], W5: [0.4, 12], B5: [-0.6, 11.6], B2: [-4, 6] }, ball: [0, 12.2] },
          { at: { B1: [2, 2], W5: [0.6, 11.4], B5: [-0.8, 11.6], B2: [-4, 6] }, ball: [1.2, 11.2] },
          { at: { B1: [1.4, 1.2], W5: [0.6, 11.4], B5: [-0.8, 11.6], B2: [-4, 6] }, ball: [-0.6, -0.4] },
        ],
        ask: "Does it count?",
        answers: ["Yes", "No. Someone else had to touch it first", "No. Nobody shoots from there"],
        right: 0,
        signals: ["goal"],
        why: "From 2027, whoever wins the sprint or a neutral throw can shoot right away, from anywhere.",
        change: "After a goal or a timeout, you still have to put the ball in play first.",
        abroad: "It's the same there, since November 2026.",
        isNew: true,
        rule: "WP 15.3 and 2027 change 2",
      },
      {
        id: "violence",
        title: "The elbow",
        what: "Away from the ball, Blue 5 swings an elbow at White 5's head on purpose. It misses.",
        pool: [
          { at: { B1: GOALIE, W5: [-4, 5], B5: [-3.2, 4.6], W3: [2, 7], B3: [1.4, 6] }, ball: [2.6, 7] },
          {
            at: { B1: GOALIE, W5: [-4.2, 5.2], B5: [-3.4, 4.7], W3: [2, 7], B3: [1.4, 6] },
            ball: [2.6, 7],
            foul: [-3.8, 4.9],
          },
        ],
        right: "pen",
        signals: ["penalty", "striking"],
        why:
          "Trying to hit someone is the same as hitting them. Blue was defending inside 6 m, so it's a penalty shot.",
        change:
          "If it was meant to hurt, Blue 5 is out for the game, and Blue plays short for 4 minutes. Outside 6 m, a strike is a kickout.",
        abroad:
          "Inside 6 m it's a penalty shot only if a goal was likely. If it was meant to hurt, it's a penalty shot anywhere in the pool.",
        rule: "WP 22.12, 22.15 and 23.3",
      },
    ],
  },
];
/** @param {string} id */
export const playById = (id) => LEVELS.flatMap((l) => l.plays).find((p) => p.id === id);

/** The referee's signals, in the order people meet them. see is what the arms do.
 * @type {{ part: string, signals: { key: string, name: string, see: string, means: string, isNew?: boolean, rule: string }[] }[]} */
export const SIGNAL_PARTS = [
  {
    part: "The big ones",
    signals: [
      {
        key: "foul",
        name: "Ordinary foul",
        see: "One arm points the way the attack is going, and the other to where the ball is",
        means: "A free throw. Goal throws and corner throws look the same.",
        rule: "Fig. B",
      },
      {
        key: "turnover",
        name: "Turnover",
        see: "The same signal, pointing the other way",
        means: "The team that had the ball fouled, so the other team gets it.",
        rule: "Fig. B",
      },
      {
        key: "exclusion",
        name: "Kickout",
        see: "Points at a player, then sweeps an arm out to the side",
        means: "That player is out for up to 20 seconds. The cap number comes next, on the fingers.",
        rule: "Fig. D",
      },
      {
        key: "penalty",
        name: "Penalty shot",
        see: "One arm straight up, with the hand wide open",
        means: "A free shot from 5 m, with only the goalie in the way.",
        rule: "Fig. H",
      },
      {
        key: "goal",
        name: "Goal",
        see: "Points to the middle of the pool",
        means: "It counts. Everyone goes back to their own half.",
        rule: "Fig. I",
      },
      {
        key: "timeout",
        name: "Timeout",
        see: "Two hands make a T",
        means: "One minute. Teams swim back to their own half.",
        rule: "WP 13.1",
      },
    ],
  },
  {
    part: "What the foul was",
    signals: [
      {
        key: "holding",
        name: "Holding",
        see: "One hand grabs the other wrist",
        means: "You held someone who wasn't holding the ball.",
        rule: "Fig. J",
      },
      {
        key: "sinking",
        name: "Sinking",
        see: "Both hands push down from level",
        means: "You pushed someone under who wasn't holding the ball.",
        rule: "Fig. K",
      },
      {
        key: "pullback",
        name: "Pulling back",
        see: "Both hands reach out, then pull in to the chest",
        means: "You pulled someone back who wasn't holding the ball.",
        rule: "Fig. L",
      },
      {
        key: "impeding",
        name: "Impeding",
        see: "One flat hand crosses over the other",
        means: "You got in someone's way, such as swimming over their legs.",
        rule: "Fig. P",
      },
      { key: "kicking", name: "Kicking", see: "A kick", means: "You kicked someone, or tried to.", rule: "Fig. M" },
      {
        key: "striking",
        name: "Striking",
        see: "A closed fist punches forward",
        means: "You hit someone, or tried to.",
        rule: "Fig. N",
      },
      {
        key: "pushing",
        name: "Pushing",
        see: "One hand pushes away from the chest",
        means: "You pushed off someone who wasn't holding the ball. It's an ordinary foul.",
        rule: "Fig. O",
      },
      {
        key: "under",
        name: "Ball under",
        see: "One hand pushes down from level",
        means: "The whole ball went under while you were being tackled.",
        rule: "Fig. Q",
      },
      {
        key: "standing",
        name: "Standing on the bottom",
        see: "Lifts one foot and puts it down",
        means: "You played while touching the floor.",
        rule: "Fig. R",
      },
      {
        key: "delay",
        name: "Taking too long",
        see: "One hand lifts, palm up, once or twice",
        means: "Your free throw took too long. It's the same face your friends make when you're late to brunch.",
        rule: "Fig. S",
      },
      {
        key: "two",
        name: "Two meters",
        see: "One arm straight up, with two fingers",
        means: "You were in the box in front of the goal before the ball was.",
        rule: "Fig. T",
      },
      {
        key: "clock",
        name: "Shot clock",
        see: "One hand draws circles",
        means: "The shot clock ran out, or a team was wasting time.",
        rule: "Fig. U",
      },
    ],
  },
  {
    part: "Less often, we hope",
    signals: [
      {
        key: "start",
        name: "Go",
        see: "One arm drops from straight up to level",
        means: "The start of a quarter, the restart after a goal, or a penalty shot.",
        rule: "Fig. A",
      },
      {
        key: "neutral",
        name: "Neutral throw",
        see: "Both thumbs up",
        means: "The referee throws the ball in for both teams.",
        rule: "Fig. C",
      },
      {
        key: "both",
        name: "Both kicked out",
        see: "Points at two players at once, then out to both sides",
        means: "One player from each team is out for up to 20 seconds.",
        rule: "Fig. E",
      },
      {
        key: "minor",
        name: "Minor misconduct",
        see: "One hand rolls, after a kickout",
        means: "Something small, such as talking back. The second time, you're out for the game.",
        isNew: true,
        rule: "2027 change 7",
      },
      {
        key: "misconduct",
        name: "Misconduct",
        see: "Both hands roll around each other, after a kickout",
        means: "You're out for the game. Someone else can come in for you when a kickout would end.",
        rule: "Fig. F",
      },
      {
        key: "brutality",
        name: "Brutality",
        see: "Both arms cross, after a kickout",
        means:
          "Someone tried to hurt another person. They're out for the game, and their team plays short for 4 minutes.",
        rule: "Fig. G",
      },
    ],
  },
];

/** What changes on January 1, 2027. play is the one that shows it. */
export const CHANGES = [
  {
    title: "Swim off with it",
    text:
      "After a foul, you can start swimming with the ball, and that puts it in play. Before, you had to pick it up and drop it first. Passing it from hand to hand along the water still doesn't count.",
    play: "intermediate/swim-off",
    rule: "Change 5, WP 20.4",
  },
  {
    title: "Win the sprint, take the shot",
    text: "Whoever wins the sprint or a neutral throw can shoot right away. Nobody else has to touch the ball first.",
    play: "referee/sprint-shot",
    rule: "Change 2, WP 15.3",
  },
  {
    title: "The end line is live",
    text:
      "If the ball hits the lane line on the side of the goal and stays in, keep playing. It's out when it goes all the way over.",
    play: "competitive/end-line",
    rule: "Change 3, WP 17.1 and 18.1",
  },
  {
    title: "Off the wall and back in",
    text:
      "Sometimes a missed shot hits the wall and bounces back into the pool. If it lands inside 6 m, the goal throw is from where it lies. The nearest player takes it.",
    rule: "Change 4, WP 17.2",
  },
  {
    title: "20 more seconds",
    text:
      "Any event can now reset the shot clock to 20 after your own rebound, a corner throw or a kickout. They have to tell teams before it starts, so ask.",
    play: "first-season/shot-clock",
    rule: "Change 6, WP 21.14",
  },
  {
    title: "Small misconduct",
    text:
      "A little taunting, shoving or talking back is a 20-second kickout. The referee rolls one hand. The second one puts you out for the game.",
    play: "referee/slow-clap",
    rule: "Change 7, WP 22.14",
  },
  {
    title: "The eighth player",
    text:
      "One player too many is still a penalty shot. Now it's one personal foul, and that player isn't out for the game anymore.",
    play: "competitive/eighth-player",
    rule: "Change 8, WP 23.6",
  },
  {
    title: "Timeouts you don't have",
    text:
      "Say play is stopped, such as after a goal. If you ask for a timeout and have none left, you just don't get it. If the other team has the ball, you lose one of yours instead of giving up a penalty shot. While play is going, the old penalties still apply.",
    rule: "Change 1, WP 13.6 and 13.7",
  },
  {
    title: "After a red card",
    text: "A player can stay and sit in the stands, but can't talk to the team. A coach has to leave the building.",
    rule: "Change 9, WP 26",
  },
  {
    title: "Wait for the number",
    text:
      "Say your center is held away from the ball, and Blue's defender is kicked out. Nobody can pass in to center until the referee shows the cap number. Pass too soon and play stops, and your team starts again from where the ball is.",
    rule: "WP 22.9",
  },
  {
    title: "Shorter pools",
    text: "Every field is 20 to 25 m from goal line to goal line. Men's games could be 30 m before.",
    rule: "WP 1.4",
  },
];

/** Where World Aquatics rules differ from USA Water Polo's, for tournaments abroad. World Aquatics rewrote its rules in November
 * 2026, and these are from that version.
 * @type {{ part: string, rows: { what: string, rule: string, usa: string, abroad: string }[] }[]} */
export const DIFFERENCES = [
  {
    part: "The clock",
    rows: [
      {
        what: "A kickout",
        rule: "USA Water Polo WP 22.3. World Aquatics 10.5.",
        usa: "20 seconds",
        abroad: "18 seconds",
      },
      {
        what: "Shot clock",
        rule: "USA Water Polo WP 21.14. World Aquatics 9.1.",
        usa: "30 seconds",
        abroad: "28 seconds",
      },
      {
        what: "Shot clock after a rebound, a corner or a kickout",
        rule: "USA Water Polo WP 21.14. World Aquatics 9.8 to 9.10.",
        usa: "20 seconds",
        abroad: "18 seconds",
      },
      {
        what: "A defender plays the ball and it goes out the side",
        rule: "USA Water Polo WP 21.14. World Aquatics 9.10.3.",
        usa: "The clock keeps going",
        abroad: "18 seconds, whatever was left",
      },
      { what: "Halftime", rule: "USA Water Polo WP 12.2. World Aquatics 4.3.", usa: "3 minutes", abroad: "5 minutes" },
      {
        what: "A tie",
        rule: "USA Water Polo WP 12.3. World Aquatics 4.4.",
        usa: "Can stand, unless the event needs a winner",
        abroad: "Always a shootout",
      },
    ],
  },
  {
    part: "Fouls near the goal",
    rows: [
      {
        what: "Where a foul can be a penalty shot",
        rule: "USA Water Polo WP 23.2. World Aquatics 11.1.1, and Appendix 10, 2.42.",
        usa: "Anywhere inside 6 m",
        abroad: "Only in front of the goal: 6 m deep, and 2 m past each post",
      },
      {
        what: "Fouled from behind",
        rule: "USA Water Polo WP 23.9. World Aquatics 11.1.1.4.",
        usa: "A penalty shot if you're facing or swimming at the goal and would probably score",
        abroad: "A penalty shot only if you're facing the goal and shooting",
      },
      {
        what: "What a defender may touch from behind",
        rule: "USA Water Polo WP 23.9. World Aquatics 11.1.1.4.",
        usa: "The ball, or the hand on it",
        abroad: "Only the ball",
      },
      {
        what: "A defender blocks with two hands",
        rule: "USA Water Polo WP 23.2. World Aquatics 11.1.2.",
        usa: "A penalty shot if it was probably going in",
        abroad: "Always a penalty shot in front of the goal",
      },
      {
        what: "Any other foul by the goalie",
        rule: "USA Water Polo WP 23.2. World Aquatics 11.1.2.",
        usa: "A penalty shot if a goal was likely",
        abroad: "Always a penalty shot in front of the goal",
      },
      {
        what: "A kick or a hit by a defender inside 6 m",
        rule: "USA Water Polo WP 23.3. World Aquatics 10.1.6 and 11.1.1.",
        usa: "Always a penalty shot",
        abroad: "A kickout, or a penalty shot if a goal was likely",
      },
      {
        what: "Meant to hurt someone, during play",
        rule: "USA Water Polo WP 22.15 and 23.3. World Aquatics 10.8.",
        usa: "Out for the game, and a penalty shot if a defender did it inside 6 m",
        abroad: "Out for the game, and a penalty shot anywhere in the pool",
      },
    ],
  },
  {
    part: "Free throws and shots",
    rows: [
      {
        what: "Passing the ball from hand to hand to put it in play",
        rule: "USA Water Polo 2027 change 5. World Aquatics Appendix 10, 2.70.",
        usa: "Doesn't count",
        abroad: "Counts",
      },
      {
        what: "How far to back off after you foul",
        rule: "USA Water Polo WP 20.2. World Aquatics 12.7.",
        usa: "Move away. There's no number",
        abroad: "At least 1 meter",
      },
      {
        what: "A goal throw when the ball is between 2 m and 6 m",
        rule: "USA Water Polo WP 17.2. World Aquatics 13.4.",
        usa: "From within 2 m, unless it bounced back in off the wall",
        abroad: "From where the ball is",
      },
      {
        what: "A defender sends the ball over the end line",
        rule: "USA Water Polo WP 17.1 and 18.1. World Aquatics 14.1.",
        usa: "A corner throw, unless it came off a field player's block of a shot",
        abroad: "A corner throw only if it was on purpose",
      },
      {
        what: "White's players on a corner throw",
        rule: "USA Water Polo WP 18.3. World Aquatics 14.4.",
        usa: "All of them stay outside 2 m",
        abroad: "They stay out of the box in front of the goal",
      },
    ],
  },
  {
    part: "Kickouts and behavior",
    rows: [
      {
        what: "An attacker holds a defender or swims over them",
        rule: "USA Water Polo WP 22.8 and 22.9. World Aquatics 8.2.15.",
        usa: "A kickout",
        abroad: "An ordinary foul, so the defense gets the ball",
      },
      {
        what: "You swim out of the field of play by yourself",
        rule: "USA Water Polo WP 5.11. World Aquatics 2.5.9.",
        usa: "Come back in from your corner once you've reached it",
        abroad: "You need the referee's wave first",
      },
      {
        what: "Coming back in the wrong way while your team has the ball",
        rule: "USA Water Polo WP 22.17. World Aquatics 11.1.6.",
        usa: "Kicked out again, and the other team gets the ball",
        abroad: "A penalty shot",
      },
      {
        what: "Coming back when your team gets a penalty shot",
        rule: "USA Water Polo WP 22.3. World Aquatics 10.5.",
        usa: "Not on the list",
        abroad: "Yes, right away",
      },
      {
        what: "Talking back, a little shove, taunting",
        rule: "USA Water Polo WP 22.14. World Aquatics 10.2.2 and 18.2.4.",
        usa: "Out for 20 seconds the first time, from 2027",
        abroad: "A yellow card for the team, or out for the game",
      },
      {
        what: "Hiding the ball underwater when nobody is tackling you",
        rule: "USA Water Polo WP 21.6. World Aquatics 8.2.10.",
        usa: "Allowed",
        abroad: "An ordinary foul",
      },
      {
        what: "Climbing out of the pool after a kickout",
        rule: "USA Water Polo WP 22.2. World Aquatics 10.2.2.5.",
        usa: "Out for the game",
        abroad: "Out for the game, for misconduct",
      },
      {
        what: "After a red card",
        rule: "USA Water Polo WP 26. World Aquatics 10.4.6.",
        usa: "A player may sit in the stands",
        abroad: "You have to leave the pool area",
      },
    ],
  },
  {
    part: "Timeouts and the team",
    rows: [
      {
        what: "A penalty shot as the quarter ends",
        rule: "USA Water Polo WP 24.6. World Aquatics 16.8.",
        usa: "Everyone but the shooter and goalie gets out of the water",
        abroad: "They wait in the lane at the side",
      },
      {
        what: "Video review",
        rule: "USA Water Polo WP 11.1. World Aquatics Appendix 5.",
        usa: "Only for whether a ball went in, where there's a camera",
        abroad: "More kinds of calls, and each team can challenge one, where there's video",
      },
      {
        what: "A third timeout",
        rule: "USA Water Polo WP 13.1. World Aquatics 5.1.",
        usa: "No",
        abroad: "In the last quarter, if you still have your challenge",
      },
      {
        what: "Between the goal posts at the start of a quarter",
        rule: "USA Water Polo WP 14.2. World Aquatics 6.1.",
        usa: "Up to two players",
        abroad: "One player",
      },
      {
        what: "The pool",
        rule: "USA Water Polo WP 1.4. World Aquatics 20.2.2.",
        usa: "20 to 25 meters long",
        abroad: "25 meters long",
      },
    ],
  },
  {
    part: "Masters tournaments",
    rows: [
      {
        what: "Players on the list",
        rule: "World Aquatics Part Eight, 5.3.1 and 5.3.4.",
        usa: "The event decides",
        abroad: "Up to 15, with caps 1 to 15. The second goalie wears 13",
      },
      {
        what: "Shot clock",
        rule: "USA Water Polo WP 21.14. World Aquatics Part Eight, 5.3.7.",
        usa: "30 seconds, then 20",
        abroad: "35 seconds, then 20",
      },
      {
        what: "Quarters",
        rule: "USA Water Polo WP 12.1. World Aquatics Part Eight, 5.3.6.",
        usa: "8 minutes",
        abroad: "7 minutes, or 6 when everyone is 50 or older",
      },
      {
        what: "Halftime",
        rule: "USA Water Polo WP 12.2. World Aquatics Part Eight, 5.3.8.",
        usa: "3 minutes",
        abroad: "2 minutes, the same as the other breaks",
      },
      {
        what: "Age group",
        rule: "World Aquatics Part Eight, 5.2.",
        usa: "The event decides",
        abroad: "Set by the youngest player on the team, in steps of five years from 30",
      },
      {
        what: "A goalie who has been replaced",
        rule: "USA Water Polo WP 5.9. World Aquatics Part Eight, 5.3.3.",
        usa: "Can only come back as a goalie",
        abroad: "Can come back anywhere",
      },
      {
        what: "Who can play on which team",
        rule: "World Aquatics Part Eight, 5.3.9, and Part One, 4.3 to 4.6.",
        usa: "The event decides",
        abroad:
          "Women can play on men's teams. At its own events, World Aquatics keeps most trans women out of women's teams and has conditions for trans men. Other tournaments set their own rules, so ask early",
      },
    ],
  },
];

/** What people ask, from the first night to the call they're still mad about. level is one of LEVELS. */
export const ASKED = [
  {
    level: "brand-new",
    q: "What is a foul?",
    a: "Something you aren't allowed to do to another player or with the ball. Most are small. The whistle goes, the other team gets a free throw, and the game keeps moving.",
    rule: "WP 21.1",
  },
  {
    level: "brand-new",
    q: "Why does the whistle keep blowing if nobody stops?",
    a: "Because nobody has to. A free throw takes a second or two, and everyone else is already swimming.",
    rule: "WP 20.2",
  },
  {
    level: "brand-new",
    q: "Am I in trouble if they call a foul on me?",
    a: "No. Ordinary foul after ordinary foul, nobody keeps count. Only kickouts and penalty shots count as personal fouls, and the third one puts you out for the game.",
    rule: "WP 25",
  },
  {
    level: "brand-new",
    q: "Can I touch the bottom?",
    a: "Only when you aren't in the play. You can't catch, pass, defend or walk while you're standing. In a deep pool, the question answers itself.",
    rule: "WP 21.5",
  },
  {
    level: "brand-new",
    q: "What do I do if I don't know what was called?",
    a: "Look at the referee's arm. It points the way the attack is going. Then swim that way.",
    rule: "Appendix B",
  },
  {
    level: "first-season",
    q: "Why can they grab me sometimes and not other times?",
    a: "It depends on whether you're holding the ball. If you're touching it, they can hold you, pull you and sink you. If you aren't, that's a kickout. So when someone is on you, let go of the ball.",
    rule: "WP 22.9",
  },
  {
    level: "first-season",
    q: "Does swimming with the ball count as holding it?",
    a: "No. Dribbling isn't holding. The moment you put a hand on the ball, it is.",
    rule: "WP 22.8",
  },
  {
    level: "first-season",
    q: "They pushed the ball under. Why did I lose it?",
    a: "The foul goes to whoever is holding the ball when it goes under, even if someone else pushed it there. Let go before it's all the way down.",
    rule: "WP 21.6",
  },
  {
    level: "first-season",
    q: "When can I come back from a kickout?",
    a: "After 20 seconds, after a goal, or when your team gets the ball. Whichever comes first. You have to be in the corner, and you need the wave or the flag.",
    rule: "WP 22.3",
  },
  {
    level: "first-season",
    q: "Can a goalie do anything they want?",
    a: "Within 6 m of their goal, they can use two hands, punch the ball and stand on the bottom. They can't take the ball under when they're tackled.",
    rule: "WP 21.5 to 21.8",
  },
  {
    level: "intermediate",
    q: "I was fouled. Can I just shoot?",
    a: "If you and the ball are outside 6 m, yes, right away. Inside 6 m, pass it, or put it in play and swim out past 6 m first.",
    rule: "WP 15.3",
  },
  {
    level: "intermediate",
    q: "Can I fake before I shoot a free throw?",
    a: "Not on the direct shot, which has to be immediate. Put the ball in play first, by dropping it or popping it up, and then you can fake all you like.",
    rule: "WP 15.3",
  },
  {
    level: "intermediate",
    q: "Does it matter how close to the goal I am?",
    a: "Yes, a lot. The same foul is a kickout outside 6 m and can be a penalty shot inside it. It depends on whether you were facing the goal, had a clear path and could reach the ball.",
    rule: "WP 23.2",
  },
  {
    level: "intermediate",
    q: "Does the ball have to be in reach for a penalty shot?",
    a: "College rules say so. USA Water Polo's rulebook only says a goal had to be likely, so the referee decides.",
    rule: "WP 23.2, and the NCAA's notes from 2023",
  },
  {
    level: "intermediate",
    q: "What makes a pick fair?",
    a: "Stop before they reach you, keep your arms in, and don't hold. If you're both swimming, keep swimming. Hands up is a good way to show you aren't grabbing.",
    rule: "The NCAA's 2026 notes on picks",
  },
  {
    level: "competitive",
    q: "The referee saw the foul and didn't call it. Is that allowed?",
    a: "Yes, and it's a rule. If the whistle would help the team that fouled, the referee lets play go on.",
    rule: "WP 7.3",
  },
  {
    level: "competitive",
    q: "We're ahead in the last minute and get a penalty shot. Do we have to take it?",
    a: "No. Your coach can keep the ball instead, with a new 30 seconds. Say so right away.",
    rule: "WP 23.10",
  },
  {
    level: "competitive",
    q: "My third personal foul was a penalty. Do we play short?",
    a: "No. You're out for the game, but someone comes in for you right away. After a third kickout, they wait like any other kickout.",
    rule: "WP 25.2",
  },
  {
    level: "competitive",
    q: "The goalie moved early and saved the penalty shot. Now what?",
    a: "The goalie is kicked out for 20 seconds and the shot is taken again. If it went in anyway, it counts.",
    rule: "WP 22.22",
  },
  {
    level: "competitive",
    q: "Can we play without a goalie?",
    a: "Yes, once the game has started. You can put in seven field players. None of them can use two hands.",
    rule: "WP 5.1",
  },
  {
    level: "competitive",
    q: "Their center defender got kicked out. Can we pass in right away?",
    a: "Not if the foul was away from the ball. From 2027, wait until the referee has shown the cap number. If you pass sooner, play stops and you start again from where the ball is.",
    rule: "WP 22.9",
  },
  {
    level: "referee",
    q: "One referee calls an ordinary foul and the other a kickout, at the same time. Which one counts?",
    a: "The kickout. The bigger call wins.",
    rule: "Appendix A, 11",
  },
  {
    level: "referee",
    q: "Can a referee change their mind?",
    a: "Yes, until the ball is back in play. After that, the call stands.",
    rule: "WP 7.2",
  },
  {
    level: "referee",
    q: "What counts as having the ball?",
    a: "USA Water Polo says control of the ball and doesn't define it. College rules do: you're holding it, or it's in reach and you're clearly the one who decides where it goes next. Being the closest isn't enough.",
    rule: "WP 22.3, and the NCAA's notes from 2023",
  },
  {
    level: "referee",
    q: "A player keeps doing the same small foul. What can I do?",
    a: "Show their team a yellow card first. If it goes on, it's misconduct.",
    rule: "WP 22.13 and 26",
  },
  {
    level: "referee",
    q: "I missed it. What do I do?",
    a: "Let it go. You call what you saw, not what you think happened. It's in the rulebook, and it's good advice in general.",
    rule: "WP 7.1",
  },
];

const USAWP = "USA Water Polo", READ = "2026-12-31";
/** Where the rules come from. */
export const RULEBOOK = {
  name: "USA Water Polo Rules 2027-2028",
  by: USAWP,
  date: "posted December 21, 2026",
  link: "https://usawaterpolo.org/documents/2026/12/21/LevonUSAWPRulesEdit2027.pdf",
  backs: "Every call, signal and number marked WP.",
  read: READ,
};
export const CHANGES_LIST = {
  name: "New USA Water Polo Rules & Interpretations",
  by: USAWP,
  date: "from January 1, 2027",
  link: "https://docs.google.com/document/d/1pfug3GizogfFGPbVllXqmtjW5nsH2FGsRfGk0pGuYyQ/edit",
  backs: "The numbered changes for 2027.",
  read: READ,
};
export const ABROAD_BOOK = {
  name: "Competition Regulations, Part Six: Water Polo Rules",
  by: "World Aquatics",
  date: "November 2026",
  link:
    "https://resources.fina.org/fina/document/2026/11/26/a63658dd-6078-4ef8-ab2a-2da081347f6b/_2026-11-26_World-Aquatics_CR.pdf",
  backs: "Everything marked Abroad. The masters rules are in Part Eight.",
  read: READ,
};
export const WHO_PLAYS = {
  name: "Policy on Eligibility for the Men's and Women's Competition Categories",
  by: "World Aquatics",
  date: "March 24, 2023",
  link:
    "https://resources.fina.org/fina/document/2023/03/27/dbc3381c-91e9-4ea4-a743-84c8b06debef/Policy-on-Eligibility-for-the-Men-s-and-Women-s-Competiition-Categrories-Version-on-2023.03.24.pdf",
  backs: "Who can play in men's and women's events that World Aquatics runs.",
  read: READ,
};
const NCAA = "NCAA", NOTES = "https://collegiatewaterpolo.org/wp-content/uploads/";
export const COLLEGE = [
  {
    name: "Clarifications Regarding Picks",
    by: NCAA,
    date: "February 18, 2026",
    link: NOTES + "2026/04/2025-26PRXWP_RulesInterpretationsPicksBallOverSideline.pdf",
    backs: "What makes a pick fair. It's a college rule, and USA Water Polo's rulebook has no page on picks.",
    read: READ,
  },
  {
    name: "Probable Goal Clarification",
    by: NCAA,
    date: "August 2, 2023",
    link: NOTES + "2023/08/2023-24PRXWP_ProbableGoalClarification.pdf",
    backs: "What a likely goal looks like. It's a college rule too.",
    read: READ,
  },
  {
    name: "Definitions of Possession and Control of the Ball",
    by: NCAA,
    date: "August 2, 2023",
    link: NOTES + "2023/08/2023-24PRXWP_PossessionandControl.pdf",
    backs: "Who has the ball when it's loose. It's a college rule too.",
    read: READ,
  },
];
