// @ts-check
// Three chapters of Body care (body-care.js): coming back from an injury, how much to throw, and a one-minute shoulder
// check. A physical therapist reads these, so every number has its source beside it. No jokes in what to do about pain.
import { big, list, p, series } from "./guide-parts.js?v=__BUILD__";
import { bodySwimmer } from "./guide-people.js?v=__BUILD__";
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const panel = (...kids) => h("section", { class: "panel" }, ...kids);
const READ = "2026-12-31";

/** What more than one chapter uses. @type {Record<string, Omit<import("./sources.js").Source, "backs">>} */
const STUDIES = {
  bern: {
    name: "2022 Bern Consensus Statement on Shoulder Injury Prevention, Rehabilitation, and Return to Sport",
    by: "Journal of Orthopaedic & Sports Physical Therapy",
    date: "2022",
    link: "https://ifspt.org/wp-content/uploads/2025/05/2022-Bern-Consensus.pdf",
    read: READ,
  },
  boston: {
    name: "Shoulder return to throwing program",
    by: "Boston Shoulder Institute",
    link: "https://bostonshoulderinstitute.com/wp-content/uploads/2014/07/Shoulder-Return-to-Throwing-Program2.pdf",
    read: READ,
  },
  ohio: {
    name: "Medium return to throwing",
    by: "Ohio State Sports Medicine",
    link: "https://medicine.osu.edu/-/media/files/medicine/departments/sports-medicine/medical-professionals/" +
      "shoulder-and-elbow/throwing-progression-medium-return.pdf",
    read: READ,
  },
  concussion: {
    name: "Consensus statement on concussion in sport, Amsterdam",
    by: "British Journal of Sports Medicine",
    date: "2023",
    link: "https://doi.org/10.1136/bjsports-2023-106898",
    read: READ,
  },
  shots: {
    name: "Shooting and shoulder soreness in elite women's water polo (summary of the study)",
    by: "Wheeler and others",
    date: "2013",
    link: "https://pubmed.ncbi.nlm.nih.gov/22819254/",
    read: READ,
  },
  handball: {
    name: "Handball load and shoulder injuries in 679 young players (summary of the study)",
    by: "Møller and others",
    date: "2017",
    link: "https://pubmed.ncbi.nlm.nih.gov/28104592/",
    read: READ,
  },
  warmUp: {
    name: "A shoulder warm-up tested with 660 elite handball players (summary of the study)",
    by: "Andersson and others",
    date: "2017",
    link: "https://pubmed.ncbi.nlm.nih.gov/27313171/",
    read: READ,
  },
  aspetar: {
    name: "Keeping the water polo player out of the clinic and in the water",
    by: "Aspetar Sports Medicine Journal",
    link: "https://journal.aspetar.com/en/journals/volume-4-targeted-topic-aquatic-sports/" +
      "keeping-the-water-polo-player-out-of-the-clinic-and-in-the-water",
    read: READ,
  },
  injuries: {
    name: "Prevalence and mechanisms of injuries in water polo: a systematic review",
    by: "BMJ Open Sport & Exercise Medicine",
    date: "2021",
    link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC8183217/",
    read: READ,
  },
  hips: {
    name: "Quantifying the Burden of Shoulder and Hip Pain In Water Polo Players Across Different Playing Levels",
    by: "International Journal of Sports Physical Therapy",
    date: "2021",
    link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC7872447/",
    read: READ,
  },
  swimmers: {
    name: "Medical Care for Swimmers",
    by: "Sports Medicine - Open",
    date: "2016",
    link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4960281/",
    read: READ,
  },
  teeth: {
    name:
      "Knowledge and Self-Assessment of Dental Injuries and Oral Health among Croatian Professional Water Polo Players",
    by: "Sports",
    date: "2023",
    link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC10675522/",
    read: READ,
  },
  fever: {
    name: "Febrile Illness in the Athlete",
    by: "Sports Health",
    date: "2014",
    link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4000470/",
    read: READ,
  },
  crypto: {
    name: "Cryptosporidiosis Outbreaks, United States, 2009-2017",
    by: "Centers for Disease Control and Prevention",
    date: "2019",
    link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC6597118/",
    read: READ,
  },
  cramps: {
    name: "Primary care approach to calf cramps",
    by: "Singapore Medical Journal",
    date: "2022",
    link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC9875875/",
    read: READ,
  },
  headSigns: {
    name: "Signs and Symptoms of Concussion",
    by: "Centers for Disease Control and Prevention",
    date: "September 2025",
    link: "https://www.cdc.gov/heads-up/signs-symptoms/index.html",
    read: READ,
  },
  headBack: {
    name: "Returning to Sports",
    by: "Centers for Disease Control and Prevention",
    date: "September 2025",
    link: "https://www.cdc.gov/heads-up/guidelines/returning-to-sports.html",
    read: READ,
  },
  nhsHead: {
    name: "Head injury and concussion",
    by: "NHS",
    date: "May 2025",
    link: "https://www.nhs.uk/conditions/head-injury-and-concussion/",
    read: READ,
  },
  ears: {
    name: "Preventing Swimmer's Ear",
    by: "Centers for Disease Control and Prevention",
    date: "May 2025",
    link: "https://www.cdc.gov/healthy-swimming/prevention/preventing-swimmers-ear.html",
    read: READ,
  },
  lenses: {
    name: "About Acanthamoeba Keratitis",
    by: "Centers for Disease Control and Prevention",
    date: "2025",
    link: "https://www.cdc.gov/acanthamoeba/about/about-acanthamoeba-keratitis.html",
    read: READ,
  },
  sick: {
    name: "Preventing Spread of Respiratory Viruses When You're Sick",
    by: "Centers for Disease Control and Prevention",
    date: "August 2025",
    link: "https://www.cdc.gov/respiratory-viruses/prevention/precautions-when-sick.html",
    read: READ,
  },
  nhsShoulder: {
    name: "Dislocated shoulder",
    by: "NHS",
    date: "September 2026",
    link: "https://www.nhs.uk/conditions/dislocated-shoulder/",
    read: READ,
  },
  nhsFinger: {
    name: "Broken finger or thumb",
    by: "NHS",
    date: "November 2025",
    link: "https://www.nhs.uk/conditions/broken-finger/",
    read: READ,
  },
  nhsBack: {
    name: "Back pain",
    by: "NHS",
    date: "March 2026",
    link: "https://www.nhs.uk/conditions/back-pain/",
    read: READ,
  },
  nhsStomach: {
    name: "Diarrhoea and vomiting",
    by: "NHS",
    date: "December 2023",
    link: "https://www.nhs.uk/symptoms/diarrhoea-and-vomiting/",
    read: READ,
  },
  nhsPiercing: {
    name: "Infected piercings",
    by: "NHS",
    date: "April 2023",
    link: "https://www.nhs.uk/conditions/infected-piercings/",
    read: READ,
  },
  neck: {
    name: "Injuries in Water Polo",
    by: "Croatian Medical Journal",
    date: "2007",
    link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC2080536/",
    read: READ,
  },
  hair: {
    name: "Must-try summer hair care",
    by: "American Academy of Dermatology",
    date: "2021",
    link: "https://www.aad.org/public/everyday-care/hair-scalp-care/hair/summer-hair-care",
    read: READ,
  },
  sun: {
    name: "How to apply sunscreen",
    by: "American Academy of Dermatology",
    date: "December 2026",
    link: "https://www.aad.org/public/everyday-care/sun-protection/shade-clothing-sunscreen/how-to-apply-sunscreen",
    read: READ,
  },
  guards: {
    name: "Mouthguards",
    by: "American Dental Association",
    link: "https://www.mouthhealthy.org/all-topics-a-z/mouthguards",
    read: READ,
  },
  tooth: {
    name: "Dental Emergencies",
    by: "American Dental Association",
    link: "https://www.mouthhealthy.org/all-topics-a-z/dental-emergencies",
    read: READ,
  },
  meals: {
    name:
      "Pre-Exercise Nutrition: The Role of Macronutrients, Modified Starches and Supplements on Metabolism and Endurance Performance",
    by: "Nutrients",
    date: "2014",
    link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4042570/",
    read: READ,
  },
  self: {
    name:
      "Agreement between patient self-assessment and physician assessment of shoulder motion (summary of the study)",
    by: "Journal of Shoulder and Elbow Surgery",
    date: "2016",
    link: "https://pubmed.ncbi.nlm.nih.gov/27066961/",
    read: READ,
  },
};
/** How a small line names the ones with long or unfamiliar names. @type {Record<string, string>} */
const SHORT = { "Centers for Disease Control and Prevention": "CDC", NHS: "Britain's NHS" };
/** @param {string} id @param {string} backs */
export const from = (id, backs) => ({ ...STUDIES[id], backs });
/** The small line for one of them: who wrote it, then what it's about. @param {string} id @param {string} [about] */
export const study = (id, about) =>
  cite((SHORT[STUDIES[id].by] || STUDIES[id].by) + (about ? ", " + about : ""), STUDIES[id].link);

