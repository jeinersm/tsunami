// @ts-check
// What the at-home program is made of: every exercise, and the 12 weeks built from them (home-training.js shows them).
// The exercises are written for someone with a band. home-gear.js has what changes with no equipment or with dumbbells.
// The ideas behind it and where they come from are in docs/home-program.md.

/** how is written for someone who has never done the exercise: how to get set, the movement, and how to come back. feel is
 * where they should feel it, avoid is the most common mistake and what to do about it, and note is anything else.
 * @typedef {{ name: string, group: string, kit?: string, how: string[], feel: string, avoid: string, note?: string,
 *   levels: Record<string, string> }} Exercise */

export const GROUPS = {
  warm: "Warm-up",
  legs: "Legs & hips",
  push: "Push",
  pull: "Pull & shoulder care",
  core: "Core",
  power: "Power & conditioning",
  ball: "Ball work",
  mobility: "Mobility",
  stretch: "Stretches",
};

/** @type {Record<string, Exercise>} */
export const EXERCISES = {
  // Warm-up
  march: {
    name: "March and reach",
    group: "warm",
    how: [
      "Stand tall with your feet under your hips.",
      "Lift one knee and reach the opposite arm straight up. Put them both down and switch sides.",
      "Keep switching, and reach a little higher each time.",
    ],
    feel: "Your whole body getting warm, and your breathing getting a bit faster.",
    avoid: "Leaning back as your knee comes up. Stand as tall as you can.",
    levels: {
      Easier: "March slowly and hold a chair if your balance needs it.",
      Standard: "Lift each knee to hip height.",
      Harder: "Do the second half as high knees or jumping jacks.",
    },
  },
  hipSwitch: {
    name: "90/90 hip switches",
    group: "warm",
    how: [
      "Sit on the floor with your knees bent and your feet flat, wider than your hips. Put your hands on the floor behind you.",
      "Let both knees fall slowly to one side. Your feet stay in the same place and roll onto their edges.",
      "Bring your knees back up and let them fall to the other side.",
    ],
    feel: "A gentle stretch deep in your hips. You shouldn't feel it in your knees.",
    avoid: "Dropping your knees fast. Go slowly, and only as far as they want to go.",
    note: "Eggbeater uses this same turn in your hips.",
    levels: {
      Easier: "Lean back on both hands.",
      Standard: "Keep your chest tall, with your fingertips on the floor.",
      Harder: "Hold your arms out in front of you the whole time.",
    },
  },
  inchworm: {
    name: "Inchworm",
    group: "warm",
    how: [
      "Stand tall, then bend forward and put your hands on the floor. Bend your knees as much as you need to.",
      "Walk your hands forward until your body is a straight line from your head to your heels, like the top of a " +
      "push-up. This is called a plank.",
      "Walk your feet in small steps up to your hands, then stand tall. That's one.",
    ],
    feel: "A stretch in the backs of your legs, and your shoulders and stomach working.",
    avoid: "Letting your hips sag when your hands are far out. Squeeze your butt and your stomach.",
    levels: {
      Easier: "Bend your knees as much as you like, and walk out only halfway.",
      Standard: "Walk out to a full plank and hold it for a breath.",
      Harder: "Add one push-up at the bottom.",
    },
  },
  wallSlide: {
    name: "Wall slides",
    group: "warm",
    how: [
      "Stand facing a wall, about a foot away. Rest your forearms on it with your elbows bent, level with your shoulders.",
      "Press your forearms gently into the wall and slide them up and a little apart, until your arms make a Y.",
      "Slide them slowly back down to where you started.",
    ],
    feel: "The muscles around your shoulder blades and down the sides of your ribs.",
    avoid: "Arching your lower back as your arms go up. Tighten your stomach to keep it still.",
    levels: {
      Easier: "Slide only as high as feels comfortable.",
      Standard: "Slide up until your arms are almost straight.",
      Harder: "At the top, lift your hands off the wall for 2 seconds.",
    },
  },
  pullApart: {
    name: "Band pull-aparts",
    group: "warm",
    kit: "Band",
    how: [
      "Stand tall and hold the band in front of you at shoulder height. Keep your arms straight and your hands about as " +
      "far apart as your shoulders.",
      "Pull your hands apart until your arms are out to your sides and the band touches your chest.",
      "Squeeze your shoulder blades together, then let the band back in slowly.",
    ],
    feel: "The backs of your shoulders, and between your shoulder blades.",
    avoid: "Lifting your shoulders up to your ears. Keep your neck long.",
    levels: {
      Easier: "Hold the band wide, or use a lighter one.",
      Standard: "Take 2 seconds to come back.",
      Harder: "Move your hands closer together and pause at your chest.",
    },
  },
  plusPushUp: {
    name: "Shoulder blade push-ups",
    group: "warm",
    how: [
      "Get on your hands and knees, with your hands under your shoulders and your knees under your hips.",
      "Keep your elbows straight. Let your chest sink a little, so your shoulder blades slide together.",
      "Push the floor away until your upper back rounds and your shoulder blades spread apart. It's a small movement.",
    ],
    feel: "The muscles around your shoulder blades and down the sides of your ribs.",
    avoid: "Bending your elbows. Your arms stay straight, and only your shoulder blades move.",
    levels: {
      Easier: "Do them standing, with your hands on a wall.",
      Standard: "Do them on your hands and knees.",
      Harder: "Do them in a plank, which is the top of a push-up.",
    },
  },
  openBook: {
    name: "Open books",
    group: "warm",
    kit: "Pillow",
    how: [
      "Lie on your side with your head on a pillow and your knees bent in front of you. Reach both arms out in front, " +
      "palms together.",
      "Lift your top hand toward the ceiling and over to your other side, so your chest opens. Follow your hand with " +
      "your eyes.",
      "Breathe out, then bring your hand back to the other one. Do them all, then lie on your other side.",
    ],
    feel: "A stretch across your chest, and a turn in the middle of your back.",
    avoid: "Letting your knees come apart or roll with you. Keep them stacked, so your back does the turning.",
    note: "The more your back can turn, the less your shoulder has to do when you throw.",
    levels: {
      Easier: "Put a second pillow between your knees and go halfway.",
      Standard: "Breathe out at the end of each turn.",
      Harder: "Hold the open position for 3 breaths.",
    },
  },

  // Legs and hips
  squat: {
    name: "Squat",
    group: "legs",
    kit: "Chair or backpack",
    how: [
      "Stand with your feet a bit wider than your hips and your toes turned out a little.",
      "Push your hips back and bend your knees, as if you're sitting down on a low chair. Reach your arms forward for " +
      "balance.",
      "Go as low as you can with your heels on the floor, then push the floor away to stand up tall.",
    ],
    feel: "The fronts of your thighs and your butt.",
    avoid: "Letting your knees fall inward. Point them the same way as your toes.",
    levels: {
      Easier: "Sit all the way onto a chair, then stand up. Push off the seat with your hands if you need to.",
      Standard: "Use no chair. Take 3 seconds to go down.",
      Harder: "Hug a loaded backpack, take 3 seconds down and pause for 1 second at the bottom.",
    },
  },
  splitSquat: {
    name: "Split squat",
    group: "legs",
    kit: "Wall, chair or backpack",
    how: [
      "Take a long step forward and leave both feet there. Your back heel stays off the floor.",
      "Bend both knees and lower yourself straight down, until your back knee is close to the floor.",
      "Push through your front foot to come back up. Do them all, then switch legs.",
    ],
    feel: "Mostly the thigh and the butt of your front leg.",
    avoid: "Putting one foot right behind the other, which makes you wobble. Keep them as far apart as your hips.",
    levels: {
      Easier: "Hold a wall and go halfway down.",
      Standard: "Keep your hands on your hips and lower until your back knee almost touches.",
      Harder: "Put your back foot on a sturdy chair. Wear a loaded backpack when 10 feel easy.",
    },
  },
  lateralLunge: {
    name: "Side lunge",
    group: "legs",
    how: [
      "Stand tall with your feet under your hips.",
      "Take a wide step to one side. Bend that knee and push your hips back, as if you're sitting down. Your other leg " +
      "stays straight.",
      "Push off the floor to come back to where you started. Do them all, then go to the other side.",
    ],
    feel: "The thigh and butt of the leg that bends, and a stretch in the inner thigh of the straight one.",
    avoid: "Letting your heel lift or your knee fall inward. Keep your whole foot down and your knee over your toes.",
    levels: {
      Easier: "Keep your feet wide and shift from side to side without stepping.",
      Standard: "Step out and push all the way back each time.",
      Harder: "Hug a loaded backpack, or push back fast enough to land on one leg.",
    },
  },
  hinge: {
    name: "Single-leg hinge",
    group: "legs",
    kit: "Backpack",
    how: [
      "Stand on one leg with that knee slightly bent.",
      "Push your hips back and tip forward, as if you're closing a car door with your butt. Your other leg goes " +
      "straight out behind you.",
      "Stop when the back of your thigh feels tight, then push your hips forward to stand up. Do them all, then switch " +
      "legs.",
    ],
    feel: "The back of the thigh you're standing on, and your butt.",
    avoid: "Rounding your back, or turning one hip up toward the ceiling. Keep both hips facing the floor.",
    levels: {
      Easier: "Keep the toes of your back foot on the floor for balance.",
      Standard: "Lift your back foot, and touch a wall if you wobble.",
      Harder: "Hold a loaded backpack in the hand opposite your standing leg.",
    },
  },
  bridge: {
    name: "Glute bridge",
    group: "legs",
    how: [
      "Lie on your back with your knees bent and your feet flat, so your fingertips can almost touch your heels.",
      "Push through your heels and squeeze your butt to lift your hips, until your body is a straight line from your " +
      "shoulders to your knees.",
      "Hold for 2 seconds, then lower slowly.",
    ],
    feel: "Your butt and the backs of your thighs.",
    avoid: "Pushing so high that your lower back arches. Stop at the straight line.",
    levels: {
      Easier: "Use both feet and lift as high as is comfortable.",
      Standard: "Use both feet, then hold the last one for 20 seconds.",
      Harder: "Use one leg at a time and do the full number on each side.",
    },
  },
  hamWalkout: {
    name: "Hamstring walkouts",
    group: "legs",
    how: [
      "Lie on your back with your knees bent, then push through your heels to lift your hips.",
      "Keep your hips up and take small steps away from you on your heels, until your legs are almost straight.",
      "Take small steps back in. That's one.",
    ],
    feel: "The backs of your thighs working hard.",
    avoid: "Letting your hips drop as your feet go out. Take fewer steps and keep them up.",
    levels: {
      Easier: "Take two steps out and two back, and rest your hips on the floor in between.",
      Standard: "Walk out until your legs are almost straight.",
      Harder: "In socks on a smooth floor, slide both heels out and pull them back together.",
    },
  },
  adductor: {
    name: "Inner thigh lift",
    group: "legs",
    kit: "Chair, or a ball",
    how: [
      "Lie on your side with your legs next to a sturdy chair. Prop yourself up on your forearm, with your elbow under " +
      "your shoulder.",
      "Rest your top knee and shin on the seat. Bend your bottom knee and leave it on the floor.",
      "Press your top leg down into the seat until your hips lift and your body is straight. Lower slowly. Do them all, " +
      "then switch sides.",
    ],
    feel: "The inside of your top thigh. It may be sore for a few days the first week.",
    avoid: "Letting your hips sag or roll forward. Keep one hip right above the other.",
    note: "Eggbeater asks a lot of these muscles, so build up slowly.",
    levels: {
      Easier:
        "Lie on your back with your knees bent and a ball or pillow between them. Squeeze it for 3 seconds. Both " +
        "legs work at once, so do one side's number.",
      Standard: "Keep your bottom knee on the floor and push with it a little to help.",
      Harder: "Rest only your ankle on the chair, and lift your bottom leg up to meet the top one.",
    },
  },
  seatedEgg: {
    name: "Seated eggbeater",
    group: "legs",
    kit: "Chair",
    how: [
      "Sit tall on the front edge of a sturdy chair, with your knees wide and your feet off the floor.",
      "Move one foot in a circle: out to the side, around to the front, and in toward your other foot. Pull your toes " +
      "up as it sweeps in.",
      "Do the same with your other foot, half a circle behind. One foot goes out as the other comes in.",
    ],
    feel: "Your hips and thighs working. If your knees hurt, make smaller circles or stop.",
    avoid: "Moving only your feet. The circle starts in your hips, so let them turn.",
    levels: {
      Easier: "Hold the seat and circle one leg at a time. Split the time between them.",
      Standard: "Circle both legs, with your hands sweeping side to side in front of you as if you're in the water.",
      Harder: "Circle both legs with your arms straight up, or hold a ball overhead.",
    },
  },
  wideHold: {
    name: "Wide squat hold",
    group: "legs",
    how: [
      "Stand with your feet about twice as wide as your hips and your toes turned out.",
      "Bend your knees and sink until your thighs are close to level with the floor, or as low as you can hold.",
      "Stay there with your chest up, and keep breathing.",
    ],
    feel: "The fronts and insides of your thighs, and your butt.",
    avoid: "Letting your knees fall inward. Press them out over your toes.",
    note: "This is how you sit in the water in goal or at center.",
    levels: {
      Easier: "Stay higher, with your back against a wall.",
      Standard: "Hold with your hands up, as if you're blocking a pass.",
      Harder: "Hold a backpack at your chest, or pulse up and down an inch.",
    },
  },
  wallSit: {
    name: "Wall sit",
    group: "legs",
    kit: "Wall",
    how: [
      "Stand with your back flat on a wall, then walk your feet out about 2 feet in front of you.",
      "Slide down until your legs are bent as if you're sitting on a chair, with your knees over your ankles.",
      "Hold and keep breathing. To finish, push through your heels and slide back up.",
    ],
    feel: "The fronts of your thighs burning. That's normal here.",
    avoid: "Holding your breath, or pushing down on your thighs with your hands.",
    note: "Skiing is hours of this. So is a long possession at center.",
    levels: {
      Easier: "Stay higher on the wall, and stand up for a few breaths when you need to.",
      Standard: "Hold with your thighs level and your hands off your legs.",
      Harder: "Lift one heel at a time, or hold a loaded backpack at your chest.",
    },
  },
  tuck: {
    name: "Downhill tuck",
    group: "legs",
    how: [
      "Stand with your feet under your hips. Bend your knees and ankles, and hold your fists in front of you as if you " +
      "have ski poles.",
      "Bend lower and lean forward with a flat back, until your chest is close to your thighs.",
      "Come halfway back up, then sink again. Keep your weight in the middle of your feet.",
    ],
    feel: "Your thighs and your butt.",
    avoid: "Standing all the way up, or letting your knees fall inward. Keep them in line with your toes.",
    levels: {
      Easier: "Stay in the higher position and make small bends.",
      Standard: "Take 3 seconds down and 1 second up.",
      Harder: "Stay low and shift your weight from one foot to the other, as if you're linking turns.",
    },
  },
  balance: {
    name: "Balance and reach",
    group: "legs",
    kit: "Wall",
    how: [
      "Stand on one leg with that knee bent a little. Go barefoot if you can, so your foot does the work.",
      "Bend that knee more and reach your other foot out in front of you. Tap the floor lightly and stand back up.",
      "Reach the same foot out to the side, tap and stand back up. Keep going, then switch legs.",
    ],
    feel: "The thigh and hip of the leg you're standing on, and your foot keeping you steady.",
    avoid: "Letting your standing knee fall inward. Keep it over your toes.",
    levels: {
      Easier: "Keep a fingertip on a wall and make small reaches.",
      Standard: "Use no wall, and sit a little deeper on each reach.",
      Harder: "Reach without touching the floor, or close your eyes between reaches.",
    },
  },

  // Push
  pushUp: {
    name: "Push-up",
    group: "push",
    kit: "Counter or chair",
    how: [
      "Put your hands on the floor, a bit wider than your shoulders. Step your feet back until your body is a straight " +
      "line from your head to your heels.",
      "Bend your elbows to lower your chest toward the floor. They point back and out, halfway between your sides and a " +
      "T shape.",
      "Push the floor away until your arms are straight.",
    ],
    feel: "Your chest, the backs of your arms and your stomach.",
    avoid: "Letting your hips sag or stick up. Squeeze your butt, and use an easier version when you lose the line.",
    levels: {
      Easier: "Put your hands on a kitchen counter or a wall.",
      Standard: "Do them on the floor. Go to your knees when your form slips.",
      Harder: "Put your feet on a chair, or take 3 seconds down and pause at the bottom.",
    },
  },
  press: {
    name: "Overhead press",
    group: "push",
    kit: "Band",
    how: [
      "Stand on the middle of the band. Hold an end in each hand at your shoulders, with your palms facing forward.",
      "Squeeze your butt and your stomach, then push your hands straight up until your arms are next to your ears.",
      "Lower your hands slowly back to your shoulders.",
    ],
    feel: "The tops of your shoulders and the backs of your arms.",
    avoid: "Leaning back to get the band up. Use an easier version if you have to lean.",
    note: "If reaching overhead hurts, do shoulder blade push-ups in its place.",
    levels: {
      Easier: "Stand on it with one foot, so it pulls less.",
      Standard: "Stand on the band with both feet under your hips.",
      Harder: "Move your feet wider apart, and take 3 seconds to lower.",
    },
  },

  // Pull and shoulder care
  row: {
    name: "One-arm row",
    group: "pull",
    kit: "Band and a chair",
    how: [
      "Put a foot forward and stand on one end of the band with it. Lean forward with a flat back, and rest the hand on " +
      "that side on a chair.",
      "Hold the band in your other hand, with that arm hanging straight down. Pull your hand up to your hip, with your " +
      "elbow close to your side.",
      "Squeeze your shoulder blade toward your spine, then lower your hand slowly. Do them all, then switch sides.",
    ],
    feel: "The side and the middle of your back.",
    avoid: "Twisting your body to pull higher. Keep your chest facing the floor.",
    levels: {
      Easier: "Hold the band near its end, so it's looser.",
      Standard: "Hold it closer to your foot, until the last 2 are hard. Take 3 seconds to let it back down.",
      Harder: "Use a heavier band or a loaded backpack, and pause for 2 seconds at the top.",
    },
  },
  rotation: {
    name: "Shoulder rotation",
    group: "pull",
    kit: "Band and a towel",
    how: [
      "Close a door and tie the band to its handle. Stand side-on to the door and hold the band in the hand that's " +
      "farther from it.",
      "Bend that elbow like an L and tuck it against your side, with a rolled towel in between. Your hand starts in " +
      "front of your belly.",
      "Keep your elbow on the towel and turn your forearm out, away from your belly, like a gate opening. Take 3 seconds " +
      "to come back. Do them all, then turn around and switch arms.",
    ],
    feel: "The back of your shoulder.",
    avoid: "Turning your whole body, or letting your elbow leave your side. Keep it light and smooth.",
    note: "These muscles slow your arm down after a throw.",
    levels: {
      Easier: "Use a very light band, or none.",
      Standard: "Use a band that feels hard for the last 3.",
      Harder:
        "Face the door. Lift your elbow out to the side at shoulder height, then turn your hand from pointing forward to pointing up.",
    },
  },
  ytw: {
    name: "Y, T and W raises",
    group: "pull",
    kit: "Towel",
    how: [
      "Lie face down with your forehead on a folded towel and your thumbs pointing at the ceiling.",
      "For a Y, reach your arms up past your head and a little apart. Lift them a few inches, then lower them.",
      "For a T, do the same with your arms straight out to the sides.",
      "For a W, bend your elbows and bring them down near your ribs, then lift your arms. Do all of one shape before the " +
      "next.",
    ],
    feel: "Between your shoulder blades and just below them.",
    avoid: "Lifting your head or arching your back to get higher. It's a small lift.",
    levels: {
      Easier: "Do them standing and leaning forward, with no weight.",
      Standard: "Hold each lift for 2 seconds.",
      Harder: "Hold a small can or water bottle in each hand.",
    },
  },
  swimPull: {
    name: "Straight-arm pulldown",
    group: "pull",
    kit: "Band and a door",
    how: [
      "Pick a door that opens away from you, so pulling holds it shut. Tie a knot in the middle of the band, put the knot " +
      "over the top of the door and close it. Tug to check it holds.",
      "Hold an end in each hand and step back until your arms are straight out in front of you.",
      "Keep your arms straight and pull your hands down to your thighs, like the pull of a freestyle stroke. Let them " +
      "come back up slowly.",
    ],
    feel: "The sides of your back, below your armpits.",
    avoid: "Rocking your body to pull harder. Stand still and let your arms do it.",
    levels: {
      Easier: "Stand closer to the door so the band is lighter.",
      Standard: "Lean forward a little and pull all the way to your thighs.",
      Harder: "Pull with one arm at a time, and keep your hips facing the door.",
    },
  },

  // Core
  deadBug: {
    name: "Dead bug",
    group: "core",
    how: [
      "Lie on your back. Point your arms at the ceiling and lift your legs, with your knees bent right above your hips.",
      "Press your lower back into the floor and keep it there the whole time.",
      "Slowly lower one arm past your head as you straighten the opposite leg, until both are just above the floor. Come " +
      "back and switch.",
    ],
    feel: "Your stomach muscles holding you still.",
    avoid: "Letting your lower back lift off the floor. If it does, don't lower your leg as far.",
    levels: {
      Easier: "Move only your legs, and tap one heel on the floor at a time.",
      Standard: "Straighten your leg as it goes down, and breathe out.",
      Harder: "Press a ball between your hand and the opposite knee while the other arm and leg move.",
    },
  },
  sidePlank: {
    name: "Side plank",
    group: "core",
    how: [
      "Lie on your side with your legs straight and one foot on top of the other. Put your elbow on the floor right " +
      "under your shoulder.",
      "Push your forearm into the floor and lift your hips, until your body is a straight line from your head to your " +
      "feet.",
      "Hold and keep breathing. Then lower your hips and switch sides.",
    ],
    feel: "The side of your waist that's closer to the floor.",
    avoid: "Letting your hips sag or roll back. Push them up and forward.",
    levels: {
      Easier: "Bend your knees and keep them on the floor.",
      Standard: "Hold with straight legs and your feet stacked.",
      Harder: "Lift your top leg, or reach your top arm under your body and back up.",
    },
  },
  bearTaps: {
    name: "Bear shoulder taps",
    group: "core",
    how: [
      "Get on your hands and knees, with your hands under your shoulders and your toes tucked under.",
      "Lift your knees an inch or two off the floor and keep them there.",
      "Lift one hand to tap your opposite shoulder. Put it down and tap with the other hand.",
    ],
    feel: "Your stomach, your shoulders and the fronts of your thighs.",
    avoid: "Letting your hips rock from side to side. Put your feet wider apart and tap more slowly.",
    levels: {
      Easier: "Keep your knees on the floor.",
      Standard: "Keep your knees off the floor the whole time.",
      Harder: "Do the taps in a plank, which is the top of a push-up.",
    },
  },
  hollow: {
    name: "Hollow hold",
    group: "core",
    how: [
      "Lie on your back with your legs straight and your arms by your sides.",
      "Press your lower back into the floor, so nobody could slide a hand under it.",
      "Lift your head, shoulders and legs a few inches and hold. Keep breathing.",
    ],
    feel: "The whole front of your stomach.",
    avoid: "Letting your lower back come off the floor. Lift your legs higher, or bend your knees.",
    levels: {
      Easier: "Bend your knees and hold your arms by your sides.",
      Standard: "Straighten your legs and keep your arms by your sides.",
      Harder: "Reach your arms overhead and rock gently.",
    },
  },
  chop: {
    name: "Kneeling throw turn",
    group: "core",
    kit: "Band",
    how: [
      "Close a door and tie the band to its handle. Kneel side-on to the door, with the knee nearer to it on the floor " +
      "and your other foot in front of you.",
      "Hold the band with both hands in front of your chest, turned toward the door.",
      "Turn your hips and then your chest away from the door. Your hands stay in front of your chest. Come back slowly, " +
      "do them all, then face the other way.",
    ],
    feel: "The sides of your waist, and the butt of the leg you're kneeling on.",
    avoid: "Pulling with your arms. They only hold the band while the rest of you turns.",
    note: "A hard shot starts with this turn, and your arm finishes it.",
    levels: {
      Easier: "Keep your elbows bent and your hands close to your chest.",
      Standard: "Hold your arms out straight.",
      Harder: "Turn as fast as you can, then take 3 seconds to come back.",
    },
  },

  // Power and conditioning
  squatJump: {
    name: "Squat jump",
    group: "power",
    how: [
      "Stand with your feet under your hips. Dip into a quick squat and swing your arms back.",
      "Swing your arms up and jump as high as you can.",
      "Land softly with your knees bent. Stand up and get set before the next one.",
    ],
    feel: "Your thighs and calves pushing hard.",
    avoid: "Landing on straight legs. If you can hear a thud, bend your knees more.",
    note: "Rest a full minute between sets. How high you jump matters more than how many you do.",
    levels: {
      Easier: "Stand up from a chair as fast as you can, without leaving the floor.",
      Standard: "Swing your arms and jump.",
      Harder: "Jump with a ball in both hands, as if you're blocking a shot.",
    },
  },
  skater: {
    name: "Skater jumps",
    group: "power",
    how: [
      "Stand on one leg with that knee bent a little.",
      "Push off and jump sideways. Land on your other leg, with your free foot off the floor behind you.",
      "Hold still for a second, then jump back the other way.",
    ],
    feel: "The thigh and the outside of the hip you land on.",
    avoid: "Letting your knee fall inward as you land. Make smaller jumps until you can land and stay still.",
    levels: {
      Easier: "Take a big, quick step sideways and balance.",
      Standard: "Jump sideways and hold each landing.",
      Harder: "Jump farther and rebound straight away, holding only the last landing.",
    },
  },
  fastPushUp: {
    name: "Fast push-up",
    group: "power",
    kit: "Counter or chair",
    how: [
      "Get into the top of a push-up: hands a bit wider than your shoulders, and your body in a straight line.",
      "Lower your chest slowly.",
      "Push up as fast as you can. Take a breath before the next one.",
    ],
    feel: "Your chest and the backs of your arms.",
    avoid: "Carrying on when you slow down. Stop there, even if you have some left.",
    note: "Rest a full minute between sets.",
    levels: {
      Easier: "Put your hands on a kitchen counter.",
      Standard: "Do them on the floor or from your knees, and push up fast.",
      Harder: "Push hard enough for your hands to leave the floor.",
    },
  },
  sprawl: {
    name: "Sprawl and go",
    group: "power",
    how: [
      "Lie face down with your hands on the floor next to your chest.",
      "Push up and bring your feet in under you, as fast as you can.",
      "Stand up and run 3 quick steps in place with your hands high.",
      "Put your hands down, step your feet back and lower yourself to the floor again.",
    ],
    feel: "Your heart beating fast and your whole body working.",
    avoid: "Dropping to the floor. Get up fast, but go down with control.",
    note: "It's the same burst as leaving on a counterattack.",
    levels: {
      Easier: "Start with your hands on a chair and step back into a plank, which is the top of a push-up.",
      Standard: "Start on the floor and step up.",
      Harder: "Start on the floor, jump your feet in and finish with a jump.",
    },
  },
  intervals: {
    name: "Counterattack intervals",
    group: "power",
    how: [
      "Pick one: run in place with high knees, use a bike or stairs, or do mountain climbers. For those, start at the " +
      "top of a push-up and run your knees toward your chest.",
      "Go hard for the work time, then move easily for the rest time. That's one round.",
      "To time it, set the timer to Repeat.",
    ],
    feel: "Your heart beating fast. You get your breath back a little in each rest.",
    avoid: "Starting too fast. Your last round should be as quick as your first.",
    levels: {
      Easier: "March fast or step on and off a stair. You should be able to say a short sentence.",
      Standard: "Go hard enough that you can only say a word or two.",
      Harder: "Go close to all out, and change the exercise every 2 rounds.",
    },
  },
  run: {
    name: "Run in place",
    group: "power",
    how: [
      "Stand tall with your elbows bent.",
      "Run on the spot with quick, light steps, and land on the front of each foot.",
      "Swing your arms as you go, the opposite arm with each knee.",
    ],
    feel: "Your heart beating faster and your legs getting warm.",
    avoid: "Stomping. If your feet are loud, take smaller steps.",
    levels: {
      Easier: "March fast, with no jump.",
      Standard: "Jog, lifting your knees halfway to your hips.",
      Harder: "Drive your knees to hip height as fast as you can.",
    },
  },
  jacks: {
    name: "Jumping jacks",
    group: "power",
    how: [
      "Stand with your feet together and your arms by your sides.",
      "Jump your feet out wide as you swing your arms out and up over your head.",
      "Jump back to where you started. That's one.",
    ],
    feel: "Your heart beating faster, and your calves and shoulders working.",
    avoid: "Landing with stiff legs. Keep your knees soft and your feet light.",
    levels: {
      Easier: "Step out to one side at a time, with no jump.",
      Standard: "Jump out and in at a steady pace.",
      Harder: "Squat down each time your feet land wide.",
    },
  },
  climbers: {
    name: "Mountain climbers",
    group: "power",
    how: [
      "Put your hands on the floor under your shoulders and step your feet back, so you're at the top of a push-up.",
      "Bring one knee toward your chest.",
      "Switch legs with a quick hop, and keep switching, as if you're running with your hands on the floor.",
    ],
    feel: "Your stomach and shoulders holding you up, and your heart beating fast.",
    avoid: "Bouncing your hips up and down. Keep them as level as you can.",
    levels: {
      Easier: "Put your hands on a chair or counter and step your feet in slowly.",
      Standard: "Keep a steady running pace.",
      Harder: "Go as fast as you can with your hips still.",
    },
  },
  sideHops: {
    name: "Side-to-side hops",
    group: "power",
    how: [
      "Stand next to a line on the floor with your feet close together and your knees bent.",
      "Hop sideways over the line and land softly on both feet.",
      "Hop back again. Your chest faces forward the whole time.",
    ],
    feel: "Your calves and thighs.",
    avoid: "Landing on straight legs. Bend your knees, and stop when your landings get loud.",
    levels: {
      Easier: "Step from side to side quickly, with no jump.",
      Standard: "Hop over the line and land in control each time.",
      Harder: "Hop over a rolled towel and go again straight away.",
    },
  },

  // Ball work
  ballFingers: {
    name: "Fingertip control",
    group: "ball",
    kit: "Ball",
    how: [
      "Stand and hold the ball in one hand, with your arm out in front of you and your palm facing down.",
      "Open your fingers to let the ball go, then catch it from above before it drops far.",
      "Roll your hand under the ball and lift it over your head. Bring it back down and start again.",
    ],
    feel: "Your fingers and your forearm.",
    avoid: "Pressing the ball into your palm. Spread your fingers and hold it with those.",
    note: "Wet the ball if you can, so it feels like the pool.",
    levels: {
      Easier: "Use both hands to steady the ball, and pass it slowly from one to the other.",
      Standard: "Use one hand, and switch hands halfway.",
      Harder: "Do it with your eyes closed, or kneeling on a pillow.",
    },
  },
  ballBack: {
    name: "Lying throws",
    group: "ball",
    kit: "Ball",
    how: [
      "Lie on your back with your knees bent. Rest one elbow on the floor next to you and hold the ball up in that hand.",
      "Flick your wrist and fingers to throw the ball straight up, so it spins backward.",
      "Catch it, bring your wrist back and go again.",
    ],
    feel: "Your wrist, your fingers and your forearm.",
    avoid: "Pushing the ball with your whole arm. If it lands off to one side, your fingers didn't finish straight.",
    levels: {
      Easier: "Throw it a foot or two up and catch with both hands.",
      Standard: "Throw it higher and catch with the same hand.",
      Harder: "Throw with one hand and catch with the other.",
    },
  },
  ballWall: {
    name: "Wall passes",
    group: "ball",
    kit: "Ball and an outside wall",
    how: [
      "Stand 8 to 10 feet from a solid wall, side-on, with the arm you throw with farther from it.",
      "Hold the ball up behind your head, with your elbow as high as your shoulder.",
      "Turn your hips and then your chest to the wall, and throw at a spot as high as your head. Aim for half speed.",
      "Catch the ball in one hand as it comes back, and let your hand move back with it.",
    ],
    feel: "Your hips and stomach starting the throw. If your shoulder aches, stop for the day.",
    avoid: "Letting your elbow drop below your shoulder.",
    levels: {
      Easier: "Stand closer, and let the ball bounce once.",
      Standard: "Catch and throw with one hand, no bounce.",
      Harder: "Kneel, and get the ball away within a second of catching it.",
    },
  },
  ballFakes: {
    name: "Fakes",
    group: "ball",
    kit: "Ball",
    how: [
      "Kneel tall on both knees. Hold the ball up behind your head, with your elbow as high as your shoulder.",
      "Start to throw, turning your hips and chest, then stop before the ball leaves your hand.",
      "Bring the ball back up. Do 2 or 3 of these fakes, then hold the ball still for a second.",
    ],
    feel: "Your fingers holding on, and your stomach stopping the turn.",
    avoid: "Moving only your arm. A goalie watches your shoulders, so turn those too.",
    levels: {
      Easier: "Hold the ball with your other hand between fakes.",
      Standard: "Keep the ball in one hand and change your rhythm.",
      Harder: "Do them from a wide squat hold.",
    },
  },

  cornerReach: {
    name: "Corner reaches",
    group: "ball",
    how: [
      "Stand with your feet wide, your knees bent and your hands up in front of you, as if you're in goal.",
      "Step wide to one side and reach both hands to where the top corner of the goal would be.",
      "Push back to the middle and get set, then go the other way.",
    ],
    feel: "Your legs pushing you across, and your sides stretching.",
    avoid: "Standing up tall before you go. Stay low, and push off your far leg.",
    levels: {
      Easier: "Take small steps and reach to shoulder height.",
      Standard: "Step wide and reach high.",
      Harder: "Have someone point to a corner, or call it out loud at random as you go.",
    },
  },
  wallBlock: {
    name: "Wall blocks",
    group: "ball",
    kit: "Ball and an outside wall",
    how: [
      "Stand about 6 feet from a solid wall, with your knees bent and the ball in both hands.",
      "Push the ball at the wall, then hold up both palms.",
      "Stop the ball when it comes back and let it drop in front of you, as you would on a save.",
    ],
    feel: "Your legs keeping you low, and your hands staying firm.",
    avoid: "Swinging at the ball. Keep your palms still and let it come to you.",
    levels: {
      Easier: "Stand farther back and throw gently.",
      Standard: "Aim a little to each side so you have to move.",
      Harder: "Stand closer and block with one hand, switching sides.",
    },
  },

  // Mobility: moving the whole time, so it's also good before practice
  armCircles: {
    name: "Big arm circles",
    group: "mobility",
    how: [
      "Stand tall with your arms hanging down.",
      "Lift both arms forward and up until they're next to your ears.",
      "Open them out to the sides and bring them back down. Go around slowly, then change direction halfway.",
    ],
    feel: "Your shoulders getting warm. Nothing should pinch.",
    avoid: "Arching your back to get your arms up. Make smaller circles.",
    levels: {
      Easier: "Circle one arm at a time.",
      Standard: "Circle both arms, as big as is comfortable.",
      Harder: "Go slower, and take 5 seconds for each circle.",
    },
  },
  twists: {
    name: "Standing twists",
    group: "mobility",
    how: [
      "Stand with your feet wider than your hips and your arms loose.",
      "Turn your hips and chest to one side and let your arms swing around with you. Let your other heel lift.",
      "Turn to the other side. Keep going at an easy pace.",
    ],
    feel: "Your back and waist loosening up. A throw starts with this same turn.",
    avoid: "Keeping your back foot flat, which twists your knee. Let that heel come up.",
    levels: {
      Easier: "Cross your arms over your chest and make small turns.",
      Standard: "Let your arms swing.",
      Harder: "Hold your arms out like a T.",
    },
  },
  rollDown: {
    name: "Roll down and up",
    group: "mobility",
    how: [
      "Stand with your feet under your hips and reach both arms up.",
      "Bend your knees a little and fold forward from your hips. Let your head and arms hang for 2 breaths.",
      "Roll up slowly, with your head coming up last, and reach for the ceiling again.",
    ],
    feel: "The backs of your thighs and your lower back.",
    avoid: "Locking your knees, or bouncing to reach the floor. It doesn't matter how far down you get.",
    levels: {
      Easier: "Rest your hands on your thighs or a chair on the way down.",
      Standard: "Let your head hang, and roll up slowly.",
      Harder: "Straighten your legs a little more on each fold.",
    },
  },
  legSwing: {
    name: "Leg swings",
    group: "mobility",
    kit: "Wall",
    how: [
      "Stand beside a wall with one hand on it.",
      "Swing the leg that's farther from the wall forward, about as high as your other knee.",
      "Let it swing back behind you. Keep it going like a pendulum, then turn around and switch legs.",
    ],
    feel: "The front and back of your hip loosening up.",
    avoid: "Kicking as high as you can. Your chest should stay still.",
    levels: {
      Easier: "Make small swings, with your foot just off the floor.",
      Standard: "Swing a little higher each time.",
      Harder: "Face the wall and swing your leg side to side in front of you.",
    },
  },
  hipCircle: {
    name: "Kneeling hip circles",
    group: "mobility",
    how: [
      "Get on your hands and knees, with your hands under your shoulders.",
      "Lift one knee off the floor and out to the side.",
      "Circle it back behind you and down to the floor. Do half your circles this way and half the other way, then " +
      "switch legs.",
    ],
    feel: "Deep in your hip and in your butt.",
    avoid: "Leaning your whole body to the other side. Make a smaller circle and keep your back still.",
    note: "Eggbeater is this circle, over and over.",
    levels: {
      Easier: "Put a pillow under your knee and lift the other one just a few inches.",
      Standard: "Draw the biggest circle you can without moving your back.",
      Harder: "Take 10 seconds for each circle.",
    },
  },
  lungeReach: {
    name: "Lunge and reach up",
    group: "mobility",
    how: [
      "Get into the top of a push-up. Step one foot forward and put it down just outside your hand.",
      "Let your hips sink, and keep your back leg long.",
      "Lift the hand that's next to your front foot and reach it to the ceiling. Look up at it.",
      "Put it back down and go again, then switch sides.",
    ],
    feel: "The front of your back hip, and across your chest as you turn.",
    avoid: "Letting your hips turn too. Keep them low and turn from your ribs.",
    levels: {
      Easier: "Rest your back knee on the floor.",
      Standard: "Keep your back knee up and your leg long.",
      Harder: "Before you reach up, lower that elbow toward the floor beside your foot.",
    },
  },
  ankleRock: {
    name: "Knee-to-wall ankle rocks",
    group: "mobility",
    kit: "Wall",
    how: [
      "Kneel on one knee facing a wall. Put your front foot flat, with your toes a few inches from the wall.",
      "Keep that heel down and move your front knee forward over your toes until it touches the wall.",
      "Come back and go again, then switch legs.",
    ],
    feel: "The back of your ankle and the bottom of your calf.",
    avoid: "Letting your heel lift. Move your foot closer to the wall.",
    levels: {
      Easier: "Move your toes closer to the wall.",
      Standard: "Start about 3 inches away.",
      Harder: "Move your foot back an inch each time you can still touch.",
    },
  },
  ankleCircles: {
    name: "Ankle circles",
    group: "mobility",
    kit: "Chair",
    how: [
      "Sit on a chair or bench and lift one foot off the floor.",
      "Draw a big, slow circle with your toes. Only your foot moves.",
      "Change direction halfway, then switch feet.",
    ],
    feel: "All the way around your ankle. Clicking is fine if it doesn't hurt.",
    avoid: "Moving your whole leg. Hold your shin with both hands if it helps.",
    note: "In eggbeater, your feet turn out on every kick to push the water down.",
    levels: {
      Easier: "Just point your toes and pull them back up.",
      Standard: "Make the circle as big as you can.",
      Harder: "Write the alphabet with your toes.",
    },
  },
  pedalDog: {
    name: "Down dog heel presses",
    group: "mobility",
    how: [
      "Start on your hands and knees. Tuck your toes under and lift your hips up and back, so you make an upside-down V.",
      "Bend one knee and press your other heel toward the floor.",
      "Switch, and keep switching slowly.",
    ],
    feel: "Your calf on the straight side, and your shoulders and back getting longer.",
    avoid: "Rounding your back to get your heels down. Bend both knees more and lift your hips.",
    levels: {
      Easier: "Put your hands on a chair seat or a wall.",
      Standard: "Hold each side for one breath.",
      Harder: "Hold each side for three breaths.",
    },
  },
  passOver: {
    name: "Towel pass-over",
    group: "mobility",
    kit: "Towel",
    how: [
      "Hold a long towel in front of you with your hands much wider than your shoulders.",
      "Keep your arms straight and lift it slowly up and over your head.",
      "Bring it down behind you as far as is comfortable, then come back the same way.",
    ],
    feel: "Your chest and the fronts of your shoulders opening.",
    avoid: "Going on if anything pinches. Hold the towel wider, or stop above your head.",
    levels: {
      Easier: "Only go as far as straight up, then come back.",
      Standard: "Go all the way over with your hands very wide.",
      Harder: "Move your hands in an inch.",
    },
  },
  foursTurn: {
    name: "Elbow to the ceiling",
    group: "mobility",
    how: [
      "Get on your hands and knees. Put one hand behind your head.",
      "Turn that elbow down toward your other arm.",
      "Then turn the other way and point it at the ceiling. Follow it with your eyes.",
      "Keep going slowly, then switch arms.",
    ],
    feel: "The middle of your back, between your shoulder blades.",
    avoid: "Swinging your hips to the side. Keep them over your knees.",
    note: "The farther your upper back turns, the less your shoulder has to do in a throw.",
    levels: {
      Easier: "Rest your hand on your shoulder and not behind your head.",
      Standard: "Take a full breath out as you turn up.",
      Harder: "Sit your hips back on your heels and turn from there.",
    },
  },
  // Stretches
  hipFlexor: {
    name: "Kneeling hip stretch",
    group: "stretch",
    how: [
      "Kneel on one knee, with your other foot flat on the floor in front of you.",
      "Squeeze your butt and tuck your tailbone under you.",
      "Move your hips forward a few inches and reach up with the arm on the side of your back knee. Hold and breathe, " +
      "then switch sides.",
    ],
    feel: "The front of the hip on the side you're kneeling on.",
    avoid: "Arching your lower back. Tuck your tailbone again and move less far forward.",
    levels: {
      Easier: "Put a pillow under your knee and hold a chair.",
      Standard: "Raise the arm on the side of your back knee.",
      Harder: "Lean away from the back leg as you reach up.",
    },
  },
  rockBack: {
    name: "Inner thigh rock-back",
    group: "stretch",
    how: [
      "Get on your hands and knees. Stretch one leg straight out to the side, level with your other knee, with that foot " +
      "flat on the floor.",
      "Keep your back flat and slide your hips back toward your heel.",
      "Rock forward again. Keep going slowly, then switch sides.",
    ],
    feel: "A stretch along the inner thigh of your straight leg.",
    avoid: "Rounding your back or bending your straight leg. Rock back less far.",
    levels: {
      Easier: "Make small rocks, with a pillow under your knee.",
      Standard: "Rock back until you feel your inner thigh, and keep your back flat.",
      Harder: "Hold the back position for 3 breaths on the last one.",
    },
  },
  crossBody: {
    name: "Cross-body shoulder stretch",
    group: "stretch",
    how: [
      "Stand or sit tall, and bring one arm straight across your chest.",
      "Put your other hand just above that elbow and pull your arm gently toward you.",
      "Hold and breathe, then switch arms.",
    ],
    feel: "The back of your shoulder. Throwing makes that spot tight.",
    avoid: "Letting your shoulder creep up to your ear. Keep it low.",
    levels: {
      Easier: "Pull gently, with your elbow below shoulder height.",
      Standard: "Keep your shoulder down, away from your ear.",
      Harder: "Lie on that side so the floor holds your shoulder blade still.",
    },
  },
  doorway: {
    name: "Doorway chest stretch",
    group: "stretch",
    kit: "Doorway",
    how: [
      "Stand in a doorway, or beside a post or the edge of a wall. Bend one elbow like an L and put that forearm on the " +
      "frame, with your elbow just below your shoulder.",
      "Step through with your opposite foot until your chest opens.",
      "Hold and breathe, then switch arms.",
    ],
    feel: "A stretch across the front of your chest.",
    avoid: "Going until the front of your shoulder pinches. Take a smaller step.",
    levels: {
      Easier: "Take a smaller step.",
      Standard: "Breathe slowly and step a little farther on each breath out.",
      Harder: "Turn your chest away from your arm.",
    },
  },
  neckSide: {
    name: "Neck side stretch",
    group: "stretch",
    how: [
      "Stand or sit tall, with your arms hanging down.",
      "Keep looking straight ahead and let one ear sink toward your shoulder.",
      "Reach your other hand toward the floor. Hold and breathe, then switch sides.",
    ],
    feel: "The side of your neck and the top of your shoulder.",
    avoid: "Lifting your shoulder to meet your ear. Let it drop.",
    levels: {
      Easier: "Let your head go only a little way over.",
      Standard: "Reach your other hand toward the floor.",
      Harder: "Rest a hand on your head and let its weight do the work. Don't pull.",
    },
  },
  backReach: {
    name: "Reach down your back",
    group: "stretch",
    how: [
      "Stand or sit tall and lift one arm straight up beside your ear.",
      "Bend that elbow, so your hand drops behind your neck and reaches down your back.",
      "Point your elbow at the ceiling. Hold and breathe, then switch arms.",
    ],
    feel: "The back of your upper arm and the side of your back.",
    avoid: "Arching your back or pushing your head forward. Keep your ribs down.",
    levels: {
      Easier: "Rest your hand on the back of your shoulder.",
      Standard: "Point your elbow at the ceiling.",
      Harder: "Use your other hand to ease your elbow back a little.",
    },
  },
  sideReach: {
    name: "Standing side stretch",
    group: "stretch",
    how: [
      "Stand with your feet as wide as your hips and your hands on your hips.",
      "Reach one arm up and over your head.",
      "Lean away from that arm, so your side gets long. Hold and breathe, then switch sides.",
    ],
    feel: "All down your side, from your armpit to your hip.",
    avoid: "Leaning forward or back. Pretend you're between two walls.",
    levels: {
      Easier: "Do it sitting on a chair or bench.",
      Standard: "Keep both feet flat as you lean.",
      Harder: "Before you lean, cross the foot on your stretching side behind the other one.",
    },
  },
  wrists: {
    name: "Wrist and forearm stretch",
    group: "stretch",
    how: [
      "Hold one arm out in front of you, with your fingers up and your palm facing away, like a stop sign.",
      "With your other hand, pull those fingers gently back toward you for a few breaths.",
      "Turn your fingers down and press the back of that hand gently toward you for a few breaths. Switch arms.",
    ],
    feel: "The inside of your forearm, then the top of it. Gripping the ball makes both tight.",
    avoid: "Pulling hard. A light pull is enough.",
    levels: {
      Easier: "Bend your elbow more.",
      Standard: "Bend your elbow a little.",
      Harder: "Keep your elbow straight.",
    },
  },
  standQuad: {
    name: "Standing thigh stretch",
    group: "stretch",
    kit: "Wall",
    how: [
      "Stand facing a wall, with one hand flat on it.",
      "Bend one knee and hold that foot behind you, with the hand on the same side.",
      "Keep your knees side by side and push your hips forward a little. Hold and breathe, then switch legs.",
    ],
    feel: "The front of your thigh.",
    avoid: "Arching your back, or letting your knee swing out to the side.",
    levels: {
      Easier: "Lie on your side and do it there, so you don't have to balance.",
      Standard: "Keep your knees side by side.",
      Harder: "Tuck your tailbone under you while you hold.",
    },
  },
  calfWall: {
    name: "Calf stretch",
    group: "stretch",
    kit: "Wall",
    how: [
      "Stand facing a wall, with both hands on it.",
      "Take a big step back with one foot. Keep that leg straight, that heel on the floor and those toes pointing at the " +
      "wall.",
      "Bend your front knee and lean in. Hold and breathe, then switch legs.",
    ],
    feel: "The back of your lower leg, on the side you stepped back with.",
    avoid: "Letting your back heel lift. Take a smaller step if it does.",
    levels: {
      Easier: "Take a smaller step back.",
      Standard: "Keep your back knee straight.",
      Harder: "Bend your back knee a little for the second half, to stretch lower down.",
    },
  },
  seatFour: {
    name: "Seated hip stretch",
    group: "stretch",
    kit: "Chair",
    how: [
      "Sit on a chair or bench, with both feet flat on the floor.",
      "Rest one ankle on your other knee and let that leg fall open.",
      "Keep your back long and lean forward a little. Hold and breathe, then switch legs.",
    ],
    feel: "Deep in your butt, on the side of the leg you lifted.",
    avoid: "Pushing down on your knee. If your knee hurts, put that foot back on the floor.",
    levels: {
      Easier: "Sit up tall instead of leaning.",
      Standard: "Lean forward with a long back.",
      Harder: "Lean a little farther on each breath out.",
    },
  },
  seatHam: {
    name: "Seated hamstring stretch",
    group: "stretch",
    kit: "Chair",
    how: [
      "Sit near the front of a chair or bench, with one foot flat on the floor.",
      "Stretch your other leg out in front of you, with that heel on the floor and those toes up.",
      "Keep your back long and lean forward from your hips. Hold and breathe, then switch legs.",
    ],
    feel: "The back of your thigh.",
    avoid: "Rounding your back to get closer to your toes. You don't need to touch them.",
    levels: {
      Easier: "Bend your straight leg a little.",
      Standard: "Rest your hands on your thighs.",
      Harder: "Pull your toes toward you.",
    },
  },
  butterfly: {
    name: "Butterfly",
    group: "stretch",
    how: [
      "Sit on the floor with the soles of your feet together and your knees out to the sides.",
      "Hold your ankles and sit up tall.",
      "Let your knees get heavy and lean forward a little. Hold and breathe.",
    ],
    feel: "Your inner thighs, the muscles that pull your legs in when you eggbeater.",
    avoid: "Bouncing your knees or pushing them down.",
    levels: {
      Easier: "Sit on a folded towel and slide your feet farther away from you.",
      Standard: "Let your knees drop on their own.",
      Harder: "Lean farther forward, with a long back.",
    },
  },
  figureFour: {
    name: "Lying figure four",
    group: "stretch",
    how: [
      "Lie on your back, with your knees bent and your feet flat on the floor.",
      "Rest one ankle on your other knee, so your legs make a 4.",
      "Put one hand behind the thigh of your bottom leg and the other on your top knee. Pull that leg gently toward " +
      "you. Hold and breathe, then switch legs.",
    ],
    feel: "Deep in your butt, on the side of the leg on top.",
    avoid: "Lifting your head to reach your leg. Loop a towel behind your thigh instead.",
    levels: {
      Easier: "Leave your bottom foot on the floor.",
      Standard: "Keep your head and shoulders on the floor.",
      Harder: "Use your elbow to ease your top knee away from you.",
    },
  },
  threadNeedle: {
    name: "Thread the needle",
    group: "stretch",
    how: [
      "Get on your hands and knees.",
      "Slide one arm along the floor under your chest, with that palm up, until that shoulder and the side of your head " +
      "rest on the floor.",
      "Breathe into your upper back. Come up slowly, then switch sides.",
    ],
    feel: "Between your shoulder blades, and behind the shoulder that's on the floor.",
    avoid: "Putting your weight on your neck. Press your other hand into the floor to hold you up.",
    levels: {
      Easier: "Rest your head on a pillow.",
      Standard: "Keep your hips over your knees.",
      Harder: "Reach your top arm up to the ceiling.",
    },
  },
  catCow: {
    name: "Cat-cow",
    group: "stretch",
    how: [
      "Get on your hands and knees, with your back flat.",
      "Breathe out, round your back up toward the ceiling and let your head hang.",
      "Breathe in, let your belly sink toward the floor and look a little forward. Go back and forth slowly.",
    ],
    feel: "Your whole back, from your neck to your tailbone.",
    avoid: "Rushing. Take a full breath for each move.",
    levels: {
      Easier: "Do it sitting on a chair, with your hands on your knees.",
      Standard: "Move with your breathing.",
      Harder: "Stop for a full breath at each end.",
    },
  },
  sphinx: {
    name: "Sphinx",
    group: "stretch",
    how: [
      "Lie face down, with your elbows bent and your forearms flat on the floor in front of you.",
      "Bring your elbows under your shoulders and lift your chest.",
      "Keep your hips on the floor and your neck long. Hold and breathe.",
    ],
    feel: "The front of your belly, and a gentle bend in your lower back.",
    avoid: "Pinching your lower back. Slide your elbows forward until it stops.",
    levels: {
      Easier: "Keep your elbows farther forward, so you lift less.",
      Standard: "Press your forearms into the floor.",
      Harder: "Pull your chest forward between your arms.",
    },
  },
  lyingTwist: {
    name: "Lying twist",
    group: "stretch",
    how: [
      "Lie on your back, with your knees bent and your arms out to the sides.",
      "Let both knees fall slowly to one side.",
      "Turn your head the other way and keep both shoulders on the floor. Hold and breathe, then switch sides.",
    ],
    feel: "Your lower back, the side of your hip and across your chest.",
    avoid: "Forcing your knees down. Rest them on a pillow.",
    levels: {
      Easier: "Put a pillow under your knees.",
      Standard: "Keep both shoulders on the floor.",
      Harder: "Straighten your top leg.",
    },
  },
  hamStrap: {
    name: "Lying hamstring stretch",
    group: "stretch",
    kit: "Towel",
    how: [
      "Lie on your back and loop a towel around one foot.",
      "Straighten that leg up toward the ceiling.",
      "Pull gently on the towel. Hold and breathe, then switch legs.",
    ],
    feel: "The back of your thigh and maybe your calf.",
    avoid: "Locking your knee. Keep a small bend in it.",
    levels: {
      Easier: "Keep that knee bent.",
      Standard: "Keep your other foot flat on the floor.",
      Harder: "Straighten your other leg along the floor.",
    },
  },
  latReach: {
    name: "Kneeling chair reach",
    group: "stretch",
    kit: "Chair",
    how: [
      "Kneel on the floor facing a chair and put your hands on the seat.",
      "Move your knees back until your arms are straight and your hips are over your knees.",
      "Let your chest sink between your arms. Hold and breathe.",
    ],
    feel: "Your armpits and the sides of your back, the muscles that pull you through the water.",
    avoid: "Letting your belly sag. Tighten it a little.",
    levels: {
      Easier: "Stand up and use a counter instead.",
      Standard: "Keep your neck in line with your back.",
      Harder: "Turn your palms up.",
    },
  },
  frog: {
    name: "Frog rock-back",
    group: "stretch",
    how: [
      "Get on your hands and knees, then move your knees apart as wide as is comfortable.",
      "Turn your feet out, so the insides of your feet rest on the floor.",
      "Rock your hips slowly back toward your heels, then forward again.",
    ],
    feel: "Your inner thighs and deep in your hips. Your legs open this way in eggbeater.",
    avoid: "Going too wide. If your knees or hips pinch, bring your knees closer.",
    levels: {
      Easier: "Keep your knees closer together, on a folded towel.",
      Standard: "Rock back only until your inner thighs stretch.",
      Harder: "Come down onto your forearms.",
    },
  },
  happyBaby: {
    name: "Happy baby",
    group: "stretch",
    how: [
      "Lie on your back and bring your knees toward your armpits.",
      "Point the soles of your feet at the ceiling and hold the outsides of your feet.",
      "Pull your knees gently toward the floor. Rock from side to side if that feels good.",
    ],
    feel: "Your hips, your inner thighs and your lower back.",
    avoid: "Lifting your head or curling your tailbone up. Hold your shins instead of your feet.",
    levels: {
      Easier: "Hold the backs of your thighs.",
      Standard: "Hold the outsides of your feet.",
      Harder: "Straighten your legs a little.",
    },
  },
  legsUp: {
    name: "Legs up the wall",
    group: "stretch",
    kit: "Wall",
    how: [
      "Sit sideways against a wall, then lie back and swing your legs up it.",
      "Rest your arms out to your sides.",
      "Close your eyes and breathe slowly, with each breath out longer than the breath in.",
    ],
    feel: "Your legs getting lighter, and maybe a gentle stretch behind your thighs.",
    avoid: "Pushing your butt all the way to the wall. A few inches away is fine.",
    levels: {
      Easier: "Rest your calves on a chair seat instead.",
      Standard: "Let your legs be heavy.",
      Harder: "Let your legs fall open to the sides.",
    },
  },
  child: {
    name: "Child's pose reach",
    group: "stretch",
    how: [
      "Get on your hands and knees, then sit your hips back toward your heels.",
      "Stretch your arms along the floor in front of you and let your head rest.",
      "Walk both hands to one side and breathe, then walk them to the other side.",
    ],
    feel: "A stretch down each side of your back.",
    avoid: "Forcing your hips down. If your knees hurt, put a pillow between your heels and your butt.",
    levels: {
      Easier: "Rest your arms on a chair seat.",
      Standard: "Breathe into the side you're stretching.",
      Harder: "Turn your palms up and press the backs of your hands down.",
    },
  },
  chinTuck: {
    name: "Chin tuck",
    group: "stretch",
    how: [
      "Sit or stand tall and look straight ahead.",
      "Slide your head straight back, as if you're giving yourself a double chin. Your eyes stay level.",
      "Hold for a few breaths, let go, and do it again.",
    ],
    feel: "The back of your neck getting longer.",
    avoid: "Tipping your head up or down. It slides back like a drawer.",
    note: "You swim with your head up a lot in water polo. This is for that.",
    levels: {
      Easier: "Do it lying on your back, and press your head gently into the floor.",
      Standard: "Hold each one for 5 seconds.",
      Harder: "Stand with your back to a wall and touch it with the back of your head.",
    },
  },
  streamline: {
    name: "Streamline reach",
    group: "stretch",
    how: [
      "Stand tall and lift both arms over your head. Put one hand on top of the other.",
      "Squeeze your arms toward your ears and reach up as high as you can.",
      "Come up onto your toes if you like. Hold and breathe.",
    ],
    feel: "Both sides of your back, from your armpits to your waist.",
    avoid: "Letting your ribs stick out and your back arch. Pull your belly in.",
    note: "It's the shape you push off the wall in.",
    levels: {
      Easier: "Hold your hands apart, as wide as your shoulders.",
      Standard: "Stack your hands and keep your elbows straight.",
      Harder: "Do it with your back flat against a wall.",
    },
  },
  deepSquat: {
    name: "Deep squat sit",
    group: "stretch",
    how: [
      "Stand with your feet wider than your shoulders and your toes turned out.",
      "Bend your knees and sit down as low as you can with your heels on the floor.",
      "Put your palms together and press your elbows gently against the insides of your knees. Hold and breathe.",
    ],
    feel: "Your inner thighs, your hips and your ankles.",
    avoid: "Lifting your heels. Put a folded towel or a book under them.",
    levels: {
      Easier: "Hold a door frame, or sit on a low stool.",
      Standard: "Keep your chest up and your heels down.",
      Harder: "Shift your weight slowly from one foot to the other.",
    },
  },
  pigeon: {
    name: "Pigeon",
    group: "stretch",
    how: [
      "Start on your hands and knees. Slide one knee forward, and turn that shin so the foot points to your other side.",
      "Slide your other leg straight back and let your hips sink.",
      "Sit tall on your hands. Hold and breathe, then switch sides.",
    ],
    feel: "Deep in your butt, on the side of your front leg.",
    avoid: "Feeling it in your knee. Bring that heel closer to you, or do the lying figure four.",
    levels: {
      Easier: "Put a pillow under the hip of your front leg.",
      Standard: "Keep your hips level and stay up on your hands.",
      Harder: "Fold all the way down and rest your head on your arms.",
    },
  },
  straddle: {
    name: "Wide leg reach",
    group: "stretch",
    how: [
      "Sit on the floor with your legs straight and wide apart. Point your toes at the ceiling.",
      "Sit tall and put your hands on the floor in front of you.",
      "Walk your hands forward until you feel your inner thighs. Hold and breathe.",
    ],
    feel: "Your inner thighs and the backs of your legs.",
    avoid: "Letting your knees roll in, or rounding over. An inch forward with a long back is plenty.",
    levels: {
      Easier: "Sit on a folded towel and bend your knees a little.",
      Standard: "Lead with your chest.",
      Harder: "Walk your hands over to one foot, then to the other.",
    },
  },
  heelSit: {
    name: "Sit on your heels",
    group: "stretch",
    how: [
      "Kneel with your knees together and the tops of your feet flat on the floor.",
      "Sit back slowly until you're resting on your heels.",
      "Sit tall with your hands on your thighs. Hold and breathe.",
    ],
    feel: "The tops of your feet and the fronts of your ankles. Pointed toes help every kick except eggbeater.",
    avoid: "Staying if your knees hurt. Put a pillow between your heels and your butt.",
    levels: {
      Easier: "Put a rolled towel under your ankles.",
      Standard: "Rest your full weight on your heels.",
      Harder: "Lean back on your hands and lift your knees an inch.",
    },
  },
  chestOpen: {
    name: "Upper back over a towel",
    group: "stretch",
    kit: "Towel",
    how: [
      "Roll up a towel. Lie on your back with it across your upper back, just under your shoulder blades. Bend your knees.",
      "Reach both arms at the ceiling, then lower them slowly over your head.",
      "Let them rest as close to the floor as they get. Breathe and let your chest open.",
    ],
    feel: "Your upper back bending over the towel, and your chest and sides stretching.",
    avoid: "Arching your lower back. Keep it on the floor, even if your arms don't get as far.",
    levels: {
      Easier: "Use a thinner towel, and rest your arms out to your sides.",
      Standard: "Lower your arms until they stop by themselves.",
      Harder: "Move the towel up an inch and do it again.",
    },
  },
  puppy: {
    name: "Puppy stretch",
    group: "stretch",
    how: [
      "Get on your hands and knees.",
      "Walk your hands forward and let your chest sink toward the floor. Your hips stay above your knees.",
      "Rest your forehead on the floor or a pillow. Hold and breathe.",
    ],
    feel: "Your armpits, the sides of your back and your upper back.",
    avoid: "Sitting your hips back on your heels. That's child's pose, which is also nice.",
    levels: {
      Easier: "Rest your forearms on a chair seat or a stack of pillows.",
      Standard: "Let your chest get heavier with each breath out.",
      Harder: "Put your elbows on a pillow and bend them, so your hands point up.",
    },
  },
};

