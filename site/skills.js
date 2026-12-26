// Skills checklist (D4, docs/gold-star-plan.md): three visible tiers (Recreational Fundamentals, Intermediate,
// Competitive) plus Goalie, player self-check statuses, and private coach notes per player/skill.
import { isStaff, S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const TIERS = [
  { id: "recreational", label: "Recreational Fundamentals" },
  { id: "intermediate", label: "Intermediate" },
  { id: "competitive", label: "Competitive" },
  { id: "goalie", label: "Goalie" },
];

const STATUSES = [
  ["not_yet", "Not yet"],
  ["working", "Working on it"],
  ["comfortable", "Comfortable"],
];

export async function readSkills() {
  return await rpc("my_skills");
}

export function skillsPage(act) {
  const data = S.skills || { skills: [], statuses: {}, notes: {} };
  const state = {
    tier: "recreational",
    coachPlayerId: "",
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

  async function loadCoachPlayer(playerId) {
    state.coachPlayerId = playerId;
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
        state.coachData = await rpc("coach_player_skills", { p_player: playerId });
        draw();
      },
      () => (noteText.trim() ? "Private coach note saved." : "Coach note cleared."),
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
        placeholder: "Add a private note only this player and coaches can see…",
        value: noteObj?.note || "",
        "aria-label": "Coach note for " + skill.title,
      })
      : null;

    return h(
      "article",
      { class: "skill-card" },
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
          h("b", { text: "Coach note (private): " }),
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
              class: "btn sm primary",
              text: "Save note",
              onclick: () => saveCoachNote(state.coachPlayerId, skill.id, noteInput.value),
            }),
          ),
        )
        : null,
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
        h("div", { class: "eyebrow", text: "Coach private notes" }),
        h(
          "div",
          { class: "row skill-coach-row" },
          h("input", {
            class: "skill-id-in",
            type: "text",
            placeholder: "Player ID (UUID) to review & leave private notes",
            value: state.coachPlayerId,
            "aria-label": "Player ID for coach notes",
            onchange: (e) => {
              state.coachPlayerId = e.target.value.trim();
            },
          }),
          h("button", {
            class: "btn sm",
            text: "Load player",
            onclick: () => loadCoachPlayer(state.coachPlayerId),
          }),
          state.coachData
            ? h("button", {
              class: "btn sm ghost",
              text: "My checklist",
              onclick: () => loadCoachPlayer(""),
            })
            : null,
        ),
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
      tierSkills.length
        ? h("div", { class: "skill-list" }, tierSkills.map((s) => skillCard(s, statuses, notes, !!state.coachData)))
        : h("div", { class: "empty", text: "No skills in this tier yet." }),
    );
  }

  draw();
  return [
    h("a", { href: "#practices", class: "link", text: "← Practices" }),
    h("h2", { class: "page-title", text: "Skills checklist" }),
    root,
  ];
}