/* ---------- coming back from an injury ---------- */
const READY = [
  "The step didn't hurt while you did it, later that day, or the next day.",
  "That was true on three different days.",
  "You aren't nervous about the next step. If you are, stay where you are.",
];
const STEPS = [
  [
    "Legs only",
    "Eggbeater and kicking, with your arm resting at your side",
    "Start here when walking around and everyday things don't hurt. Skip this one if it's your leg or hip, and ask your " +
    "physical therapist what to start with.",
  ],
  [
    "Easy swimming",
    "A few slow lengths, then your normal warm-up",
    "Swim whichever strokes don't hurt. Rest between lengths. Keep your head down in the water, which is easier on your " +
    "shoulders and neck than swimming with it up.",
  ],
  [
    "Easy passes",
    "25 soft passes, from close",
    "Throw every other day, never two days in a row. Then do two sets of 25, and then three, with ten minutes of rest " +
    "between sets. Move farther apart only after that feels fine.",
  ],
  [
    "Shots",
    "Half speed first",
    "Trade one set of passes for easy shots. Go from half speed to about three quarters, and then to full. Add speed or add " +
    "shots, but not both on the same day.",
  ],
  [
    "Practice without contact",
    "Drills and passing with everyone",
    "Tell whoever is leading practice, so nobody guards you closely. Sit out anything with wrestling for position.",
  ],
  [
    "Scrimmage",
    "Contact, and then a whole game",
    "Play one quarter the first time. You should have no pain at all before you play with contact.",
  ],
];
const STOP = [
  "Tired, evenly sore muscles are normal.",
  "Stop for the day if it hurts, or if you're too tired to throw the way you usually do.",
  "Next time, go back one step.",
  "If it still hurts after you've gone back a step, call your doctor or physical therapist.",
];
const HEAD = [
  "Rest at home for a day or two. Walking and quiet everyday things are fine.",
  "Walk or ride an exercise bike, slowly at first and then a little harder.",
  "Swim by yourself in a lane, where nothing can hit your head. Ask a doctor first.",
  "Join passing and drills with no contact, once every symptom is gone.",
  "Join a full practice with contact, once a doctor clears you in writing.",
  "Play a game.",
];
const comeback = {
  id: "comeback",
  title: "Coming back from an injury",
  line: "Six steps from the wall to a scrimmage",
  words: [READY, STEPS, STOP, HEAD],
  draw: () => [
    p("Take it one step at a time. Each step tells you if you're ready for the next one.", "guide-lead"),
    p(
      "Ask your doctor or physical therapist before you start, and show them this page. They know your injury, so go with " +
        "what they say when it's different.",
    ),
    panel(
      big("The six steps"),
      STEPS.map(([name, line, text], i) =>
        h(
          "details",
          { class: "fold", open: !i },
          h("summary", {}, h("span", {}, `${i + 1}. ${name}`, h("small", { text: line }))),
          h(
            "div",
            { class: "fold-body" },
            p(text),
            i === 2 ? cite("Boston Shoulder Institute, for baseball", STUDIES.boston.link) : null,
            i === 5 ? cite("2022 Bern Consensus Statement", STUDIES.bern.link) : null,
          ),
        )
      ),
    ),
    panel(big("Move up when all three are true"), list(READY), cite("Boston Shoulder Institute", STUDIES.boston.link)),
    panel(big("If it hurts"), list(STOP), cite("Ohio State Sports Medicine", STUDIES.ohio.link)),
    panel(
      big("After a hit to the head"),
      p("This one has its own steps. Give each step at least a full day."),
      h("ol", { class: "set-steps" }, HEAD.map((text) => h("li", { text }))),
      p(
        "Go slower if a step brings your headache, dizziness or fogginess back. If that happens on one of the last three, go " +
          "back to swimming by yourself once you feel better.",
      ),
      cite("Consensus statement on concussion in sport, 2023", STUDIES.concussion.link),
    ),
    p("You can come to practice on any step. Keep score, run the clock, and heckle within reason."),
    whereFrom(
      [
        from(
          "boston",
          "The 25 throws, the ten minutes of rest, the days off between, and three good days before moving up.",
        ),
        from("ohio", "Every other day, what to do about pain, and that ordinary muscle soreness is fine."),
        from("bern", "No pain, and no fear of the movement, before you play with contact."),
        from("concussion", "The six steps after a hit to the head."),
      ],
      "The throwing programs were written for baseball and shoulder surgery. We didn't find one tested in water polo, so we put " +
        "the steps in a water polo order.",
    ),
  ],
};

