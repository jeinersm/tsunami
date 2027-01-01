// @ts-check
// Check-in, Teams: who plays with whom at one practice. Auto-balance makes new teams, Adjust teams fits in people who
// joined or dropped out, and the big screen shows the teams on deck. team-plan.js works out who goes where.
import { explained } from "./blessing.js?v=__BUILD__";
import { campButton, campName } from "./team-names.js?v=__BUILD__";
import { adjustedTeams, newTeams } from "./team-plan.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { add, COHORTS, F, fill, h, plural, tm } from "./view-helpers.js?v=__BUILD__";

/** Loads teams.css once. Without it (no connection) the teams still show. */
let styles;
export const styled = () =>
  styles ||= new Promise((done) => {
    add(document.head, h("link", { rel: "stylesheet", href: "teams.css?v=__BUILD__", onload: done, onerror: done }));
  });

// A weak signal at the pool shouldn't hold up making teams.
const soon = (work) => Promise.race([work, new Promise((done) => setTimeout(done, 3000))]);
const NO_HINTS = { goal: [], welcome: [], met: [] };

export function createTeamBuilder({
  ask,
  checkIn,
  fullName,
  isBusy,
  isCurrent,
  modal,
  now,
  POSITIONS,
  positionsOf,
  pronounsOf,
  reload,
  renderRows,
  setBusy,
  tapBuzz,
  teamOf,
  toast,
  walkIn,
  walkInForm,
}) {
  // Who offered to help a new player, who can play goal, and who has been on a team together. Asked for again when the
  // list of players changes. Teams can be made without it.
  function hintsFor(c, p, going) {
    const key = going.map((s) => s.user_id).sort().join();
    if (c.hints?.key !== key) {
      const hints = c.hints = { key, data: c.hints?.data || NO_HINTS, ready: null };
      hints.ready = rpc("staff_team_hints", { p_practice: p.id }).then((data) => {
        hints.data = data;
        if (isCurrent(c)) renderRows();
      }).catch(() => {});
    }
    return c.hints;
  }

  // Send moves and splits atomically. A stale screen or undo must not silently
  // overwrite a newer assignment by a second coach.
  async function saveTeams(p, c, changes, before, count, pairs, undo = false) {
    if (isBusy() || !isCurrent(c)) return;
    c.selected = null;
    const previous = { changes: before, before: changes, count: c.count, pairs: c.pairs };
    setBusy(true);
    try {
      if (Object.keys(changes).length) {
        // The names are saved too, so Practice history keeps them if the lists change.
        const names = Object.fromEntries((p.raw.team_colors || []).map((k) => [k, campName(p, k)?.name]));
        await rpc("staff_set_teams", { p_teams: changes, p_expected: before, p_names: names });
        for (const s of c.rows) if (Object.hasOwn(changes, s.signup_id)) s.team = changes[s.signup_id];
        // Giving someone a team, or undoing, puts them back in play.
        for (const [id, team] of Object.entries(changes)) if (team && c.out) delete c.out[id];
        tapBuzz();
      }
      c.undo = undo ? null : previous;
      c.count = count;
      c.pairs = pairs;
    } catch (e) {
      c.undo = null;
      toast(e.message || "Couldn't save the teams. Check your connection and try again.", true);
      await reload(c, p);
    } finally {
      setBusy(false);
      renderRows();
    }
  }

  // Who has been taken off for this practice, with whether they were checked in at the time: checking in afterwards puts
  // them back in play. Only this page knows, so it isn't a no-show.
  const place = (s) => s.checked_in_at ? "here" : "away";
  const isOut = (c, s) => !s.team && c.out?.[s.signup_id] === place(s);

  // While a pointer is captured, keep the board and its handlers intact.
  function teamDragHandlers(c, move) {
    let drag = null, over = null, ghost = null;
    function target(e) {
      const box = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-team]");
      return box && e.currentTarget.contains(box) ? box : null;
    }
    function finish(e) {
      if (!drag || drag.id !== e.pointerId) return;
      const id = drag.player;
      drag = null;
      c.dragging = false;
      if (!ghost) {
        renderRows();
        return;
      }
      const box = e.type === "pointerup" && target(e);
      ghost.remove();
      ghost = null;
      e.currentTarget.classList.remove("dragging");
      over?.classList.remove("over");
      over = null;
      // Ignore the click following a pointer drop.
      c.droppedAt = Date.now();
      if (box) move(id, /** @type {HTMLElement} */ (box).dataset.team || null);
      else renderRows();
    }
    return {
      onpointerdown: (e) => {
        const button = e.target.closest("[data-player]");
        if (!button || !e.isPrimary || e.button !== 0 || button.disabled || isBusy()) return;
        button.setPointerCapture(e.pointerId);
        drag = { id: e.pointerId, player: button.dataset.player, name: button.title, x: e.clientX, y: e.clientY };
        c.dragging = true;
      },
      onpointermove: (e) => {
        if (!drag || drag.id !== e.pointerId) return;
        if (!ghost) {
          if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
          ghost = h("span", { class: "team-ghost", "aria-hidden": "true", text: drag.name });
          add(e.currentTarget, ghost);
          e.currentTarget.classList.add("dragging");
        }
        ghost.style.left = e.clientX + "px";
        ghost.style.top = e.clientY + "px";
        over?.classList.remove("over");
        over = target(e);
        over?.classList.add("over");
      },
      onpointerup: finish,
      onpointercancel: finish,
      onlostpointercapture: finish,
    };
  }
  function panel(p, c, going) {
    const field = going.filter((s) => s.role !== "goalie"), goalies = going.filter((s) => s.role === "goalie");
    const pool = p.raw.team_colors;
    if (big?.c === c) {
      big.p = p;
      drawBig();
    }
    const locked = isBusy() || p.cancelled || now() > p.end + 864e5;
    const highest = Math.max(0, ...field.map((s) => pool.indexOf(s.team) + 1));
    if (c.pool !== pool.join()) {
      c.pool = pool.join();
      c.count = highest ? Math.max(2, highest) : pool.length;
      c.pairs = false;
      c.selected = c.undo = null;
    }
    // Another coach may have added a color since the last refresh.
    c.count = Math.max(c.count, highest);
    const colors = pool.slice(0, c.count);
    const selected = field.find((s) => s.signup_id === c.selected);
    const pending = field.filter((s) => !s.team);
    const { data: hints } = hintsFor(c, p, going);
    const made = field.some((s) => s.team), open = walkIn(p);
    // Someone taken off stays off the teams until they check in or are given one again.
    const out = c.out ||= {};
    const playing = (s) => !isOut(c, s) && (s.checked_in_at || !s.no_show);
    // Who Adjust teams leaves out to begin with. Once practice has started, that's anyone who hasn't checked in.
    const lateStart = !c.offline && now() >= p.start && field.some((s) => s.checked_in_at);
    const away = (s) => !playing(s) || (lateStart && !s.checked_in_at && out[s.signup_id] !== "coming");
    const snapshot = (rows) => Object.fromEntries(rows.map((s) => [s.signup_id, s.team || null]));
    const undo = c.undo;
    function move(id, key) {
      const s = field.find((x) => x.signup_id === id);
      if (!s || locked || s.team === key) {
        c.selected = null;
        renderRows();
        return;
      }
      saveTeams(p, c, { [id]: key }, snapshot([s]), c.count, c.pairs);
    }
    async function chooseCount(n) {
      if (isBusy() || n === c.count) return;
      const displaced = field.filter((s) => s.team && pool.indexOf(s.team) >= n);
      if (
        displaced.length &&
        !(await ask(
          "Switch to " + n + " teams?",
          "Move " + plural(displaced.length, "player") + " from the removed teams to Unassigned?",
          "Switch",
        ))
      ) return;
      saveTeams(p, c, Object.fromEntries(displaced.map((s) => [s.signup_id, null])), snapshot(displaced), n, false);
    }
    async function balance() {
      if (isBusy()) return;
      const pairs = c.pairs, count = colors.length;
      if (
        made &&
        !(await ask(
          "Make new teams?",
          "This replaces the teams you have. To fit in latecomers and no-shows, use Adjust teams instead.",
          "Make new teams",
        ))
      ) return;
      await soon(c.hints.ready);
      const people = field.filter(playing), before = snapshot(field);
      const plan = newTeams(people, pool.slice(0, count), pairs, c.hints.data);
      saveTeams(p, c, { ...Object.fromEntries(field.map((s) => [s.signup_id, null])), ...plan }, before, count, pairs);
    }
    // Shows who would move before anything is saved.
    async function adjust() {
      if (isBusy()) return;
      await soon(c.hints.ready);
      const missing = c.offline ? [] : field.filter((s) => !s.checked_in_at || isOut(c, s));
      const gone = Object.fromEntries(field.filter(away).map((s) => [s.signup_id, true]));
      const list = h("ul", { class: "team-moves" }), say = h("p", { role: "status" });
      let changes = {};
      const save = h("button", {
        class: "btn primary",
        text: "Save changes",
        onclick: () => {
          close();
          for (const s of missing) out[s.signup_id] = gone[s.signup_id] ? place(s) : "coming";
          saveTeams(
            p,
            c,
            changes,
            snapshot(field.filter((s) => Object.hasOwn(changes, s.signup_id))),
            colors.length,
            c.pairs,
          );
        },
      });
      const nameOf = (key) => teamOf(key)?.[1];
      function work() {
        const plan = adjustedTeams(field.filter((s) => !gone[s.signup_id]), colors, c.hints.data);
        changes = Object.fromEntries(
          field.map((s) => [s.signup_id, plan[s.signup_id] || null, s.team || null]).filter(([, to, at]) => to !== at),
        );
        const moved = field.filter((s) => Object.hasOwn(changes, s.signup_id));
        const switched = moved.filter((s) => s.team && changes[s.signup_id]).length;
        say.textContent = !moved.length
          ? "The teams are even, so nobody has to move."
          : switched
          ? plural(switched, "player") + " would change color."
          : "Nobody would change color.";
        fill(
          list,
          ...moved.map((s) => {
            const to = nameOf(changes[s.signup_id]), at = nameOf(s.team);
            return h(
              "li",
              {},
              h("b", { text: fullName(s) }),
              !to ? " comes off " + at : at ? " moves from " + at + " to " + to : " joins " + to,
            );
          }),
        );
        save.disabled = !moved.length;
      }
      work();
      const close = modal([
        h("h3", { text: "Adjust teams" }),
        h("p", { text: "Everyone without a team gets one, and as few people as possible change color." }),
        missing.length
          ? h(
            "fieldset",
            { class: "team-missing" },
            h("legend", { text: "Check anyone who isn't playing." }),
            missing.map((s) =>
              h(
                "label",
                { class: "check" },
                h("input", {
                  type: "checkbox",
                  checked: !!gone[s.signup_id],
                  onchange: (e) => {
                    if (e.target.checked) gone[s.signup_id] = true;
                    else delete gone[s.signup_id];
                    work();
                  },
                }),
                " " + fullName(s),
              )
            ),
          )
          : null,
        say,
        list,
        h(
          "div",
          { class: "row end" },
          h("button", { class: "btn ghost", "data-dismiss": "true", text: "Cancel", onclick: () => close() }),
          save,
        ),
      ]);
    }
    // One person off, at once. If that leaves the teams uneven, Adjust teams opens to show who could move.
    async function takeOff(s) {
      if (isBusy() || locked) return;
      out[s.signup_id] = place(s);
      await saveTeams(p, c, { [s.signup_id]: null }, snapshot([s]), c.count, c.pairs);
      if (s.team || !isCurrent(c)) return;
      await soon(c.hints.ready);
      const plan = adjustedTeams(field.filter((x) => !away(x)), colors, c.hints.data);
      if (isCurrent(c) && field.some((x) => x.team && plan[x.signup_id] && plan[x.signup_id] !== x.team)) adjust();
    }
    function undoMove() {
      if (isBusy()) return;
      if (selected) {
        c.selected = null;
        renderRows();
      } else if (undo) saveTeams(p, c, undo.changes, undo.before, undo.count, undo.pairs, true);
    }
    const short = (s) => s.first_name && s.last_name ? s.first_name + " " + s.last_name[0] + "." : fullName(s);
    const duplicates = new Set(field.filter((s, i) => field.findIndex((x) => short(s) === short(x)) !== i).map(short));
    const marksOf = (s) => [
      ...(s.first_practice ? [{ name: "First practice", mark: "N" }] : []),
      ...positionsOf(s),
      ...(hints.goal.includes(s.user_id) ? [{ name: "Can play goal", mark: "G" }] : []),
    ];
    // A tap checks someone in or takes it back, as on Check-in.
    const hereButton = (s) =>
      open
        ? h("button", {
          class: "team-here",
          "data-k": "team-here-" + s.signup_id,
          "aria-pressed": String(!!s.checked_in_at),
          "aria-label": fullName(s) + " is here",
          onclick: (e) => {
            e.stopPropagation();
            checkIn(s);
          },
        })
        : null;
    const row = (s) => h("div", { class: "team-row", "data-k": "team-row-" + s.signup_id }, hereButton(s), person(s));
    function person(s) {
      const name = fullName(s), compact = (c.count === 3 || !s.team) && !duplicates.has(short(s));
      const shown = compact ? short(s) : name;
      return h(
        "button",
        {
          class: "team-person",
          "data-player": s.signup_id,
          "data-k": "team-" + s.signup_id,
          disabled: locked,
          title: name,
          "aria-pressed": String(s === selected),
          // Starts with the name as shown, so voice control finds the button by the words on it.
          "aria-label": [
            shown,
            shown !== name && name,
            pronounsOf(s),
            c.levels && s.cohort && "Cohort " + s.cohort,
            ...marksOf(s).map((x) => x.name),
            teamOf(s.team)?.[1] || "Unassigned",
          ].filter(Boolean).join(", "),
        },
        // The cohort and position letters are drawn by the stylesheet: the label says them in full.
        c.levels ? h("span", { class: "team-level", "data-mark": s.cohort || "–" }) : null,
        h("span", { class: "team-name", text: shown }),
        marksOf(s).length
          ? h("span", { class: "team-marks", "data-mark": marksOf(s).map((x) => x.mark).join(" ") })
          : null,
        h("span", { class: "team-grip", "aria-hidden": "true" }),
      );
    }
    function card(key, index) {
      const [, name, bg, ink] = teamOf(key);
      const rows = field.filter((s) => s.team === key);
      const pair = c.pairs ? (index < 2 ? " · A/B" : " · B/C") : "";
      return h(
        "section",
        { class: "team-box", "data-team": key, "data-k": "team-box:" + key, "aria-label": name + " team" },
        // The spoken name is what's on the button plus hidden words, so voice control matches what people see.
        h(
          "button",
          {
            class: "team-band",
            "data-k": "team-band",
            "data-move-player": selected?.signup_id,
            disabled: !selected || locked,
            style: "background:" + bg + ";color:" + ink,
          },
          selected ? h("span", { class: "sr", text: "Move " + fullName(selected) + " to " }) : null,
          h("b", { text: name + pair }),
          h("span", { class: "sr", text: ", " }),
          h("strong", { text: String(rows.length) }),
          h("span", { class: "sr", text: rows.length === 1 ? " player" : " players" }),
        ),
        campButton(p, key),
        c.levels && h(
          "div",
          { class: "team-mix" },
          Object.keys(COHORTS).map((k) =>
            h(
              "span",
              { title: COHORTS[k] },
              k + " ",
              h("b", { text: String(rows.filter((s) => s.cohort === k).length) }),
            )
          ),
        ),
        field.some((s) => positionsOf(s).length)
          ? h(
            "div",
            { class: "team-mix" },
            POSITIONS.map((x) =>
              h("span", { title: x.name }, x.mark + " ", h("b", { text: String(rows.filter((s) => s[x.key]).length) }))
            ),
          )
          : null,
        rows.map(row),
      );
    }
    const seen = new Map(field.flatMap(marksOf).map((x) => [x.mark, x])), key = [...seen.values()];
    const newcomers = field.filter((s) => s.first_practice && s.team);
    function welcomeLine(s) {
      const color = teamOf(s.team)?.[1];
      const with_ = field.filter((x) => x !== s && x.team === s.team && hints.welcome.includes(x.user_id));
      return h(
        "p",
        {},
        "It's " + fullName(s) + "'s first practice. ",
        ...(with_.length
          ? [
            new Intl.ListFormat("en-US").format(with_.map(fullName)) + (with_.length === 1 ? " is" : " are") + " in ",
            explained("the blessing"),
            " and on " + color + " too.",
          ]
          : ["Ask someone on " + color + " to look after them."]),
      );
    }
    const board = h(
      "div",
      {
        class: "team-board" + (selected ? " choosing" : ""),
        "data-k": "team-board",
        "data-count": c.count,
        ...teamDragHandlers(c, move),
        onclick: (e) => {
          if (locked || isBusy() || (e.detail && Date.now() - c.droppedAt < 250)) return;
          const target = e.target.closest("[data-team]"), player = e.target.closest("[data-player]");
          if (!target) return;
          const key = target.dataset.team || null;
          if (selected && selected.team !== key) move(c.selected, key);
          else if (player) {
            c.selected = player.dataset.player === c.selected ? null : player.dataset.player;
            renderRows();
          }
        },
      },
      h(
        "section",
        { class: "team-tray" + (pending.length ? "" : " empty-tray"), "data-team": "", "data-k": "team-tray" },
        h("button", {
          class: "team-wait",
          "data-k": "team-wait",
          "data-move-player": selected?.signup_id,
          disabled: !selected || locked,
          text: "Unassigned · " + pending.length,
        }),
        h("div", { class: "team-free" }, pending.map(row)),
      ),
      h("div", { class: "team-grid" }, colors.map(card)),
    );
    return [
      h(
        "div",
        { class: "team-panel", id: "ci-teams" },
        h(
          "div",
          { class: "team-toolbar" },
          h("b", { text: "Teams" }),
          h(
            "div",
            { class: "seg", role: "group", "aria-label": "Number of teams" },
            [2, 3, 4].filter((n) => n <= pool.length).map((n) =>
              h("button", {
                text: String(n),
                disabled: locked,
                "aria-pressed": String(n === c.count),
                onclick: () => chooseCount(n),
              })
            ),
          ),
          h("button", {
            class: "btn sm" + (made ? "" : " primary"),
            disabled: locked || !field.length,
            text: made ? "New teams" : "Auto-balance",
            onclick: balance,
          }),
        ),
        c.count === 4
          ? h(
            "div",
            { class: "seg", role: "group", "aria-label": "Auto-balance format" },
            ["Mix A / B / C", "2 A/B + 2 B/C"].map((text, i) =>
              h("button", {
                text,
                disabled: locked,
                "aria-pressed": String(c.pairs === !!i),
                onclick: () => {
                  c.pairs = !!i;
                  renderRows();
                },
              })
            ),
          )
          : null,
        made
          ? h(
            "div",
            { class: "row wrap" },
            h("button", { class: "btn primary sm", disabled: locked, text: "Adjust teams", onclick: adjust }),
            h("button", { class: "btn sm", text: "Big screen", onclick: () => bigScreen(p, c) }),
          )
          : null,
        h(
          "div",
          { class: "row between" },
          h("small", {
            class: "muted",
            role: "status",
            text: selected ? "Move " + fullName(selected) + " · Tap a team" : "Drag a name or tap a name, then a team.",
          }),
          selected?.team
            ? h("button", {
              class: "btn sm",
              "data-k": "team-off",
              disabled: locked,
              text: "Take off team",
              onclick: () => takeOff(selected),
            })
            : null,
          h("button", {
            class: "link",
            "data-k": "team-undo",
            text: selected ? "Cancel" : "Undo",
            disabled: locked || (!selected && !undo),
            onclick: undoMove,
          }),
        ),
        field.length ? board : h("p", { class: "muted", text: "No field players signed up yet." }),
        key.length ? h("small", { class: "muted", text: key.map((x) => x.mark + " · " + x.name).join(", ") }) : null,
        goalies.length
          ? h(
            "section",
            { class: "team-goalies", "aria-label": "Goalies" },
            h("b", { text: "Goalies" }),
            goalies.map((s) =>
              h(
                "div",
                { class: "team-row", "data-k": "team-row-" + s.signup_id },
                hereButton(s),
                h("span", { text: fullName(s) }),
              )
            ),
          )
          : null,
        newcomers.length ? h("div", { class: "msg", id: "team-newcomers" }, newcomers.map(welcomeLine)) : null,
        h(
          "div",
          { class: "row between" },
          field.some((s) => s.cohort)
            ? h("button", {
              class: "link",
              "aria-pressed": String(!!c.levels),
              text: "Show levels",
              onclick: () => {
                c.levels = !c.levels;
                renderRows();
              },
            })
            : null,
          open ? h("button", { class: "btn sm", text: "Add walk-in", onclick: () => walkInForm(p, c) }) : null,
        ),
      ),
    ];
  }

  // The teams in big type, to hold up or prop on deck. No levels or positions. It keeps up with changes made elsewhere.
  let big = null;
  function drawBig() {
    const { p, c, root } = big,
      going = (c.rows || []).filter((s) => s.status === "confirmed" && !isOut(c, s));
    const names = (rows) => {
      const short = (s) => (s.first_name || "") + (s.last_name ? " " + s.last_name[0] + "." : "");
      return rows.sort((a, b) => fullName(a).localeCompare(fullName(b))).map((s) =>
        h("li", { text: rows.filter((x) => short(x) === short(s)).length > 1 ? fullName(s) : short(s) || "Someone" })
      );
    };
    const field = going.filter((s) => s.role !== "goalie"), goalies = going.filter((s) => s.role === "goalie");
    const colors = p.raw.team_colors.filter((k) => field.some((s) => s.team === k));
    fill(
      root,
      h(
        "div",
        { class: "team-big-top" },
        h("h2", { text: p.title + " · " + F(p.start, { weekday: "short" }) + " " + tm(p.start) }),
        h("button", { class: "btn", text: "Close", onclick: () => root.close() }),
      ),
      h(
        "div",
        { class: "team-big-grid", "data-count": colors.length },
        colors.map((k) => {
          const [, name, bg, ink] = teamOf(k);
          return h(
            "section",
            { style: "background:" + bg + ";color:" + ink },
            h("h3", { text: name }),
            h("i", { text: campName(p, k)?.name }),
            h("ul", {}, names(field.filter((s) => s.team === k))),
          );
        }),
      ),
      goalies.length ? h("section", {}, h("h3", { text: "Goalies" }), h("ul", {}, names(goalies))) : null,
    );
  }
  function bigScreen(p, c) {
    const opener = /** @type {HTMLElement | null} */ (document.activeElement);
    const root = /** @type {HTMLDialogElement} */ (h("dialog", { class: "team-big", "aria-label": "Teams" }));
    let awake = null;
    root.addEventListener("close", () => {
      awake?.release().catch(() => {});
      root.remove();
      big = null;
      opener?.focus({ preventScroll: true });
    });
    big = { p, c, root };
    drawBig();
    add(document.body, root);
    root.showModal();
    navigator.wakeLock?.request("screen").then((lock) => {
      if (root.open) awake = lock;
      else lock.release();
    }).catch(() => {});
  }
  return { panel };
}
