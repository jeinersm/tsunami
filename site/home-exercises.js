// @ts-check
// What the at-home program is made of: every exercise, and the 12 weeks built from them (home-training.js shows them).
// The ideas behind it and where they come from are in docs/home-program.md.

/** @typedef {{ name: string, group: string, kit?: string, noBand?: string, how: string[], levels: Record<string, string> }} Exercise */

export const GROUPS = {
  warm: "Warm-up",
  legs: "Legs & hips",
  push: "Push",
  pull: "Pull & shoulder care",
  core: "Core",
  power: "Power & conditioning",
  ball: "Ball work",
  stretch: "Cool-down",
};

/** @type {Record<string, Exercise>} */
export const EXERCISES = {
  // Warm-up
  march: {
    name: "March and reach",
    group: "warm",
    how: [
      "March in place and swing your arms, reaching a little higher each time.",
      "Finish warm and breathing a bit faster.",
    ],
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
      "Sit on the floor with both knees bent and your feet wider than your hips.",
      "Drop both knees to one side, then roll them across to the other. This is the hip turn that eggbeater uses.",
      "Stay where your knees feel fine. The stretch belongs in your hips.",
    ],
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
      "Stand tall, fold forward and walk your hands out until you're in a plank.",
      "Walk your feet back up to your hands and stand.",
    ],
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
      "Face a wall with your forearms on it and your elbows at shoulder height.",
      "Slide your arms up into a Y, then back down. Keep your ribs down so your lower back doesn't arch.",
    ],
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
    noBand: "Hold a towel at shoulder height and pull hard on both ends for 3 seconds each time.",
    how: [
      "Hold the band in front of you at shoulder height with straight arms.",
      "Pull it apart until it touches your chest, squeezing your shoulder blades together. Come back slowly.",
    ],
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
      "Get into a plank and keep your elbows straight the whole time.",
      "Let your chest sink between your shoulder blades, then push the floor away until your upper back rounds.",
    ],
    levels: {
      Easier: "Do them standing, with your hands on a wall.",
      Standard: "Do them on your hands and knees.",
      Harder: "Do them in a full plank.",
    },
  },
  openBook: {
    name: "Open books",
    group: "warm",
    how: [
      "Lie on your side with your knees bent and your arms straight out in front of you.",
      "Lift your top arm and open it across to the other side, following your hand with your eyes.",
      "Keep your knees together so the turn comes from your upper back. That turn takes work off your shoulder when " +
      "you throw.",
    ],
    levels: {
      Easier: "Put a pillow between your knees and go halfway.",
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
      "Stand with your feet a bit wider than your hips and your toes turned out slightly.",
      "Sit down between your knees, then drive the floor away to stand.",
      "Keep your heels down and your knees pointing the same way as your toes.",
    ],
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
      "Take a long step and stay there, with your back heel off the floor.",
      "Lower your back knee toward the floor, then push up through your front foot.",
      "Finish all the reps on one leg, then switch.",
    ],
    levels: {
      Easier: "Hold a wall and go halfway down.",
      Standard: "Keep your hands on your hips and lower until your back knee almost touches.",
      Harder: "Put your back foot on a sturdy chair. Wear a loaded backpack when 10 reps feel easy.",
    },
  },
  lateralLunge: {
    name: "Side lunge",
    group: "legs",
    how: [
      "Take a wide step to the side and sit back into that hip. The other leg stays straight.",
      "Push back to standing. You should feel the inner thigh of the straight leg stretch.",
    ],
    levels: {
      Easier: "Keep your feet wide and shift from side to side without stepping.",
      Standard: "Step out and push all the way back each time.",
      Harder: "Hug a loaded backpack, or push back fast enough to land on one leg.",
    },
  },
  hinge: {
    name: "Single-leg hinge",
    group: "legs",
    kit: "Backpack or water bottles",
    how: [
      "Stand on one leg with that knee slightly bent.",
      "Push your hips back and tip forward as your other leg goes back. Your back stays flat.",
      "Stand up by squeezing your glutes. You should feel the back of your thigh working.",
    ],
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
      "Lie on your back with your knees bent and your feet flat.",
      "Push through your heels and lift your hips until your body is straight from shoulders to knees.",
      "Squeeze for 2 seconds at the top.",
    ],
    levels: {
      Easier: "Use both feet and lift as high as is comfortable.",
      Standard: "Use both feet, then hold the last rep for 20 seconds.",
      Harder: "Use one leg at a time and do the full number on each side.",
    },
  },
  hamWalkout: {
    name: "Hamstring walkouts",
    group: "legs",
    how: [
      "Start at the top of a glute bridge.",
      "Walk your heels away from you in small steps, then walk them back. That's one rep.",
      "Keep your hips up the whole way.",
    ],
    levels: {
      Easier: "Take two steps out and two back, and rest your hips on the floor between reps.",
      Standard: "Walk out until your legs are almost straight.",
      Harder: "In socks on a smooth floor, slide both heels out and pull them back together.",
    },
  },
  adductor: {
    name: "Inner thigh lift",
    group: "legs",
    kit: "Chair, or a ball",
    how: [
      "Lie on your side with your forearm on the floor and your top leg on a sturdy chair.",
      "Press your top leg into the chair to lift your hips. Lower slowly.",
      "Eggbeater asks a lot of these muscles. Build up slowly, and expect them to be sore the first week.",
    ],
    levels: {
      Easier:
        "Lie on your back with your knees bent and a ball or pillow between them. Squeeze it for 3 seconds. Both " +
        "legs work at once, so do one side's number.",
      Standard: "Rest the inside of your top knee on the chair, and keep your bottom knee on the floor to help.",
      Harder: "Rest only your ankle on the chair, and lift your bottom leg up to meet it.",
    },
  },
  seatedEgg: {
    name: "Seated eggbeater",
    group: "legs",
    kit: "Chair",
    how: [
      "Sit tall on the front edge of a sturdy chair with your knees wide and your feet off the floor.",
      "Circle your lower legs one after the other: the right foot turns counterclockwise and the left foot clockwise.",
      "Pull your toes toward your shins as each foot sweeps in. Let your hips turn, and stop if your knees hurt.",
    ],
    levels: {
      Easier: "Hold the seat and circle one leg at a time. Split the time between them.",
      Standard: "Circle both legs, with your hands in front of you as if you're sculling.",
      Harder: "Circle both legs with your arms straight up, or hold a ball overhead.",
    },
  },
  wideHold: {
    name: "Wide squat hold",
    group: "legs",
    how: [
      "Stand with your feet very wide and your toes turned out. Sink until your thighs are close to level.",
      "Hold there with your chest up and your knees over your toes. This is the position you hold in goal or on set.",
    ],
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
      "Lean your back flat on a wall and walk your feet out in front of you.",
      "Slide down until your thighs are close to level, with your knees over your ankles. Hold, and keep breathing.",
      "Skiing is hours of this. So is a long possession on set.",
    ],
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
      "Stand with your feet under your hips, your knees and ankles bent and your hands in front of you.",
      "Sink into a low tuck with your back flat, then come halfway up. Keep your weight in the middle of your feet.",
      "Keep your knees in line with your toes. That's the habit that looks after them on snow.",
    ],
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
      "Stand on one leg with that knee bent a little.",
      "Reach your other foot out in front of you, tap the floor lightly and come back. Then reach to the side.",
      "Keep your standing knee over your toes. Go barefoot if you can, so your foot does the work.",
    ],
    levels: {
      Easier: "Keep a fingertip on a wall and make small reaches.",
      Standard: "Use no wall, and sit a little deeper on each reach.",
      Harder: "Reach without touching the floor, or close your eyes between reps.",
    },
  },

  // Push
  pushUp: {
    name: "Push-up",
    group: "push",
    kit: "Counter or chair",
    how: [
      "Put your hands a bit wider than your shoulders and make a straight line from head to heels.",
      "Lower with your elbows about halfway between your sides and a T shape, then push up.",
      "If your hips sag, move to an easier version.",
    ],
    levels: {
      Easier: "Put your hands on a kitchen counter or a wall.",
      Standard: "Do them on the floor. Go to your knees when your form slips.",
      Harder: "Put your feet on a chair, or take 3 seconds down and pause at the bottom.",
    },
  },
  press: {
    name: "Overhead press",
    group: "push",
    kit: "Backpack or water bottles",
    how: [
      "Stand tall and squeeze your glutes so your lower back stays flat.",
      "Press straight up until your arms are next to your ears, then lower slowly.",
      "Skip this one if reaching overhead hurts, and do shoulder blade push-ups in its place.",
    ],
    levels: {
      Easier: "Press a water bottle in each hand, sitting on a chair.",
      Standard: "Press a loaded backpack with both hands.",
      Harder:
        "Do pike push-ups: hands and feet on the floor, hips high, lowering the top of your head toward the floor.",
    },
  },

  // Pull and shoulder care
  row: {
    name: "One-arm row",
    group: "pull",
    kit: "Backpack",
    how: [
      "Lean forward with one hand on a chair and your back flat. Hold a loaded backpack in the other hand.",
      "Pull it to your hip and squeeze your shoulder blade back. Lower it slowly.",
    ],
    levels: {
      Easier: "Load the backpack with about 5 to 10 lb.",
      Standard: "Load enough that the last 2 reps are hard, and take 3 seconds to lower it.",
      Harder: "Load it heavier, and pause for 2 seconds at the top of each rep.",
    },
  },
  rotation: {
    name: "Shoulder rotation",
    group: "pull",
    kit: "Band or water bottle",
    noBand:
      "Lie on your side with your top elbow on your ribs, and lift a water bottle from your belly toward the ceiling.",
    how: [
      "Tie the band to a door handle at elbow height. Hold it with your elbow bent and a rolled towel under your arm.",
      "Turn your forearm out, away from your belly, then take 3 seconds to come back.",
      "This trains the muscles that slow your arm down after a throw. Keep it light and smooth.",
    ],
    levels: {
      Easier: "Use a very light band, or no weight at all.",
      Standard: "Use a band that feels hard for the last 3 reps.",
      Harder: "Lift your elbow out to shoulder height, and turn your hand from pointing forward to pointing up.",
    },
  },
  ytw: {
    name: "Y, T and W raises",
    group: "pull",
    how: [
      "Lie face down with your forehead on a towel.",
      "Lift your arms into a Y shape and lower them. Do all the reps, then do the same with a T and a W.",
      "Point your thumbs up and move from your shoulder blades.",
    ],
    levels: {
      Easier: "Do them standing and leaning forward, with no weight.",
      Standard: "Hold each lift for 2 seconds.",
      Harder: "Hold a small can or water bottle in each hand.",
    },
  },
  swimPull: {
    name: "Straight-arm pulldown",
    group: "pull",
    kit: "Band",
    noBand:
      "Lie face down with your arms overhead. Lift them and sweep them down to your hips and back, without touching the floor.",
    how: [
      "Close a door on the band near the top, and tug it to check it holds. Stand back with your arms straight out in " +
      "front of you.",
      "Pull your hands down to your thighs, like the pull of a freestyle stroke. Come back slowly.",
    ],
    levels: {
      Easier: "Stand closer to the door so the band is lighter.",
      Standard: "Lean forward a little and pull all the way to your thighs.",
      Harder: "Pull with one arm at a time, and keep your hips square.",
    },
  },

  // Core
  deadBug: {
    name: "Dead bug",
    group: "core",
    how: [
      "Lie on your back with your arms up and your knees over your hips.",
      "Lower one arm and the opposite leg toward the floor, come back, then switch.",
      "Press your lower back into the floor the whole time.",
    ],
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
      "Lie on your side with your elbow under your shoulder.",
      "Lift your hips so your body is straight, and hold.",
    ],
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
      "Start on your hands and knees, then lift your knees an inch off the floor.",
      "Tap one shoulder with the opposite hand, then switch. Your hips should hardly move.",
    ],
    levels: {
      Easier: "Keep your knees on the floor.",
      Standard: "Keep your knees an inch up the whole time.",
      Harder: "Do the taps in a full plank.",
    },
  },
  hollow: {
    name: "Hollow hold",
    group: "core",
    how: [
      "Lie on your back and press your lower back into the floor.",
      "Lift your shoulders and legs, and hold. If your back comes off the floor, bring your knees in.",
    ],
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
    noBand: "Hold a backpack at your chest and turn from side to side.",
    how: [
      "Kneel on one knee, side-on to a band tied at chest height, with the knee nearest the band on the floor.",
      "Hold the band with both hands and turn away from it, starting from your hips. Come back slowly.",
      "A hard shot starts with this turn, and your arm finishes it.",
    ],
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
      "Dip quickly and jump as high as you can.",
      "Land softly with your knees bent, and get set again before the next one.",
      "Rest a full minute between sets. The point is height, and tired jumps don't help.",
    ],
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
      "Push off one leg, travel sideways and land on the other.",
      "Hold the landing for a second with your knee over your toes.",
    ],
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
      "Lower under control, then push up as fast as you can.",
      "Rest a full minute between sets, and stop when you slow down.",
    ],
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
      "Lie face down, then get up as fast as you can and take 3 quick steps in place with your hands high.",
      "Get back down under control. It's the same burst as leaving on a counterattack.",
    ],
    levels: {
      Easier: "Start with your hands on a chair and step back into a plank.",
      Standard: "Start on the floor and step up.",
      Harder: "Start on the floor, jump your feet in and finish with a jump.",
    },
  },
  intervals: {
    name: "Counterattack intervals",
    group: "power",
    how: [
      "Pick one: run in place with high knees, do mountain climbers, shadow swim with a band, or use a bike or stairs.",
      "Go hard for the work time, and keep moving easily for the rest. Set the timer to Repeat.",
    ],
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
      "Run on the spot with quick, light feet and your arms swinging.",
      "Land on the front of your foot with your knees soft.",
    ],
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
      "Jump your feet wide as your arms go overhead, then jump back in.",
      "Stay light on your feet and keep a rhythm.",
    ],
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
      "Start in a plank with your hands under your shoulders.",
      "Run your knees toward your chest one at a time, and keep your hips level.",
    ],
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
      "Keep your feet close together and hop from side to side over a line on the floor.",
      "Land softly on both feet with your knees bent and pointing over your toes. Your chest keeps facing forward.",
      "Stop when your landings get loud.",
    ],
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
      "Hold the ball in one hand, arm out in front, palm down.",
      "Let go and catch it again before it drops, then roll your hand under it and lift it over your head.",
      "Wet the ball if you can, so it feels like the pool.",
    ],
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
      "Lie on your back with your elbow on the floor next to you, bent, and the ball in your hand.",
      "Flick the ball straight up with your wrist and fingers so it spins backward, and catch it.",
      "If it lands off to one side, your fingers didn't finish straight.",
    ],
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
      "Kneel or stand 8 to 10 feet from a solid wall, and pick a spot at head height.",
      "Throw with your elbow high, turning your hips and shoulders. Catch the rebound with a soft hand.",
      "Throw at half speed. If your shoulder aches, stop for the day.",
    ],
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
      "Kneel tall with the ball up and your elbow high.",
      "Start the throw, stop it with your fingers, and bring the ball back. Turn your hips and shoulders each time.",
      "Do 2 or 3 fakes, then hold the ball still for a second.",
    ],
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
      "Start in a low, wide stance with your hands in front of you, as if you're in the cage.",
      "Lunge to one side and reach both hands to that top corner. Get back to the middle before you go the other way.",
    ],
    levels: {
      Easier: "Take small steps and reach to shoulder height.",
      Standard: "Lunge wide and reach high.",
      Harder: "Have someone point to a corner, or call it out loud at random as you go.",
    },
  },
  wallBlock: {
    name: "Wall blocks",
    group: "ball",
    kit: "Ball and an outside wall",
    how: [
      "Stand low about 6 feet from a wall, with your knees bent.",
      "Push the ball at the wall and stop the rebound with both palms. Let it drop in front of you, as you would on a save.",
    ],
    levels: {
      Easier: "Stand farther back and throw gently.",
      Standard: "Aim a little to each side so you have to move.",
      Harder: "Stand closer and block with one hand, switching sides.",
    },
  },

  // Cool-down
  hipFlexor: {
    name: "Kneeling hip stretch",
    group: "stretch",
    how: [
      "Kneel on one knee with your other foot in front.",
      "Tuck your hips under and shift forward until you feel the front of your back hip.",
    ],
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
      "Start on your hands and knees, then put one leg straight out to the side with the foot flat.",
      "Rock your hips back toward your heel, then forward again.",
    ],
    levels: {
      Easier: "Make small rocks, with a pillow under your knee.",
      Standard: "Rock back until you feel your inner thigh, and keep your back flat.",
      Harder: "Hold the back position for 3 breaths on the last rep.",
    },
  },
  crossBody: {
    name: "Cross-body shoulder stretch",
    group: "stretch",
    how: [
      "Bring one arm across your chest and hold it there with your other hand.",
      "You should feel it in the back of your shoulder. Throwing makes that spot tight.",
    ],
    levels: {
      Easier: "Pull gently, with your elbow below shoulder height.",
      Standard: "Keep your shoulder down, away from your ear.",
      Harder: "Lie on that side so the floor holds your shoulder blade still.",
    },
  },
  doorway: {
    name: "Doorway chest stretch",
    group: "stretch",
    how: [
      "Put your forearm on a door frame with your elbow just below shoulder height.",
      "Step through until you feel your chest open. Ease off if you feel it in the front of the shoulder.",
    ],
    levels: {
      Easier: "Take a smaller step.",
      Standard: "Breathe slowly and step a little farther on each breath out.",
      Harder: "Turn your chest away from your arm.",
    },
  },
  child: {
    name: "Child's pose reach",
    group: "stretch",
    how: [
      "Kneel, sit back on your heels and reach both arms along the floor.",
      "Walk both hands to the left, then to the right, to stretch each side of your back.",
    ],
    levels: {
      Easier: "Rest your arms on a chair seat.",
      Standard: "Breathe into the side you're stretching.",
      Harder: "Turn your palms up and press the backs of your hands down.",
    },
  },
};