/* ---------- how much to throw ---------- */
const HABITS = [
  "Warm up with easy passes before your first hard shot.",
  "Rest between hard shots. Let two people go before you shoot again.",
  "Kick up out of the water on every shot, so your legs and body do the work.",
  "Keep your elbow at shoulder height or a little above it.",
  "Do your last hard shot before you're tired, and make the rest passes.",
];
function counter() {
  let usual = 40;
  const says = h("div", { class: "guide-page", role: "status" }), number = h("b", {});
  const slide = h("input", {
    type: "range",
    min: 10,
    max: 200,
    step: 5,
    value: usual,
    id: "throw-usual",
    oninput: (/** @type {any} */ e) => {
      usual = Number(e.target.value);
      draw();
    },
  });
  function draw() {
    number.textContent = String(usual);
    slide.setAttribute("aria-valuetext", usual + " hard shots a week");
    fill(
      says,
      p(`This week, about ${Math.round(usual * 1.2)} is a small step up.`, "guide-lead"),
      p(`More than ${Math.round(usual * 1.6)} is a big jump. Take a few weeks to get there.`),
    );
  }
  draw();
  return panel(
    big("Find your number"),
    p("Count hard shots for a week or two. Easy passes don't count."),
    h("label", { for: "throw-usual" }, "Hard shots in a usual week lately: ", number),
    slide,
    says,
    cite("Based on a study of 679 young handball players", STUDIES.handball.link),
  );
}
const throwing = {
  id: "throwing",
  title: "How much to throw",
  line: "Find your number, and build up from it",
  words: [HABITS, "This week: usual plus 20 percent is a small step up. More than 60 percent over is a big jump."],
  draw: () => [
    p("Shoulders get used to what you do every week. They get sore when you suddenly do a lot more.", "guide-lead"),
    counter(),
    panel(
      big("Why we count shots"),
      p(
        "Researchers followed seven elite women. The number of shots they took explained about three quarters of how sore " +
          "their shoulders got. They were also sorer when they had less rest between shots.",
      ),
      cite("Wheeler and others, 2013", STUDIES.shots.link),
      p(
        "In handball, players who did over 60 percent more in a week than they'd averaged for the past month had about twice " +
          "as many shoulder injuries. For players with weak shoulders, smaller jumps were risky too.",
      ),
      cite("Møller and others, 2017", STUDIES.handball.link),
    ),
    panel(big("At practice"), list(HABITS), cite("Aspetar Sports Medicine Journal", STUDIES.aspetar.link)),
    panel(
      big("After a month off"),
      p("Start with easy passes, the way you would after an injury. The third step has how many."),
      h("a", { class: "btn", href: "#body-care/comeback", text: "Open the steps" }),
      cite("Ohio State Sports Medicine", STUDIES.ohio.link),
    ),
    panel(
      big("Make your shoulders stronger"),
      p(
        "Elite handball teams that did shoulder exercises three times a week in warm-up had about a quarter fewer shoulder " +
          "problems over a season.",
      ),
      cite("Andersson and others, 2017", STUDIES.warmUp.link),
      p("The 12 weeks in Train at home work on your shoulders too."),
      h("a", { class: "btn", href: "#at-home", text: "Open Train at home" }),
    ),
    whereFrom(
      [
        from("shots", "More shots and less rest between them went with sorer shoulders."),
        from("handball", "The 60 percent, and that weaker shoulders do worse with smaller jumps."),
        from("bern", "Counting throws and how hard they are, and watching for sudden jumps."),
        from("aspetar", "Elbow height, using your legs and body, and controlling how much you throw."),
        from("warmUp", "Shoulder exercises three times a week."),
        from("ohio", "Building back up after four weeks without throwing."),
      ],
      "Nobody has tested how many shots are right for an adult club player. The 20 percent and letting two people go first are " +
        "ours. The handball study counted hours of play, and we use shots.",
    ),
  ],
};

