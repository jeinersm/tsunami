// @ts-check
// Skills checklist: three visible tiers (Recreational Fundamentals, Intermediate,
// Competitive) plus Goalie, player self-check statuses, and private coach notes per player/skill.
import { isStaff, S } from "./app-state.js?v=__BUILD__";
import { similarNote } from "./search-words.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { videoClipsBlock } from "./video-clips.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const TIERS = [
  { id: "recreational", label: "Recreational Fundamentals" },
  { id: "intermediate", label: "Intermediate" },
  { id: "competitive", label: "Competitive" },
  { id: "goalie", label: "Goalie" },
];

export const STATUSES = [
  ["not_yet", "Not yet"],
  ["working", "Working on it"],
  ["comfortable", "Comfortable"],
];

export async function readSkills() {
  return await rpc("my_skills");
}

// The tier, the player and any note being written, kept while the page redraws around a save.
let kept = null;
addEventListener("hashchange", () => {
  kept = null;
});
export function skillsPage(act) {
  const data = S.skills || { skills: [], statuses: {}, notes: {} }, who = S.session?.user.id;
  const state = kept?.who === who && kept.link === S.skillId ? kept : kept = {
    who,
    link: S.skillId,
    typed: {},
    tier: data.skills.find((s) => s.id === S.skillId)?.tier || "recreational",
    coachQuery: "",
    coachHits: [],
    coachPlayerId: "",
    coachPlayerName: "",
    coachData: null,
    coachError: null,
  };
  const root = h("section", { class: "panel skills-panel", id: "skills-page" });

  function setStatus(skillId, status) {
    act(async () => {
      await rpc("set_my_skill_status", { p_skill: skillId, p_status: status });
      data.statuses = { ...data.statuses, [skillId]: status };
      draw();
    });
  }

  async function findCoachPlayers() {
    const q = state.coachQuery.trim();
    state.coachError = null;
    if (q.length < 2) {
      state.coachHits = [];
      state.coachError = "Type at least 2 characters to search.";
      draw();
      return;
    }
    try {
      state.coachHits = (await rpc("staff_find_players", { p_query: q })) || [];
      if (!state.coachHits.length) {
        state.coachError = "No matching players found.";
      }
    } catch (e) {
      state.coachHits = [];
      state.coachError = e.message || "Couldn't search players.";
    }
    draw();
  }

  async function loadCoachPlayer(playerId, playerName = "") {
    state.coachPlayerId = playerId;
    state.coachPlayerName = playerName;
    state.coachHits = [];
    state.coachError = null;
    if (!playerId) {
      state.coachData = null;
      draw();
      return;
    }
    try {
      state.coachData = await rpc("coach_player_skills", { p_player: playerId });
    } catch (e) {
      state.coachData = null;
      state.coachError = e.message || "Couldn't load player skills.";
    }
    draw();
  }

  function saveCoachNote(playerId, skillId, noteText) {
    act(
      async () => {
        await rpc("coach_set_skill_note", { p_player: playerId, p_skill: skillId, p_note: noteText });
        delete state.typed[playerId + skillId];
        state.coachData = await rpc("coach_player_skills", { p_player: playerId });
        draw();
      },
      () => (noteText.trim() ? "Private note saved." : "Private note cleared."),
    );
  }

  function skillCard(skill, statuses, notes, coachMode) {
    const current = statuses[skill.id] || "not_yet";
    const noteObj = notes[skill.id];
    const noteInput = coachMode
      ? h("textarea", {
        class: "skill-note-in",
        rows: 2,
        maxLength: 600,
        placeholder: "Add a private note only this player, the PDC and admins can see…",
        value: state.typed[state.coachPlayerId + skill.id] ?? noteObj?.note ?? "",
        oninput: (e) => {
          state.typed[state.coachPlayerId + skill.id] = e.target.value;
        },
        "aria-label": "Private note for " + skill.title,
      })
      : null;

    return h(
      "article",
      { class: "skill-card", id: "skill-" + skill.id },
      h(
        "div",
        { class: "row skill-head" },
        h("h3", { text: skill.title }),
        h("span", { class: "chip", text: skill.category }),
      ),
      h("p", { class: "muted", text: skill.summary }),
      coachMode
        ? h(
          "p",
          { class: "muted" },
          "Player status: ",
          h("b", { text: (STATUSES.find(([k]) => k === current) || STATUSES[0])[1] }),
        )
        : h(
          "div",
          { class: "row skill-status", role: "group", "aria-label": "Status for " + skill.title },
          STATUSES.map(([key, text]) =>
            h("button", {
              class: "btn sm",
              text,
              "aria-pressed": String(current === key),
              onclick: () => setStatus(skill.id, key),
            })
          ),
        ),
      !coachMode && noteObj?.note
        ? h(
          "div",
          { class: "msg info skill-note" },
          h("b", { text: "Private note: " }),
          noteObj.note,
        )
        : null,
      coachMode
        ? h(
          "div",
          { class: "skill-coach-edit" },
          noteInput,
          h(
            "div",
            { class: "row end" },
            noteObj?.note
              ? h("button", {
                class: "btn sm ghost",
                text: "Clear note",
                onclick: () => saveCoachNote(state.coachPlayerId, skill.id, ""),
              })
              : null,
            h("button", {
              class: "btn sm",
              text: "Save note",
              onclick: () => saveCoachNote(state.coachPlayerId, skill.id, noteInput.value),
            }),
          ),
        )
        : null,
      videoClipsBlock({ kind: "skill", targetId: skill.id, act }),
    );
  }

  function draw() {
    const activeData = state.coachData || data;
    const allSkills = activeData.skills || [];
    const tierSkills = allSkills.filter((s) => s.tier === state.tier);
    const statuses = activeData.statuses || {};
    const notes = activeData.notes || {};
    const doneCount = tierSkills.filter((s) => statuses[s.id] === "comfortable").length;
    const activeTier = TIERS.find((t) => t.id === state.tier) || TIERS[0];

    const coachBar = isStaff()
      ? h(
        "div",
        { class: "skill-coach-bar" },
        h("div", { class: "eyebrow", text: "Private notes" }),
        h(
          "form",
          {
            class: "row skill-coach-row",
            onsubmit: (e) => {
              e.preventDefault();
              findCoachPlayers();
            },
          },
          h("input", {
            class: "skill-id-in",
            type: "search",
            placeholder: "Search player by name or email",
            value: state.coachQuery,
            "aria-label": "Search for a player to write notes about",
            oninput: (e) => {
              state.coachQuery = e.target.value;
            },
          }),
          h("button", {
            class: "btn sm",
            type: "submit",
            text: "Find player",
          }),
          state.coachData
            ? h("button", {
              class: "btn sm ghost",
              type: "button",
              text: "My checklist",
              onclick: () => loadCoachPlayer(""),
            })
            : null,
        ),
        similarNote(state.coachQuery, state.coachHits),
        state.coachHits.length
          ? h(
            "div",
            { class: "row" },
            state.coachHits.map((p) => {
              const name = [p.first_name, p.last_name].filter(Boolean).join(" ").trim() || p.email || p.id;
              return h("button", {
                class: "btn sm ghost",
                text: name,
                onclick: () => loadCoachPlayer(p.id, name),
              });
            }),
          )
          : null,
        state.coachData && state.coachPlayerName
          ? h("p", { class: "muted", text: "Reviewing " + state.coachPlayerName })
          : null,
        state.coachError ? h("p", { class: "msg err", text: state.coachError }) : null,
      )
      : null;

    fill(
      root,
      coachBar,
      h(
        "div",
        { class: "skill-tabs", role: "group", "aria-label": "Skill tier" },
        TIERS.map((t) =>
          h("button", {
            class: "btn sm",
            text: t.label,
            "aria-pressed": String(t.id === state.tier),
            onclick: () => {
              state.tier = t.id;
              draw();
            },
          })
        ),
      ),
      h(
        "div",
        { class: "row skill-summary" },
        h("b", { text: activeTier.label }),
        h("span", { class: "muted", text: doneCount + " of " + tierSkills.length + " comfortable" }),
      ),
      !state.coachData && tierSkills.length && doneCount === tierSkills.length
        ? (() => {
          const nextTier = TIERS[TIERS.findIndex((t) => t.id === state.tier) + 1];
          return h(
            "div",
            { class: "stamp", role: "status" },
            h("b", { text: activeTier.label + " complete." }),
            nextTier
              ? h("button", {
                class: "btn sm",
                text: "Next tier",
                onclick: () => {
                  state.tier = nextTier.id;
                  draw();
                },
              })
              : null,
          );
        })()
        : null,
      tierSkills.length
        ? h("div", { class: "skill-list" }, tierSkills.map((s) => skillCard(s, statuses, notes, !!state.coachData)))
        : h("div", { class: "empty", text: "No skills in this tier yet." }),
    );
  }

  draw();
  return [
    h("a", { href: "#training", class: "link", text: "← Training" }),
    h("h2", { class: "page-title", text: "Skills checklist" }),
    root,
  ];
}
