// @ts-check
// Where the training guides' advice comes from: the rulebook, two coaching manuals, and Craig Wilson's guide for goalies.
// Each lesson, skill and page lists what it took from which one. The words themselves are in lessons.js, skill-guide.js and
// the guides. sources.js shows them. A page number is the one a reader types to get there.
import { cite, whereFrom } from "./sources.js?v=__BUILD__";

/** @typedef {import("./sources.js").Source} Source
 * @typedef {[book: string, where: string, backs: string][]} From */

const USAWP = "USA Water Polo", READ = "2026-12-31";
/** The rules guide marks every rule with its number in this one. */
export const RULEBOOK = {
  name: "USA Water Polo Rules 2027-2028",
  by: USAWP,
  date: "posted December 21, 2026",
  link: "https://usawaterpolo.org/documents/2026/12/21/LevonUSAWPRulesEdit2027.pdf",
  backs: "Every call, signal and number marked WP.",
  read: READ,
};
/** short is what the small line under a skill calls it.
 * @type {Record<string, Omit<Source, "backs"> & { short: string }>} */
const BOOKS = {
  rules: { ...RULEBOOK, short: "USA Water Polo's rules" },
  manual: {
    name: "USA Water Polo Coaching Manual",
    short: "USA Water Polo's coaching manual",
    by: USAWP,
    date: "2021",
    link: "https://usawaterpolo.org/documents/2021/1/13/USAWP_Coaching_Manual_2021_Update.pdf",
    read: READ,
  },
  snyder: {
    name: "Water Polo for Players and Teachers of Aquatics",
    short: "Pete Snyder's water polo manual",
    by: "Pete Snyder, Fullerton College",
    date: "updated 2021",
    link: "https://collegiatewaterpolo.org/wp-content/uploads/2023/05/Snyder-water-polo-book.pdf",
    read: READ,
  },
  nitzkowski: {
    name: "Water Polo: Learning and Teaching the Basics",
    short: "Monte Nitzkowski's coaching book",
    by: "Monte Nitzkowski, U.S. Olympic coach",
    link: "https://www.waterpoloplanet.com/HTML_Monte_pages2/mn10_Learning_the_Basics2.html",
    read: "2027-01-01",
  },
  cutino: {
    name: "Polo: The Manual for Coach and Player",
    short: "Pete Cutino's coaching book",
    by: "Pete Cutino and Dennis Bledsoe",
    link: "https://www.waterpoloplanet.com/HTML_Dennis_pages/bc01_POLO_the_Manual.html",
    read: "2027-01-01",
  },
  tisca: {
    name: "Water Polo: High School Coaching Manual",
    short: "the Texas high school coaching manual",
    by: "Texas Interscholastic Swimming Coaches Association",
    link: "https://www.txwaterpolo.com/wp-content/uploads/2019/09/TISCA-Water-Polo-High-School-Coaching-Manual.pdf",
    read: "2027-01-01",
  },
  relays: {
    name: "Quick Start and Return, and Water Polo Relays",
    short: "Bill Anttila's relays",
    by: "Bill Anttila, Water Polo Planet",
    date: "2006",
    link: "https://www.waterpoloplanet.com/drill-1-17-quick-start-and-retun-and-drill-1-18-water-polo-relays/",
    read: "2027-01-01",
  },
  anttila: {
    name: "Bill Anttila's Favorite Water Polo Drills",
    short: "Bill Anttila's drills",
    by: "Bill Anttila, Water Polo Planet",
    link: "https://www.waterpoloplanet.com/HTML_Bill_Pages/16_drill_for_gold_bill.html",
    read: "2027-01-01",
  },
  bowen: {
    name: "Goalkeeper Handbook",
    short: "Jack Bowen's goalkeeper handbook",
    by: "Jack Bowen",
    date: "2013",
    read: "2027-01-01",
  },
  wilson: {
    name: "Craig Wilson's Guide to Goalkeeping",
    short: "Craig Wilson's Guide to Goalkeeping",
    by: "Craig Wilson, U.S. Olympic goalie",
    link: "https://www.waterpoloplanet.com/HTML_Mike_pages/pdf/Craig_Wilsons_Goalkeeping_Guide.pdf",
    read: READ,
  },
  elite: {
    name: "Strength, Endurance, Throwing Velocity and in-Water Jump Performance of Elite German Water Polo Players",
    short: "a study of Germany's national teams",
    by: "Journal of Human Kinetics",
    date: "2015",
    link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4415827/",
    read: READ,
  },
  picks: {
    name: "Clarifications Regarding Picks",
    short: "College water polo's notes on picks",
    by: "NCAA",
    date: "February 18, 2026",
    link: "https://collegiatewaterpolo.org/wp-content/uploads/2026/04/" +
      "2025-26PRXWP_RulesInterpretationsPicksBallOverSideline.pdf",
    read: READ,
  },
  desk: {
    name: "Instructions for the Scorekeeper",
    short: "College water polo's scorekeeper instructions",
    by: "Collegiate Water Polo Association",
    date: "May 2023",
    link: "https://collegiatewaterpolo.org/wp-content/uploads/2024/12/Scoresheet-Explanation_5_25_23.pdf",
    read: READ,
  },
};
/** Snyder's manual opens in the browser, so the link goes straight to the page. @param {string} book @param {string} where */
const at = (book, where) => {
  const page = book === "snyder" && where.match(/\d+/);
  return (BOOKS[book].link || "") + (page ? "#page=" + page[0] : "");
};
/** The books as a list, for a page that has other sources too. @param {From} from @returns {Source[]} */
export const books = (from) =>
  from.map(([book, where, backs]) => {
    const { short: _, ...source } = BOOKS[book];
    return { ...source, name: source.name + (where && ", " + where), link: at(book, where), backs };
  });