/* ---------- the shoulder check ---------- */
const CHECK = [
  ["overhead", "Reach up", "Reach both arms straight up beside your ears."],
  ["behindHead", "Hands behind your head", "Put both hands behind your head and open your elbows wide."],
  [
    "upBack",
    "Up your back",
    "Reach one hand up your back as far as it goes, then the other. Your throwing arm may not reach as far, and that's " +
    "common. Notice if it's less than usual for you.",
  ],
  [
    "pressOut",
    "Press out",
    "Bend your elbows and tuck them against your sides. Press the back of one hand out against a wall for five seconds, " +
    "then the other.",
  ],
];
const RESULTS = {
  good: ["Go play.", "Warm up with easy passes first, like always."],
  off: [
    "Take it easy tonight.",
    "Warm up longer, and make your shots passes. Check again next practice. If it's still different after a week, see a " +
    "physical therapist.",
  ],
  hurts: [
    "Don't throw tonight.",
    "Do legs instead, and tell whoever is leading practice. See a doctor or physical therapist if it still hurts in a few " +
    "days, or sooner if your arm feels weak or numb.",
  ],
};
function shoulderCheck() {
  let at = 0, /** @type {string[]} */ said = [];
  const person = bodySwimmer("overhead", () => {}), box = h("div", { class: "guide-page" });
  person.over.setAttribute("role", "img");
  person.over.setAttribute("aria-label", "A swimmer showing how to do each check");
  const answer = (/** @type {string} */ key) => {
    said.push(key);
    at++;
    draw(true);
  };
  function draw(focus = false) {
    const now = CHECK[at];
    if (now) person.show(now[0]);
    person.root.hidden = !now;
    if (now) {
      fill(
        box,
        h("small", { class: "muted", text: `${at + 1} of ${CHECK.length}` }),
        h("h3", { class: "guide-big", text: now[1], tabindex: -1 }),
        p(now[2], "guide-lead"),
        h(
          "div",
          { class: "choices", role: "group", "aria-label": "How it felt" },
          [["good", "Same as usual"], ["off", "Tighter or weaker"], ["hurts", "It hurts"]].map(([key, text]) =>
            h("button", { class: "btn", text, onclick: () => answer(key) })
          ),
        ),
      );
    } else {
      const worst = /** @type {"good" | "off" | "hurts"} */ (["hurts", "off"].find((k) => said.includes(k)) || "good");
      const [title, text] = RESULTS[worst];
      fill(
        box,
        h("h3", { class: "guide-big", text: title, tabindex: -1 }),
        p(text, "guide-lead"),
        worst === "good" ? null : series(["season"]),
        h("button", {
          class: "btn",
          text: "Check again",
          onclick: () => {
            at = 0, said = [];
            draw(true);
          },
        }),
      );
    }
    if (focus) /** @type {HTMLElement} */ (box.querySelector("h3")).focus({ preventScroll: true });
  }
  draw();
  return h("section", { class: "panel guide-page", id: "shoulder-check" }, person.root, box);
}
const check = {
  id: "shoulder-check",
  title: "One-minute shoulder check",
  line: "Four moves on the pool deck before you throw",
  words: [CHECK, RESULTS],
  draw: () => [
    p("Do these on the pool deck and compare one side with the other.", "guide-lead"),
    shoulderCheck(),
    p("This can't tell you what's wrong. Use it to decide whether to go easy tonight or ask a doctor or physical therapist."),
    whereFrom(
      [
        from(
          "bern",
          "Comparing how far each shoulder turns and how strongly it presses out, and that a throwing arm turns in less.",
        ),
        from(
          "self",
          "People judged how high they can reach about as well as a doctor did. They were worse at judging other moves.",
        ),
      ],
      "Nobody has tested these four together. We chose ones you can do in a minute with only a wall.",
    ),
  ],
};

/** @type {import("./guide-parts.js").Chapter[]} */
export const COMEBACK = [comeback, throwing, check];