// Each entry is [exercise, how much, sets if they don't follow the week].
const WARM = {
  a: [["march", "2 minutes"], ["hipSwitch", "6 each side"], ["wallSlide", "10"], ["pullApart", "15"]],
  b: [["march", "2 minutes"], ["openBook", "6 each side"], ["plusPushUp", "10"], ["pullApart", "15"]],
  c: [["march", "2 minutes"], ["inchworm", "6"], ["hipSwitch", "6 each side"], ["pullApart", "15"]],
};
const COOL = {
  a: [["hipFlexor", "30 seconds each side"], ["rockBack", "8 each side"], ["child", "1 minute"]],
  b: [["crossBody", "30 seconds each side"], ["doorway", "30 seconds each side"], ["child", "1 minute"]],
  c: [["hipFlexor", "30 seconds each side"], ["openBook", "5 each side"], ["crossBody", "30 seconds each side"]],
};
export const DAYS = {
  a: { title: "Legs & hips", about: "Builds the legs and hips behind your eggbeater." },
  b: { title: "Shoulders & core", about: "Balances your throwing shoulder and strengthens your turn." },
  c: { title: "Whole body", about: "Finishes with hard intervals, for the end of a long scrimmage." },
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
    about: "Turn strength into speed. Do the first exercises fast and fresh, with a full minute of rest between sets.",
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

export const WEEKS = [
  { sets: 2, note: "Go easy and learn each exercise. Write down your starting numbers before the first session." },
  { sets: 3, note: "One more set of everything. Keep the same version as last week." },
  { sets: 3, note: "If a set felt easy last week, add 2 reps or 5 seconds to it." },
  { sets: 2, note: "A lighter week so your body catches up. Do fewer sets and don't make up the difference." },
  { sets: 3, note: "New exercises this week. Start with the version you know you can do well." },
  { sets: 4, note: "The biggest week so far. If you're short on time, do 3 sets." },
  { sets: 4, note: "Same as last week. Try a harder version of one exercise in each session." },
  { sets: 2, note: "A lighter week. Sleep and stretching count as training." },
  { sets: 3, note: "Speed starts now. Stop a jumping set as soon as you slow down or land hard." },
  { sets: 4, note: "Go fast on the first exercise of each session, and take the full rest." },
  { sets: 4, note: "The last hard week. Keep your form and finish strong." },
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
  const work = main.reduce((sum, e) => sum + (e.id === "intervals" ? 7 : e.sets * 1.5), 0);
  return {
    ...DAYS[day],
    parts: [
      { title: "Warm-up", items: WARM[day].slice(0, short ? 3 : 9).map((e) => item(e, 1)) },
      { title: "Main work", items: main },
      { title: "Ball work", items: ball },
      { title: "Cool-down", items: COOL[day].slice(0, short ? 1 : 9).map((e) => item(e, 1)) },
    ].filter((part) => part.items.length),
    // The warm-up, ball work and cool-down take about 14 minutes, or 6 in the short version.
    minutes: Math.round((work + (short ? 6 : 14)) / 5) * 5,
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
