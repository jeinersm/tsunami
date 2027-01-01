// @ts-check
// What Train at home is based on. Everything here was opened and read on the day it says, and backs says only what it found.
// docs/home-program.md has more on each one, and on what nobody has studied. Add a source here before you cite it.
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

const pmc = (/** @type {number} */ n) => `https://pmc.ncbi.nlm.nih.gov/articles/PMC${n}/`;
const pubmed = (/** @type {number} */ n) => `https://pubmed.ncbi.nlm.nih.gov/${n}/`;
const SUMMARY = " We could only open the summary.";
const DEC = "2026-12-31", JAN = "2027-01-01";

/** short is the small line under a piece of advice.
 * @type {Record<string, import("./sources.js").Source & { short: string }>} */
export const SOURCES = {
  acsm: {
    short: "Strength guideline, 2026",
    name: "How to train for strength: a position stand",
    by: "American College of Sports Medicine",
    date: "2026",
    link: pmc(12965823),
    backs:
      "Bands, circuits and workouts at home all build strength. Work each big muscle group at least twice a week, with 2 " +
      "or 3 sets. For speed, move fast and keep the total low.",
    read: DEC,
  },
  bands: {
    short: "8 studies, 2019",
    name: "Bands compared with weights and machines",
    by: "Lopes and others, SAGE Open Medicine",
    date: "2019",
    link: pmc(6383082),
    backs: "In 8 studies, people got about as strong with bands as with weights and machines.",
    read: JAN,
  },
  snap: {
    short: "US emergency rooms, 2006 to 2025",
    name: "Eye injuries from exercise bands",
    by: "Satheesh and others, Ophthalmic Epidemiology",
    date: "2026",
    link: pubmed(43187563),
    backs:
      "About 7,800 emergency room visits in 20 years, nearly all from the band itself hitting someone. Check the band, and " +
      "fix it to something that won't move." + SUMMARY,
    read: DEC,
  },
  rest: {
    short: "9 studies, 2024",
    name: "How long to rest between sets",
    by: "Singer and others, Frontiers in Sports and Active Living",
    date: "2024",
    link: pmc(11349676),
    backs: "Resting more than a minute helped muscles grow a little. More than a minute and a half added nothing.",
    read: DEC,
  },
  swimmers: {
    short: "37 studies, 2026",
    name: "Training on land for swimmers",
    by: "Mou and others, BMC Sports Science, Medicine and Rehabilitation",
    date: "2026",
    link: pmc(13746770),
    backs: "Core, jumping and strength work on land each made young competitive swimmers a little faster.",
    read: DEC,
  },
  throwers: {
    short: "46 water polo players, 2026",
    name: "Shoulder exercises for water polo players",
    by: "Asal and Özünlü Pekyavas, Shoulder & Elbow",
    date: "2026",
    link: pmc(12040864),
    backs:
      "Band and light weight exercises, 3 times a week for 10 weeks, gave players steadier shoulders that moved further. " +
      "They got stronger in only part of the tests.",
    read: DEC,
  },
  handball: {
    short: "660 handball players, 2017",
    name: "A shoulder program for handball teams",
    by: "Andersson and others, British Journal of Sports Medicine",
    date: "2017",
    link: pubmed(27313171),
    backs: "Teams that did shoulder exercises 3 times a week had fewer shoulder problems, 17% against 23%." + SUMMARY,
    read: DEC,
  },
  handballReview: {
    short: "5 handball studies, 2025",
    name: "Do shoulder programs prevent injuries in handball?",
    by: "Yonneau and others, BMJ Open Sport & Exercise Medicine",
    date: "2025",
    link: pmc(12481263),
    backs:
      "It put three studies together and found no clear drop in injuries. So we don't say these exercises prevent them.",
    read: DEC,
  },
  turnout: {
    short: "7 shoulder exercises, 2004",
    name: "Which exercise works the back of the shoulder most",
    by: "Reinold and others, Journal of Orthopaedic & Sports Physical Therapy",
    date: "2004",
    link: pubmed(15296366),
    backs: "Lying on your side and turning a light weight up worked those muscles more than the other six." + SUMMARY,
    read: DEC,
  },
  pain: {
    short: "153 water polo players, 2021",
    name: "Where water polo players hurt",
    by: "Girdwood and Webster, International Journal of Sports Physical Therapy",
    date: "2021",
    link: pmc(7872447),
    backs: "38% had shoulder pain and 33% had hip or groin pain when they were asked. A lot of eggbeater may be why.",
    read: DEC,
  },
  groin: {
    short: "652 soccer players, 2019",
    name: "One inner thigh exercise for a whole season",
    by: "Harøy and others, British Journal of Sports Medicine",
    date: "2019",
    link: pubmed(29891614),
    backs:
      "Teams that did it had fewer groin problems, 14% against 21% in an average week. They did it 3 times a week before " +
      "the season." + SUMMARY,
    read: DEC,
  },
  rink: {
    short: "162 rink hockey players, 2026",
    name: "The same inner thigh exercise in rink hockey",
    by: "Quintana-Cepedal and others, Journal of Sports Sciences",
    date: "2026",
    link: pubmed(42557745),
    backs: "Players who did it more often had groin problems just as often. So nobody knows yet if it helps everyone." +
      SUMMARY,
    read: DEC,
  },
  jumps: {
    short: "21 studies, 2024",
    name: "Jump training for people who are new to it",
    by: "Deng and others, Scientific Reports",
    date: "2024",
    link: pmc(11101471),
    backs: "Jump training may make beginners stronger and fitter. The studies were small.",
    read: DEC,
  },
  eggbeater: {
    short: "12 water polo players, 2015",
    name: "What makes eggbeater hold you higher",
    by: "Oliveira and others, Journal of Sports Sciences",
    date: "2015",
    link: pubmed(25599265),
    backs: "Players who opened and bent their hips more and moved their knees faster pushed up harder." + SUMMARY,
    read: DEC,
  },
  feet: {
    short: "22 water polo players, 2026",
    name: "What the feet do in eggbeater",
    by: "Kawai and others, Frontiers in Sports and Active Living",
    date: "2026",
    link: pmc(13342048),
    backs: "The better kickers turned their feet at the right moment. They didn't move them faster.",
    read: DEC,
  },
  warmup: {
    short: "Water polo warm-ups, 2026",
    name: "Warming up on land, in the water or both",
    by: "Dias and others, Journal of Functional Morphology and Kinesiology",
    date: "2026",
    link: pubmed(42647338),
    backs:
      "Players swam further in a test after warming up in the water than after warming up only on land. Doing both was as " +
      "good as the water." + SUMMARY,
    read: DEC,
  },
  stretching: {
    short: "Stretching researchers, 2025",
    name: "What stretching does and doesn't do",
    by: "Warneke and others, Journal of Sport and Health Science",
    date: "2025",
    link: pmc(12305623),
    backs:
      "To get more flexible, hold a stretch for 30 seconds to 2 minutes, and do 2 or 3 holds a day. Don't hold one for over a " +
      "minute right before you sprint or jump. Stretching isn't a way to prevent injuries or recover faster.",
    read: DEC,
  },
  minutes: {
    short: "189 studies, 2025",
    name: "How much stretching is enough",
    by: "Ingram and others, Sports Medicine",
    date: "2025",
    link: pubmed(39614059),
    backs:
      "Flexibility kept improving up to about 4 minutes in one go and 10 minutes in a week. More than that added nothing." +
      SUMMARY,
    read: DEC,
  },
  sleeper: {
    short: "37 college athletes, 2018",
    name: "Stretching the back of the shoulder",
    by: "Chepeha and others, Clinical Journal of Sport Medicine",
    date: "2018",
    link: pubmed(28731885),
    backs:
      "Volleyball players, swimmers and tennis players with a stiff shoulder stretched it every day for 8 weeks, and it moved " +
      "further." + SUMMARY,
    read: DEC,
  },
  skiRacers: {
    short: "Swedish ski schools, 2020",
    name: "Core and knee control for young ski racers",
    by: "Westin and others, Frontiers in Sports and Active Living",
    date: "2020",
    link: pmc(7739649),
    backs:
      "4% had a bad knee injury after the program started, against 8% in the seasons before. They were racers in their " +
      "teens, so it may not be the same for you.",
    read: DEC,
  },
  skiFun: {
    short: "A review of ski advice, 2013",
    name: "Exercise advice for people who ski for fun",
    by: "Hébert-Losier and Holmberg, Sports Medicine",
    date: "2013",
    link: pubmed(23463392),
    backs:
      "They found very little research on getting fit for a ski trip. So we say these classes get your legs ready, and no more." +
      SUMMARY,
    read: DEC,
  },
  skiTired: {
    short: "24 skiers, 2015",
    name: "How tired legs are after a day on skis",
    by: "Koller and others, BMJ Open Sport & Exercise Medicine",
    date: "2015",
    link: pmc(5117052),
    backs: "After 4 hours of skiing, the muscles that slow you down were weaker for at least a day.",
    read: DEC,
  },
  screening: {
    short: "Sports medicine guideline, 2015",
    name: "Who should see a doctor before they start",
    by: "American College of Sports Medicine",
    date: "2015",
    link: pubmed(26473759),
    backs:
      "It depends on how active you are now, how hard you'll go, and any symptoms or heart, kidney or metabolic disease, such " +
      "as diabetes." + SUMMARY,
    read: DEC,
  },
  adults: {
    short: "NHS, staying active",
    name: "How active adults should be",
    by: "NHS",
    link: "https://www.nhs.uk/live-well/exercise/physical-activity-guidelines-for-adults-aged-19-to-64/",
    backs:
      "Ask a doctor first if you haven't exercised for some time. Strengthen every big muscle group at least 2 days a week.",
    read: JAN,
  },
  chest: {
    short: "NHS, chest pain",
    name: "When chest pain is an emergency",
    by: "NHS",
    link: "https://www.nhs.uk/symptoms/chest-pain/",
    backs: "When to call for an ambulance.",
    read: JAN,
  },
  sore: {
    short: "NHS, shoulder pain",
    name: "What to do about shoulder pain",
    by: "NHS",
    link: "https://www.nhs.uk/symptoms/shoulder-pain/",
    backs: "Keep using a sore shoulder gently, and get help if it isn't better after 2 weeks.",
    read: JAN,
  },
  dislocated: {
    short: "NHS, dislocated shoulder",
    name: "After a dislocated shoulder",
    by: "NHS",
    date: "2026",
    link: "https://www.nhs.uk/conditions/dislocated-shoulder/",
    backs:
      "A shoulder that has come out once is more likely to come out again, and a physical therapist can help you make it stronger.",
    read: JAN,
  },
  loose: {
    short: "Loose shoulders in contact sports, 2026",
    name: "Loose shoulders in contact sports",
    by: "Lau and others, Current Reviews in Musculoskeletal Medicine",
    date: "2026",
    link: pmc(13125581),
    backs:
      "Shoulders often slip forward when the arm is out to the side and turned back. The doorway stretch puts your arm there.",
    read: JAN,
  },
  pregnancy: {
    short: "NHS, exercise in pregnancy",
    name: "Exercise in pregnancy",
    by: "NHS",
    link: "https://www.nhs.uk/pregnancy/keeping-well/exercise/",
    backs: "Exercise is safe, and strength work twice a week is part of it. It says what to avoid, and when to stop.",
    read: JAN,
  },
  pregnancyStrength: {
    short: "Strength training in pregnancy, 2024",
    name: "Strength training in pregnancy",
    by: "Duchette and others, International Journal of Women's Health",
    date: "2024",
    link: pmc(11193983),
    backs:
      "Strength training is safe and good for you. Go careful with exercises on your back and ones that need balance.",
    read: DEC,
  },
  binding: {
    short: "Callen-Lorde",
    name: "Safer binding",
    by: "Callen-Lorde Community Health Center",
    date: "2018",
    link: "https://depts.washington.edu/tgnbhealthprogram/wp-content/uploads/2021/08/Safer-Binding_2018_FINAL.pdf",
    backs: "No duct tape or elastic bandages. Never go down a size. Stretch and breathe deeply when you take it off.",
    read: JAN,
  },
  bindingSport: {
    short: "Trans Lifeline",
    name: "Binding, from the Trans Lifeline library",
    by: "Trans Lifeline, kept by Stand with Trans",
    link: "https://standwithtrans.org/trans-lifeline-library-healthcare-binding/",
    backs:
      "Exercise or swim only in a binder made for it or a size up, because a wet one gets tighter. Some people wear a " +
      "sports bra instead.",
    read: JAN,
  },
  bindingReview: {
    short: "34 studies, 2025",
    name: "What people say about binding",
    by: "Pehlivanidis and Anderson, International Journal of Transgender Health",
    date: "2025",
    link: pmc(12312133),
    backs:
      "Binding often hurts people's bodies, and it often makes their lives better. Trans athletes said sport in a binder hurt.",
    read: DEC,
  },
  tucking: {
    short: "18 studies, 2026",
    name: "Binding, tucking and health",
    by: "Bumphenkiatikul and others, International Journal of Sexual Health",
    date: "2026",
    link: pmc(13094241),
    backs: "Tucking can cause pain and skin problems. There's very little research on it.",
    read: DEC,
  },
  torsion: {
    short: "NHS, testicle pain",
    name: "When sudden pain is an emergency",
    by: "NHS",
    link: "https://www.nhs.uk/symptoms/testicle-pain/",
    backs: "Sudden, strong pain in a testicle can mean it's twisted, and it has to be treated quickly.",
    read: JAN,
  },
  hormones: {
    short: "Strength on hormones, 2026",
    name: "Strength in the first years on hormones",
    by: "Nørlund and others, Andrology",
    date: "2026",
    link: pmc(12670482),
    backs:
      "On testosterone, strength went up or stayed the same. On estrogen it went down or stayed the same. Most of the change " +
      "came in the first year.",
    read: DEC,
  },
  tendons: {
    short: "Testosterone and tendons, 2026",
    name: "Testosterone and tendon injuries",
    by: "Farzam, Cureus",
    date: "2026",
    link: pmc(13493035),
    backs:
      "A slightly higher risk of tendon injuries is possible, most of all when someone adds weight fast. It isn't proven.",
    read: DEC,
  },
  topSurgery: {
    short: "UW Medicine, May 2025",
    name: "After top surgery: a handout for patients",
    by: "UW Medicine",
    date: "May 2025",
    link:
      "https://healthonline.washington.edu/sites/default/files/record_pdfs/Gender-Affirming-Top-Surgery_05-2025_a11y.pdf",
    backs: "What one hospital asks people not to do for the first 4 weeks, and when they can swim.",
    read: JAN,
  },
};