/** @param {From} from @param {string} [note] what didn't come from any of them */
export const fromBooks = (from, note) => whereFrom(books(from), note);
/** One small line for each, for a place with no room for the list. @param {From} from */
export const fromLines = (from) =>
  from.map(([book, where]) => cite("From " + BOOKS[book].short + (where && ", " + where), at(book, where)));

/** Each game lesson: what it took, then what is Tsunami's own.
 * @type {Record<string, { from: From, note?: string }>} */
export const LESSON_FROM = {
  drive: {
    from: [
      ["manual", "page 49", "1 slides up when 2 drives, and the pass goes to whoever the defenders leave."],
      ["snyder", "page 65", "The drive, swimming out when the pass doesn't come, and filling the empty spot."],
    ],
    note: "Four hard strokes is our own number.",
  },
  drop: {
    from: [
      ["manual", "pages 44 and 50", "Why a defender drops, and how to make one of them come out."],
      ["snyder", "page 77", "What a drop looks like from above."],
    ],
  },
  pressure: {
    from: [
      [
        "snyder",
        "pages 49 to 51",
        "Keeping your body between the defender and the ball, making room, and when to pass wet.",
      ],
    ],
  },
  clock: {
    from: [
      ["rules", "WP 21.14", "The 30 seconds, and what resets the clock to 20."],
      ["rules", "WP 21.16", "Giving the ball away on purpose is a foul."],
    ],
    note: "How to spend the seconds is our own advice.",
  },
  pick: {
    from: [
      ["manual", "page 48", "The pick that 1 sets for 2, and what opens up when the defenders switch."],
      ["snyder", "page 66", "Picks between other pairs."],
      ["rules", "WP 22.9", "Holding someone who doesn't have the ball is an exclusion."],
      [
        "picks",
        "",
        "Standing still before they reach you. It's a college rule, and USA Water Polo's rules don't describe picks.",
      ],
    ],
  },
  center: {
    from: [
      ["manual", "page 50", "Moving the ball to the center's side before you pass it in."],
      ["snyder", "pages 59 to 63", "Where the center sets up, and passing back out when the ball lands in a bad spot."],
    ],
  },
  help: {
    from: [
      [
        "snyder",
        "pages 75 to 77",
        "Dropping when the ball is on the other side, going out when it comes, and where the arm goes.",
      ],
      ["manual", "pages 44 and 45", "When to help and when to press."],
    ],
    note: "The shouting is all ours.",
  },
  press: {
    from: [
      ["manual", "pages 43 and 44", "Ball side, and taking away the pass."],
      ["snyder", "pages 69 to 72", "Goal side, ball side, and how to put pressure on the ball without fouling."],
      ["rules", "WP 22.9", "Holding someone who doesn't have the ball is an exclusion."],
    ],
  },
  go: {
    from: [
      [
        "snyder",
        "pages 127, 128 and 136",
        "Not watching the shot, passing ahead of the swimmer, and defending from the middle.",
      ],
      ["manual", "pages 58 and 59", "The three lanes, with someone wide on each side."],
    ],
    note: "The three strokes are our own way to put it.",
  },
  "two-one": {
    from: [
      ["manual", "pages 59 and 60", "Staying wide, and swimming at the defender until they choose."],
      ["snyder", "page 131", "One player at each post, then the pass or the shot."],
    ],
  },
  "six-five": {
    from: [
      [
        "manual",
        "pages 54 and 55",
        "Being ready to shoot before the ball gets to you, and quick passes that make someone late.",
      ],
      ["snyder", "pages 95 to 98", "Where the best shots come from, and why the goalie loses to a pass across."],
      ["rules", "WP 22.3", "The 20 seconds, and what ends them early."],
    ],
    note: "One second for each pass is our own number.",
  },
  "five-six": {
    from: [
      ["manual", "page 53", "Guarding the posts, going out to block, and coming straight back."],
      ["snyder", "pages 100 to 105", "Arms up, no rebounds, and waiting for the sixth player to get there."],
      ["rules", "WP 22.3", "When the excluded player can come back in."],
    ],
    note:
      "Those two have three defenders in front of the goal and two outside. Ours has four and one, the way our plays do.",
  },
  "score-desk": {
    from: [
      ["desk", "", "Writing the list first, the codes, and one line for each thing that happens."],
      [
        "rules",
        "WP 4, 10, 12 and 25",
        "Cap numbers, what the desk writes down, the four quarters, and the third personal foul.",
      ],
    ],
    note:
      "College sheets look a little different. They write D for dark, put dark's score first, and write E/1 where we write E1. " +
      "Follow the sheet in front of you.",
  },
};