// Each entry is [exercise, how much, sets if they don't follow the week].
const WARM = {
  a: [["march", "2 minutes"], ["hipSwitch", "6 each side"], ["ankleRock", "8 each side"], ["wallSlide", "10"], [
    "pullApart",
    "15",
  ]],
  b: [["march", "2 minutes"], ["armCircles", "10 each way"], ["openBook", "6 each side"], ["plusPushUp", "10"], [
    "pullApart",
    "15",
  ]],
  c: [["march", "2 minutes"], ["lungeReach", "4 each side"], ["inchworm", "6"], ["hipSwitch", "6 each side"], [
    "pullApart",
    "15",
  ]],
};
// Three for each day, so the cool-down changes from week to week.
const COOL = {
  a: [
    [
      ["hipFlexor", "30 seconds each side"],
      ["figureFour", "30 seconds each side"],
      ["hamStrap", "30 seconds each side"],
      ["butterfly", "1 minute"],
      ["child", "1 minute"],
    ],
    [
      ["standQuad", "30 seconds each side"],
      ["rockBack", "8 each side"],
      ["calfWall", "30 seconds each side"],
      ["happyBaby", "1 minute"],
      ["lyingTwist", "30 seconds each side"],
    ],
    [
      ["deepSquat", "45 seconds"],
      ["hipFlexor", "30 seconds each side"],
      ["pigeon", "45 seconds each side"],
      ["straddle", "1 minute"],
      ["heelSit", "45 seconds"],
    ],
  ],
  b: [
    [
      ["crossBody", "30 seconds each side"],
      ["doorway", "30 seconds each side"],
      ["threadNeedle", "30 seconds each side"],
      ["latReach", "45 seconds"],
      ["child", "1 minute"],
    ],
    [
      ["backReach", "30 seconds each side"],
      ["crossBody", "30 seconds each side"],
      ["openBook", "5 each side"],
      ["catCow", "8"],
      ["sphinx", "45 seconds"],
    ],
    [
      ["chinTuck", "5"],
      ["streamline", "30 seconds"],
      ["foursTurn", "5 each side"],
      ["puppy", "45 seconds"],
      ["chestOpen", "1 minute"],
    ],
  ],
  c: [
    [
      ["hipFlexor", "30 seconds each side"],
      ["crossBody", "30 seconds each side"],
      ["hamStrap", "30 seconds each side"],
      ["lyingTwist", "30 seconds each side"],
      ["legsUp", "2 minutes"],
    ],
    [
      ["figureFour", "30 seconds each side"],
      ["doorway", "30 seconds each side"],
      ["frog", "10"],
      ["openBook", "5 each side"],
      ["child", "1 minute"],
    ],
    [
      ["pedalDog", "5 each side"],
      ["pigeon", "45 seconds each side"],
      ["puppy", "45 seconds"],
      ["straddle", "1 minute"],
      ["legsUp", "2 minutes"],
    ],
  ],
};
export const DAYS = {
  a: { title: "Legs & hips", light: "teal", about: "Builds the legs and hips behind your eggbeater." },
  b: { title: "Shoulders & core", light: "blue", about: "Balances your throwing shoulder and strengthens your turn." },
  c: { title: "Whole body", light: "pink", about: "Finishes with hard intervals, for the end of a long scrimmage." },
};
export const PHASES = [
  {
    title: "Come as you are",
    weeks: [1, 4],
    about: "Get used to the exercises and build a base. Finish every set knowing you could do 3 more reps.",
    swims: ["solo-easy", "solo-turns"],
    a: {
      main: [
        ["squat", "10"],
        ["bridge", "12"],
        ["splitSquat", "8 each side"],
        ["adductor", "6 each side"],
        ["seatedEgg", "30 seconds"],
        ["sidePlank", "20 seconds each side"],
      ],
      ball: ["ballFingers", "1 minute each hand"],
    },
    b: {
      main: [
        ["pushUp", "8"],
        ["row", "10 each side"],
        ["rotation", "12 each side"],
        ["ytw", "6 of each shape"],
        ["deadBug", "8 each side"],
      ],
      ball: ["ballBack", "20 each hand"],
    },
    c: {
      main: [
        ["hinge", "8 each side"],
        ["swimPull", "12"],
        ["lateralLunge", "8 each side"],
        ["bearTaps", "8 each side"],
        ["wideHold", "30 seconds"],
        ["intervals", "6 rounds of 20 seconds hard, 40 seconds easy", 1],
      ],
      ball: ["ballWall", "15 each hand"],
    },
  },
  {
    title: "Strong and proud",
    weeks: [5, 8],
    about: "Slower and heavier. The last 2 reps of each set should be hard, with your form still good.",
    swims: ["solo-steady", "solo-sprint"],
    a: {
      main: [
        ["splitSquat", "10 each side"],
        ["squat", "10"],
        ["hamWalkout", "6"],
        ["adductor", "8 each side"],
        ["seatedEgg", "40 seconds"],
        ["sidePlank", "30 seconds each side"],
      ],
      ball: ["ballFakes", "10 each hand"],
    },
    b: {
      main: [
        ["pushUp", "10"],
        ["row", "10 each side"],
        ["press", "8"],
        ["rotation", "10 each side"],
        ["hollow", "20 seconds"],
        ["chop", "10 each side"],
      ],
      ball: ["ballBack", "25 each hand"],
    },
    c: {
      main: [
        ["hinge", "10 each side"],
        ["swimPull", "15"],
        ["lateralLunge", "10 each side"],
        ["bearTaps", "10 each side"],
        ["wideHold", "45 seconds"],
        ["intervals", "8 rounds of 20 seconds hard, 40 seconds easy", 1],
      ],
      ball: ["ballWall", "20 each hand"],
    },
  },
  {
    title: "Make a splash",
    weeks: [9, 12],
    about: "Turn strength into speed. Do the first exercises fast and fresh, and take the whole rest between sets.",
    swims: ["solo-counter", "solo-game"],
    a: {
      main: [
        ["squatJump", "5"],
        ["splitSquat", "8 each side"],
        ["skater", "5 each side"],
        ["adductor", "10 each side"],
        ["hamWalkout", "8"],
        ["seatedEgg", "45 seconds"],
      ],
      ball: ["ballFakes", "15 each hand"],
    },
    b: {
      main: [
        ["fastPushUp", "5"],
        ["row", "8 each side"],
        ["chop", "8 each side"],
        ["press", "8"],
        ["rotation", "12 each side"],
        ["hollow", "30 seconds"],
      ],
      ball: ["ballBack", "30 each hand"],
    },
    c: {
      main: [
        ["sprawl", "5"],
        ["hinge", "8 each side"],
        ["swimPull", "12"],
        ["bearTaps", "12 each side"],
        ["wideHold", "45 seconds"],
        ["intervals", "10 rounds of 20 seconds hard, 20 seconds easy", 1],
      ],
      ball: ["ballWall", "25 each hand"],
    },
  },
];

