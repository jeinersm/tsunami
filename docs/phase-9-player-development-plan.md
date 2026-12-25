# SF Tsunami — Phase 9: Player Development Plan & Specs

Prepared December 25, 2026. Design and content outline only (no JSON yet). Built from `docs/gold-star-plan.md`, `tsunami-plays.json`, and the club's **PDC 2026 Practice Management** spreadsheet.

> **Public repo reminder:** `github.com/jeinersm/tsunami` is public. Keep new plays out of the public repo and load them privately through the app unless James explicitly approves committing one.

## 1. Confirmed Decisions & Priority Order

- **Build order:** Plays and coaching tools first, then player-facing guides and practice aids.
  1. Expand the play library (priority batch below)
  2. **D2 — Play editor for coaches**
  3. **D3 — Position quizzes**
  4. **D4 — Skills checklist**
  5. **D5 — New player path**
  6. **D6 — Swim sets and dryland**
  7. **D7 — Video clips**
  8. **D8 — Team news**
  9. **D9 — Game stats** (last, after Phase 8 tournaments)
- **Access:** Plays are visible to anyone who has been to a practice (TeamUp history included) and always to coaches.
- **Standard US numbering (kept separate by formation):**
  - **6-on-6 (attackers' view looking toward the goal):** `1` Left wing, `2` Left flat, `3` Point, `4` Right flat, `5` Right wing, `6` Hole set (center).
  - **6-on-5 (4-2):** Uses its own standard US numbering separate from 6-on-6. *(Double-check once PR #124 is live: `tsunami-plays.json` currently places `6` on the left at `x=54` and `1` on the right at `x=665` from the attackers' view—mirror once if you want `1` on the left wing for 6-on-5 too.)*
- **2 m box rule:** Across all plays and guides, wings may go inside 2 m as long as they stay outside the box in front of the goal.
- **Tier naming:** Always write **Competitive** in full in D4 (never "Comp", which already means Complimentary in the app).

## 2. Priority Play Library (Batch 1 — Coach Review Sheet)

All five plays are drawn from GG26 takeaways, 2026 monthly focuses, and `docs/gold-star-plan.md`. Each uses the app's existing `steps` or `ball` model so coaches can approve the wording now and enter them directly into D2 later.

### 2.1 `6 on 5: 6 in` (`steps`, plus mirrored `6 on 5: 1 in`)
Addresses GG26 feedback that 6-in scored reliably when executed cleanly and that all six players need clear movement rather than watching the wing.

- **Step 1 — Set:** *"6 has the ball on the wing. Set up the 4-2."*
  - Ball carrier holds on the wing, eyes on the middle and opposite post.
  - Tops hold wide enough to slide toward the ball; posts pin low; weak-side wing stays ready to pinch up.
- **Step 2 — 6 drives in:** *"6 steps hard into the pocket; adjacent post clears up, weak post slides across."*
  - `6`: Attacks toward the cage (staying outside the box) to force the middle collapse.
  - Adjacent post: Steps up to the high-post / elbow to open the quick-shot lane.
  - Opposite post: Slides toward the strong-side post for a tip-in or cross-cage rebound.
  - Both tops: Shift toward the ball side to shorten passing angles and pull the top defenders.
  - Weak wing: Curls slightly up to hold their defender and serve as the late backdoor outlet.
- **Step 3 — Read 1 (Quick shot at high post):** *"If middle defender commits to 6, hit the high post for a quick release."*
- **Step 4 — Read 2 (Tip-in at opposite post):** *"If the back-line defender cheats up or stays wide, drive the pass across to the sliding post."*
- **Step 5 — Read 3 (Kick-out to top):** *"If the middle collapses completely, kick up top for the catch-and-shoot while the goalie moves across."*
- **Step 6 — Mirror (`6 on 5: 1 in`):** *"Same play from the opposite wing when 1 has the ball."* (One-tap Mirror L/R in D2.)

### 2.2 `1-2 (set clear-out) iso` (`steps`, 6-on-6)
Highlighted in GG26 notes as a play that worked well for Leche. Under US 6-on-6 numbering, `1–2` is the **left** (strong) side and `4–5` is the **right** side.

- **Step 1 — Umbrella:** *"Standard 6-on-6 umbrella; 3 or 2 has the ball."*
  - `6`: Primary set inside 2–4 m.
  - `1` / `2`: Left wing / left flat (the iso side).
  - `3`: Point.
  - `4` / `5`: Right flat / right wing.
- **Step 2 — Clear out set:** *"Set swims out toward the 4–5 side, pulling the hole D out of the middle."*
  - `6`: Deliberate swim-out to clear the lane and overload the `4–5` side.
  - `4` / `5`: Hold spacing so defenders cannot cheat straight back to the middle.
- **Step 3 — Ballside drive:** *"1 or 2 drives hard into the empty space off the clear-out."*
  - `1` (or `2`): Hips up, inside hand ready for a dry entry pass toward the post/goal mouth.
  - Remaining perimeter player fills behind or holds the flat to freeze the help defender.
- **Step 4 — Finish or reset:** *"Hit the driver on the dry hand inside; if covered, swing back up to 3 or 4."*

### 2.3 `M Zone` (`ball`, 6-on-6 defense)
Classic half-court double-team zone. **`X6` plays behind set by default**; **`X3` (point defender) drops permanently in front of set** to form the M shape.

- **Set:** *"Protect set first. X6 behind, X3 drops in front, X2 and X4 hold the gaps."*
- **Ball at `1` (left wing):** `X1` pressures lightly with hands up to deny the wet entry; `X6` shifts ball-side of set; `X3` holds the front double-team; `X2` drops into the `1–2` passing lane; `X4` and `X5` sag toward the middle to discourage skips.
- **Ball at `2` (left flat):** `X2` challenges from the shooter's strong side with a live shot-blocking arm; `X1` watches the wing drive; `X4` shifts into the `3–4` gap; `X5` tracks the weak-side backdoor.
- **Ball at `3` (point):** `X4` (or `X2` depending on shooter hand) challenges on the strong side while `X3` stays dropped in front of set; `X1` and `X5` tuck slightly off the wings to jump cross-pool skips.
- **Ball at `4` (right flat) & `5` (right wing):** Mirror of spots `2` and `1`.

### 2.4 `2/4 Drop` (`ball`, 6-on-6 defense)
Specifically practiced in the club's September schedule. **`X6` plays behind set by default** while the weak-side flat drops in front of set.

- **Set:** *"Press wings and point; the weak-side flat (X2 or X4) drops off to double set."*
- **Ball at `1` (left wing) or `3` (point):** `X4` drops deep in front of set's strong shoulder, hands high. `X2` presses or stunts on `2`.
- **Ball at `5` (right wing):** `X2` drops deep in front of set. `X4` tightens up on `4` to take away the quick catch-and-shoot.
- **Ball at `2` (left flat) or `4` (right flat):** The defender *guarding the ball* steps up immediately to press and shot-block; the *opposite* flat drops into set.
- **Communication cue:** *"Talk loud ('I got drop!'). The second the ball swings to your attacker, close out fast."*

### 2.5 `Wing Out & Counter-Attack 3v2` (`steps`)
Addresses two GG26 takeaways (late wing-outs, head-down swimming) and the March/November transition focuses.

- **Step 1 — Early wing-out:** *"Before the shot even lands, weak-side wings break wide with heads up."*
  - `1` / `5`: Release wide toward the sidelines on a turnover or stop—never bunch in the middle.
  - `G`: Eyes up immediately; outlet safely to a wide wing rather than forcing a middle heave.
  - `2` / `3` / `4`: Quick look for trailers; one player stays alert as the counter-stop.
- **Step 2 — 3v2 lanes:** *"Fill all three lanes hard—two wide wings and one middle lane."*
  - Wide wings hold ~5–6 m outside the cage posts to stretch both defenders.
  - Middle attacker drives straight toward 5 m, reading goalie and both wings.
- **Step 3 — Read the two defenders:**
  - If a defender steps to the middle: crisp pass to the open wing, who slides inside for the high-percentage shot.
  - If defenders stay wide: middle drives to 5 m, fakes once, and slides across cage for the 1v0 finish.
- **Step 4 — Reset:** *"If the advantage dies, pull it back to 4 m and set up 6-on-6—no wild shots."*

## 3. D2 — Play Editor for Coaches (Design Spec)

**Goal:** A coach who has never seen `tsunami-plays.json` creates, mirrors, previews, and publishes a play on a phone.

### Create & Start Flow
1. **Pick play type:** `steps` (sequenced movement) or `ball` (defender reactions by ball spot).
2. **Pick formation (loads standard US numbering automatically):**
   - `6-on-5 (4-2)` — caps `1–6` + `X1–X5`
   - `6-on-6 (Umbrella)` — caps `1–5`, `6` (hole set), + `X1–X6` (`G` optional)
   - `Transition (3v2 / 2v1)` — sparser starter layout
   - Or **Duplicate an existing play** (e.g., clone `6 on 5: 6 in` to make `6 on 5: 1 in`).
3. **Metadata:** Title, optional category tag (*6-on-5*, *Half-court D*, *6-on-6 O*, *Transition*), and **Draft / Published** toggle.

### Mobile Pool Canvas
- Drag any cap (`1–6`, `X1–X6`, `G`) or the ball directly on the normalized pool diagram (auto-saved as `[x, y]`).
- Two-tap **Arrow** tool draws pass/shot `line` segments; **Shooter** toggle highlights the target attacker.
- Subtle dashed **2 m box overlay** shows a gentle, non-blocking hint if a wing stops inside the box.
- Toggle between cap numbers only vs. US position labels (*LW, LF, Pt, RF, RW, Set*) while editing.

### Step Strip & Quick Actions
- Bottom scrollable bar of step/spot pills: **+ Step (copies previous)**, **Duplicate**, **Reorder**, **Delete**.
- **Mirror L/R button:** Flips caps, ball, and arrows horizontally in one tap, offering to swap symmetric job text (*Left* ↔ *Right*).
- Per-step inputs kept minimal for phones:
  - One short `say` caption.
  - Short `name` label (`ball` plays only, e.g., *Set*, *1*, *2*, *3*, *4*, *5*).
  - Accordion for `jobs` showing only moved/edited caps, with one-tap chips (*Hold*, *Curl up*, *Clear out*, *Shot block*, *Passing lane*, *Drop to set*).

### Preview, Validation & Permissions
- **Preview** opens the exact player view (step scrubber + *Follow one spot*) plus a **Quiz preview** for D3.
- Plain-English validation: require title, ≥ 1 step, and no blank or duplicate ball-spot names.
- Coach-only edit/publish (same two-step sign-in gate already in the app). Drafts stay hidden from players.
- Keep existing JSON import (`Add plays from a file`) available alongside D2.

### Schema Compatibility
Maps directly to existing fields (`title`, `kind`, `steps[].say`, `steps[].name`, `steps[].at`, `steps[].ball`, `steps[].line`, `steps[].shooter`, `steps[].jobs`), with only two optional additions: `formation` (`"6v5"` | `"6v6"` | `"transition"`) and `status` (`"draft"` | `"published"`).

**Done when:** A coach who has never seen the file format builds, mirrors, previews, and publishes a play on their phone.

## 4. D3 — Position Quizzes (Design Spec)

**Goal:** Every published play gets its quiz automatically with zero extra coach work.

### Entry & Controls
- **Quiz me** button on every published play starts a 5-question round.
- Filter by **My spot** (e.g., *X3*, *Wing 1*, *Point 3*) or **All spots**.
- Always display the **`6-on-5`** or **`6-on-6`** formation badge so players know which US numbering scheme is active.

### Auto-Generation Rules
- **`kind: "ball"` plays:**
  - *Job lookup (multiple choice):* Pick a ball spot (`name`, skipping `"Set"` when ball spots exist) and a cap with non-empty `jobs[cap]`. Pull 3 distractors from that *same cap* at other ball spots first, then other caps at the same spot, then deduplicated jobs from elsewhere in the play.
  - *Reverse lookup:* When a crisp action like *"Block the shot."* or *"Cover 5."* appears, ask *"Ball is at 4. Who blocks the shot?"* with 4 cap chips.
- **`kind: "steps"` plays:**
  - *Next job (multiple choice):* Pick a transition step (prefer after Step 1) and a cap whose job is present and changed. Distractors pull from the same cap's other steps first, then other caps in the same step.
  - *Tap where you go (spatial mode):* Show the previous step with arrows/shooter hidden; accept taps within ~10–12% of pool width of that cap's next `[x, y]`.

### Guardrails & Feedback
- Hide **Quiz me** if a play has fewer than **3 distinct Q&A pairs** (show a gentle hint in coach Preview only).
- Normalize strings (trim, ignore casing/trailing period) before building choices so options never look identical.
- De-prioritize `"Hold"` so players aren't served repetitive `"Hold"` prompts.
- Single-spot filter caps the round at available unique questions rather than repeating prompts.
- After every answer: show **Right / Not quite**, the `say` caption, animate the cap to its actual `[x, y]`, and reveal arrows/`shooter`.

### Progress Tracking
- Private per-player scores only (no public leaderboard): store recent/best score per play and spot (e.g., *"6-on-5 Defense: 4/5"*). Start with local device storage for v1 or a small user-scoped table later if cross-device sync is wanted.

**Done when:** Publishing a new play in D2 immediately enables **Quiz me** with valid distractors and no extra coach setup.

## 5. D4 — Skills Checklist (Design Spec)

**Goal:** Give players a clear, tier-based progression map—fundamentals for recreational players, advanced tactical skills for **Competitive** players—while letting everyone view the entire list.

### Structure & Access Rules
- **Two visible tiers** (every player can browse both tiers so rec players can see what's next):
  - **Recreational Fundamentals**
  - **Competitive** *(always spelled out in full—never "Comp")*
- **Player statuses (self-check):** `Not yet`, `Working on it`, `Comfortable`.
- **Coach notes (private):** Optional short feedback note and verified toggle attached to `(player_id, skill_id)`.
- **Security requirement:** Enforce via database Row-Level Security (RLS) so **only that player and coaches** can read a player's coach notes, and **only coaches** can write/edit coach notes. Add dedicated checks to `tests/db_test.sql`.

### Seed Skill List (Starter Set for Coach Review)

#### Recreational Fundamentals
- **Water comfort & body position:** Head-up freestyle swimming (with ball), smooth eggbeater (hands up / out of water), quick hip pivot to change direction, horizontal hips-up defensive position.
- **Ball handling & passing:** Wet-to-dry pickup (ball from underneath), wrist and full-arm passes (both hands), catching soft and firm dry passes, basic pressure pass (create space without fouling).
- **Shooting & scoring:** Basic dry catch-and-shoot form, simple wet/tip-in shot, aiming corners (low/high) on an open look, reading 1v0 goalie positioning.
- **Defense basics:** Pressing with hips and arms up without fouling, staying in passing lanes (not face-guarding), basic shot-blocking arm timing, retreating on turnover.
- **Rules & game sense:** Knowing the 2 m line and goal-mouth box rule, 5 m penalty/free-throw rules, basic positions (US 6-on-6 numbers `1–6`), recognizing kick-outs vs. ordinary fouls.

#### Competitive
- **Pressure & possession:** Pressure pass release (V-release, drawing a foul only when useful, knowing when *not* to draw), recognizing hips-down opponents to turn them, dry passing across the face under contact.
- **Set offense & defense:** Identifying ball side vs. weak side of set, sealing off and delivering wet/dry entry passes, fronting hole set vs. playing behind with a drop, safe/legal leverage when defending set.
- **6-on-5 & 6-on-6 systems:** Snapping into 4-2 quickly after an exclusion, executing `6 on 5: 6 in` / `1 in` movement for all six spots, reading `M Zone` and `2/4 Drop` rotations, driving through a stuck set, running `1-2 (set clear-out) iso`.
- **Transition & clock IQ:** Early wing-out before the shot lands, running 2v1 / 3v2 / 4v3 lanes cleanly, sliding across cage on a 1v0, shot-clock awareness (no forced shots under pressure), penalty shot offense and defense roles.
- **Goalie (optional sub-group):** Outlet pass accuracy to wide wings, calling defensive drops/switches loudly, angle play across the cage.

**Done when:** Every player can view both tiers and self-check items, coaches can attach private notes, and `tests/db_test.sql` proves no other player can read someone else's notes.

## 6. D5 — New Player Path (Design Spec)

**Goal:** A brand-new player can understand **6-on-5**, **set**, and the **2 m line / box rule** in under 5 minutes before their very first practice.

### Short, Swipeable Pages (5 Cards)
1. **Your first practice (What to expect):**
   - Brief welcome, cap colors (light/dark, goalie red), basic warm-up flow (stretching → swim/eggbeater → passing/shooting → chalk talk → scrimmage), and etiquette (trim nails, goggles/suit, ask questions anytime).
2. **Pool lines & the 2 m box rule:**
   - Clean diagram showing the **goal line**, **2 m line**, **goal-mouth box** (*wings may go inside 2 m if they stay outside the box in front of the goal*), **5 m line** (direct shot after ordinary foul outside 6 m / penalty fouls inside 5 m), and **6 m line**.
3. **Positions & numbers (US numbering):**
   - Side-by-side mini-diagram comparing **6-on-6** (`1` LW, `2` LF, `3` Pt, `4` RF, `5` RW, `6` Hole set) and **6-on-5 (4-2)** with a one-sentence job for each spot.
4. **Core terms (Plain English glossary):**
   - **Set (hole set / center):** Attacker posted at 2 m in front of the cage.
   - **Hole D:** Defender guarding set.
   - **6-on-5 (man-up / power play):** One defender is excluded for 20 seconds, giving the offense an extra player.
   - **Press vs. Drop / Zone:** Press = tight man-to-man; Drop/Zone = sag off a perimeter player to double-team set.
   - **Counter-attack:** Fast break toward the other goal after a turnover or save.
   - **Ordinary foul vs. Exclusion (kick-out):** Minor whistle (free pass) vs. major foul (20 seconds in the box).
5. **Whistles & common hand signals (plus links):**
   - Short visual cheat sheet for the 4 whistles a newcomer hears most (ordinary foul, exclusion, penalty, turnover/ball-under).
   - Link out to the club's existing CWPA referee resources (from `PDC 2026 Practice Management`):
     - [CWPA Referee Hand Signal Video Library](https://collegiatewaterpolo.org/officiating/referee-education/cwpa-referee-education-video-library/)
     - [CWPA 2025 Calling Penalty Fouls](https://collegiatewaterpolo.org/officiating/referee-education/2025-referee-online-training-series/)
     - [CWPA General Reffing Video Series](https://collegiatewaterpolo.org/officiating/referee-education/2024-referee-online-training-series/)

### Placement & UX
- Link directly on the welcome/first-practice confirmation screen, inside **Plays / Learn**, and optionally in the new-player email.
- Zero account wall beyond basic sign-in (or even public read-only so invitees can skim before practice #1).

**Done when:** Someone brand new finishes the 5 cards in under 5 minutes and can explain 6-on-5, set, and the 2 m box rule before getting in the water.

## 7. Quick Outline for D6–D8 (Follow-On Items)

- **D6 — Swim sets and dryland:** High-contrast, arm's-length phone cards cached to stay open with no pool signal. Seed from the PDC sheet's pool warm-ups/hip-pivot sets (Jan–Mar), leg sets, and two dryland circuits (AMRAP mountain climbers/plank/wall sits/air squats; core deadbugs/isometrics/heel taps/bear crawls), plus a reusable drill bank for *Plan for tonight* (3s passing, monkey in the middle, UCLA triangle, 2-line shots with shot-blockers, post-to-post at 5 m, 1v0/2v1/3v2 with chaser, Follow the Whistle).
- **D7 — Video clips:** Simple `(play_id or skill_id, label, url)` links with click-to-load thumbnails so nothing loads from YouTube until a player taps. Seed channels noted in the plan: KAP7 International, Shaquatics Water Polo, David Farkas, and Joey Frantz (goalies), plus CWPA officiating videos.
- **D8 — Team news:** Short coach-posted cards (title, body, optional link, `expires_at` date) that hide automatically after expiry, alongside club social links.