/** Each skill in the checklist. The ones that aren't here are how Tsunami teaches them.
 * @type {Record<string, From>} */
export const SKILL_FROM = {
  "rec-eggbeater": [["snyder", "pages 24, 113 and 114", ""]],
  "rec-ball-handling": [["snyder", "pages 43 to 47", ""]],
  "rec-free-throw": [["rules", "WP 20", ""]],
  "rec-passing": [["snyder", "pages 47 to 51", ""]],
  "rec-treading-pass": [["snyder", "page 51", ""]],
  "rec-shooting": [["snyder", "pages 20 to 24, and 55", ""]],
  "rec-defense": [["snyder", "pages 69 to 72", ""], ["manual", "page 43", ""]],
  "rec-rules": [["rules", "WP 15.3, 21.8, 21.10 and 24.1", ""]],
  "rec-desk": [["desk", "", ""]],
  "int-dribbling": [["snyder", "pages 34 and 42", ""]],
  "int-contact-legs": [["snyder", "pages 59 to 61", ""], ["rules", "WP 21.9", ""]],
  "int-sprint": [["snyder", "pages 34 and 35", ""]],
  "int-pressure-pass": [["snyder", "pages 49 to 51", ""]],
  "int-off-hand": [["snyder", "pages 51 and 60", ""]],
  "int-drives": [["snyder", "page 65", ""], ["manual", "page 49", ""]],
  "int-fakes": [["snyder", "pages 58 and 122", ""]],
  "int-man-down": [["manual", "page 53", ""], ["snyder", "pages 100 to 105", ""]],
  "int-drop-manup": [["snyder", "pages 77 and 95", ""], ["manual", "page 54", ""]],
  "int-field-block": [["snyder", "pages 75 and 76", ""], ["rules", "WP 22.6 and 23.2", ""]],
  "int-counter-d": [["snyder", "pages 136 and 137", ""]],
  "comp-draw-exclusions": [["snyder", "pages 59 to 61", ""], ["rules", "WP 21.17 and 22.9", ""]],
  "comp-release": [["snyder", "pages 49, 127 and 128", ""]],
  "comp-man-up-clock": [["snyder", "page 64", ""], ["rules", "WP 21.14 and 22.3", ""]],
  "comp-off-hand-shot": [["snyder", "pages 55 to 58, and 98", ""]],
  "comp-set-od": [["snyder", "pages 59 to 63, 73 and 74", ""]],
  "comp-6on5": [["snyder", "pages 95 to 98", ""], ["manual", "pages 54 and 55", ""]],
  "comp-6on6": [["manual", "pages 44, 45 and 50", ""]],
  "comp-counter-iq": [["manual", "pages 58 to 61", ""], ["snyder", "page 131", ""]],
  "comp-field-block": [["snyder", "pages 75, 101 and 104", ""]],
  "goalie-base": [["wilson", "", ""]],
  "goalie-angles": [["wilson", "", ""]],
  "goalie-lunges": [["wilson", "", ""], ["manual", "page 67", ""]],
  "goalie-outlets": [["wilson", "", ""]],
};