/** Never more than 3 sets: the American College of Sports Medicine found little to gain after that (home-sources.js). */
export const WEEKS = [
  { sets: 2, note: "Go easy and learn each exercise. Write down your starting numbers before the first session." },
  { sets: 3, note: "One more set of everything. Keep the same version as last week." },
  { sets: 3, note: "If a set felt easy last week, add 2 reps or 5 seconds to it." },
  { sets: 2, note: "A lighter week so your body catches up. Do fewer sets and don't make up the difference." },
  { sets: 3, note: "New exercises this week. Start with the version you know you can do well." },
  { sets: 3, note: "If a set felt easy last week, use a heavier band or weight, or take longer on the way down." },
  { sets: 3, note: "The hardest week of these four. Try a harder version of one exercise in each session." },
  { sets: 2, note: "A lighter week. Sleep and stretching count as training." },
  { sets: 3, note: "Speed starts now. Stop a jumping set as soon as you slow down or land hard." },
  { sets: 3, note: "Go fast on the first exercise of each session, and take the full rest." },
  { sets: 3, note: "The last hard week. Keep your form and finish strong." },
  { sets: 2, note: "A lighter week. Test your numbers again at the end and compare them with week 1." },
];

// What goalies do where field players throw and fake.
const GOALIE = { a: ["cornerReach", "6 each side"], c: ["wallBlock", "15"] };

