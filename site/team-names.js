// @ts-check
// A playful name beside each cap color. A practice always gets the same set, so everyone sees the same names.
import { isoDay } from "./view-helpers.js?v=__BUILD__";

export const TEAM_NAMES = [
  ["Dorothys", "Blanches", "Roses", "Sophias"],
  ["Death Drops", "Lip Syncs", "Wig Reveals", "Duckwalks"],
  ["Carabiners", "Flannels", "Subarus", "Cuffed Jeans"],
  ["Chers", "Dollys", "Gagas", "Madonnas"],
  ["Sirens", "Sea Witches", "Mermaids", "Krakens"],
  ["Elphabas", "Glindas", "Velmas", "Roxies"],
  ["Iced Coffees", "Oat Milk Lattes", "Matchas", "Cold Brews"],
  ["Main Characters", "Plot Twists", "Scene Stealers", "Season Finales"],
];

/**
 * The name for a cap color, or "" in the weeks of Trans Day of Remembrance and World AIDS Day.
 * @param {{ id: string, start: number, raw: { team_colors?: string[] | null } }} p @param {string | null} color
 */
export function campName(p, color) {
  const place = p.raw.team_colors?.indexOf(color || "") ?? -1, day = isoDay(p.start).slice(5);
  if (place < 0 || (day >= "11-14" && day <= "11-20") || (day >= "11-25" && day <= "12-01")) return "";
  let n = 0;
  for (const letter of p.id) n = (n * 31 + letter.charCodeAt(0)) >>> 0;
  return TEAM_NAMES[n % TEAM_NAMES.length][place] || "";
}