const PROGRAM = ["acsm", "bands", "rest", "swimmers", "jumps"];
const SHOULDERS = ["throwers", "handball", "handballReview", "turnout", "sleeper"];
const HIPS = ["pain", "groin", "rink", "eggbeater", "feet"];
const STRETCH = ["stretching", "minutes", "sleeper", "warmup"];
const SKI = ["skiRacers", "skiFun", "skiTired"];
const HEALTH = [
  "snap",
  "screening",
  "adults",
  "chest",
  "sore",
  "dislocated",
  "loose",
  "pregnancy",
  "pregnancyStrength",
];
const TRANS = [
  "binding",
  "bindingReview",
  "bindingSport",
  "tucking",
  "torsion",
  "hormones",
  "tendons",
  "topSurgery",
];
const OURS = "None of these studies tested Train at home. ";

/** The small lines under a piece of advice. @param {string[]} ids */
export const from = (...ids) =>
  h(
    "span",
    { class: "home-from" },
    h("small", { class: "muted", text: "From" }),
    ids.map((id) => cite(SOURCES[id].short, SOURCES[id].link)),
  );
const list = (/** @type {string[]} */ ids, /** @type {string} */ note) =>
  whereFrom([...new Set(ids)].map((id) => SOURCES[id]), note);

export const programSources = () =>
  list(
    [...PROGRAM, ...SHOULDERS, ...HIPS, ...STRETCH, ...HEALTH, ...TRANS],
    OURS + "The order of the 12 weeks, the number of reps and which exercises go together are our own choices.",
  );