/** What USA Water Polo says about swim training. @type {From[number]} */
const SPRINTS = [
  "manual",
  "page 37",
  "Short sprints with your head up. It asks for 5 to 15 seconds at a time, no push off the wall, and as much rest as " +
  "swimming.",
];
/** Each page of swim sets, drills and scrimmages.
 * @type {Record<string, { from: From, note: string }>} */
export const SET_FROM = {
  team: {
    from: [
      SPRINTS,
      ["manual", "page 85", "Long Program: 5 to 10 swims of 100, with 30 seconds of rest."],
      [
        "snyder",
        "pages 34 to 41",
        "Turning around on a whistle, 3 strokes on your front and 3 on your back, and swimming with a ball, then stopping " +
        "to fake 3 times or spin.",
      ],
      [
        "nitzkowski",
        "chapter 10",
        "Bursts of 4 strokes, sprinting out and back while the next group waits, and relays with a ball and without.",
      ],
      [
        "cutino",
        "chapter 1",
        "Getting up high and then sprinting, zigzags, and the race where you tow your partner.",
      ],
      ["tisca", "pages 11 and 12", "Heading the ball and sprinting to it, and turning around in open water."],
      ["relays", "", "Meeting a teammate in the middle, and relays with the ball between your knees or feet."],
    ],
    note:
      "The manual asks for 10 to 40 sprints of 10 to 30 yards, all out, and for people to race each other. The names, " +
      "the times and the number of rounds are Tsunami's own. The ideas under Tsunami's own come from our practice plans.",
  },
  goalie: {
    from: [
      [
        "manual",
        "pages 65 to 67",
        "Goalies swim 25 to 30 percent of what field players do, mostly breaststroke and kicking. It also has the lunges.",
      ],
      ["snyder", "page 41", "Eggbeater in four directions, and sideways lunges."],
      ["wilson", "", "The ready position, lunges and outlet passes."],
      ["bowen", "", "Lobs, in the order you learn them, and coming out for the ball."],
    ],
    note: "The times and the number of rounds are Tsunami's own.",
  },
  solo: {
    from: [
      [
        "manual",
        "page 37",
        "Training like a sprinter, not a distance swimmer: 5 to 15 seconds at a time, head up, with as much rest as swimming.",
      ],
    ],
    note:
      "The first one backs the harder sets, one for each position. The distances, the rests and the other sets are " +
      "Tsunami's own. Steady 100s is the one distance swim here, so do the sprint sets more often.",
  },
  drills: {
    from: [
      ["snyder", "pages 51 and 52", "Passing in a line of three and in a triangle, both ways around."],
      ["snyder", "pages 55 to 57", "Shooting right off a pass across the goal, and shooting past a defender."],
      ["snyder", "page 135", "Chasers who start after everyone else."],
      ["snyder", "page 38", "Turning and sprinting on the whistle."],
      ["manual", "pages 59 and 60", "How to play a 2-on-1 and a 3-on-2."],
      [
        "anttila",
        "drills 3.4, 3.15 and 9.10",
        "Passing over a defender, passing with a chaser, and a 3-on-2 with a chaser.",
      ],
      ["bowen", "", "Moving along the goal line, lunges, and outlet passes for goalies."],
    ],
    note:
      "The Player Development Committee (PDC) made the three-team 6-on-5, wing out, 2-on-1 to 4-on-3, blocking, wet shot " +
      "and press drills. Monkey in the middle, the distances, and the easier and harder versions are Tsunami's own.",
  },
  talk: {
    from: [
      ["snyder", "pages 69 to 77", "Pressing on the ball side, and dropping to help on set."],
      ["manual", "pages 43 to 50", "When to press and when to help, and sliding up when someone drives."],
      ["rules", "WP 24.2 and 24.4", "Where everyone waits for a penalty shot, and shooting in one movement."],
      ["rules", "WP 22.9", "Holding someone who doesn't have the ball is an exclusion."],
      ["bowen", "", "Matching hands on a block, and covering about a foot on each side for the goalie."],
    ],
    note:
      "The topics, and the points on counterattacks, blocking, wet shots and beating a press, are from the Player " +
      "Development Committee (PDC). The PDC hasn't checked the other points yet.",
  },
  scrimmage: {
    from: [
      [
        "manual",
        "pages 21 and 69 to 71",
        "Building a practice around one thing, then playing a scrimmage that works on it.",
      ],
      ["snyder", "page 64", "Talking, moving the ball, and knowing the time left."],
      ["rules", "WP 22.3", "The 20 seconds a player waits after a kickout."],
    ],
    note: "The scrimmage rules are Tsunami's own, some of them from the Player Development Committee (PDC).",
  },
};