/** One week's session, fitted to the player.
 * @param {number} week from 1 @param {string} day a, b or c
 * @param {{ short?: boolean, ball?: boolean, goalie?: boolean }} [opts] */
export function session(week, day, { short = false, ball: hasBall = true, goalie = false } = {}) {
  const phase = PHASES[Math.floor((week - 1) / 4)], sets = WEEKS[week - 1].sets;
  /** @param {any[]} entry @param {number} normal */
  const item = ([id, amount, own], normal) => ({ id, amount, sets: own || normal });
  const main = phase[day].main.slice(0, short ? 3 : 9).map((e) => item(e, short ? 2 : sets));
  const ball = [item(goalie && GOALIE[day] || phase[day].ball, 2)].filter((e) =>
    !short && (hasBall || !EXERCISES[e.id].kit?.startsWith("Ball"))
  );
  const work = main.reduce((sum, e) => sum + (e.id === "intervals" ? 7 : e.sets * 1.7), 0);
  return {
    ...DAYS[day],
    parts: [
      { title: "Warm-up", items: WARM[day].slice(0, short ? 3 : 9).map((e) => item(e, 1)) },
      { title: "Main work", items: main },
      { title: "Ball work", items: ball },
      { title: "Cool-down", items: COOL[day][(week - 1) % 3].slice(0, short ? 2 : 9).map((e) => item(e, 1)) },
    ].filter((part) => part.items.length),
    // The warm-up, ball work and cool-down take about 17 minutes, or 7 in the short version.
    minutes: Math.round((work + (short ? 7 : 17)) / 5) * 5,
  };
}
/** The swim that goes with a week. @param {number} week from 1 */
export const weekSwim = (week) => PHASES[Math.floor((week - 1) / 4)].swims[(week - 1) % 2];

export const TESTS = [
  {
    id: "push",
    name: "Push-ups",
    unit: "reps",
    how: "As many as you can with good form. Use the same version both times.",
  },
  { id: "plank", name: "Side plank", unit: "seconds", how: "Your weaker side, until your hips drop." },
  { id: "hold", name: "Wide squat hold", unit: "seconds", how: "Hands up, until your thighs rise." },
  { id: "sit", name: "Chair stands in 30 seconds", unit: "reps", how: "Arms crossed, all the way up and down." },
];