export const transSources = () => list(TRANS, OURS.trim());
export const sessionSources = () =>
  list(
    [...PROGRAM, ...SHOULDERS, ...HIPS, "stretching"],
    OURS + "The order, the number of reps and which exercises go together are our own choices.",
  );
export const classesSources = () =>
  list(
    [...PROGRAM, ...STRETCH, ...SKI, ...HIPS, ...SHOULDERS, ...HEALTH, ...TRANS],
    OURS + "Which exercises go in a class, in what order and for how long are our own choices.",
  );

/** What one class is based on. @param {{ id: string, ski?: boolean, stretch?: boolean }} c */
export const classSources = (c) =>
  list(
    c.ski
      ? [...SKI, "acsm", ...(c.stretch ? ["stretching"] : [])]
      : c.stretch
      ? [...(CLASS[c.id] || []), "stretching", "minutes"]
      : [...(CLASS[c.id] || []), "acsm", "swimmers"],
    OURS + "Which exercises are in this class, in what order and for how long are our own choices.",
  );

/** What backs the line about the pool on a class's page. @type {Record<string, string[]>} */
const CLASS = {
  eggs: ["eggbeater"],
  goalie: ["eggbeater"],
  cold: ["throwers"],
  snap: ["warmup"],
  spin: ["eggbeater", "feet"],
  season: ["sleeper"],
  hips: ["eggbeater"],
  deep: ["stretching", "minutes"],
};
export const classFrom = (/** @type {string} */ id) => CLASS[id] ? from(...CLASS[id]) : null;

/** Why an exercise is here, when somebody studied it. The names are the ones version() gives in `art`. @type {Record<string, [string, string[]]>} */
const WHY = {
  adductor: [
    "Soccer teams that did an exercise like this one had fewer groin problems. In rink hockey it made no difference.",
    ["groin", "rink"],
  ],
  seatedEgg: ["Players who open their hips wide and move their knees fast push themselves up harder.", ["eggbeater"]],
  "rotation-dumbbells": ["Out of seven shoulder exercises in a study, this one worked those muscles the most.", [
    "turnout",
  ]],
  crossBody: [
    "Throwing can make the back of your shoulder stiff. Athletes who stretched that spot every day for 8 weeks could move their " +
    "shoulder further.",
    ["sleeper"],
  ],
};
export const whyHere = (/** @type {string} */ id) =>
  WHY[id] ? h("p", {}, h("b", { text: "Why it's here: " }), WHY[id][0], " ", from(...WHY[id][1])) : null;
