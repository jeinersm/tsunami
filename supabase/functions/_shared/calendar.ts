// A player's booked practices as an iCalendar file (RFC 5545), for the calendar link on their Account page. The wording
// and ids match the single-practice file the site makes ("Add to calendar", site/booking.js). No secrets or clients,
// so tests can import it without any environment.
export type FeedPractice = {
  signup_id: string;
  practice_id: string;
  role: string;
  kind: string;
  name: string;
  title: string;
  address: string;
  starts_at: string;
  ends_at: string;
  has_goalies: boolean;
  changed_at: string;
};
export type Feed = { neutral: boolean; practices: FeedPractice[] };

const KIND: Record<string, string> = {
  practice: "practice",
  event: "event",
  olympic_club: "Olympic Club session",
  bootcamp: "bootcamp",
};
const stamp = (at: string) => new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const escaped = (text: string) =>
  text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");

// A line longer than 75 bytes continues on the next line after a space.
function fold(line: string): string {
  const encoder = new TextEncoder();
  let out = "", bytes = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (bytes + size > 75) {
      out += "\r\n ";
      bytes = 1;
    }
    out += character;
    bytes += size;
  }
  return out;
}

function eventLines(p: FeedPractice, neutral: boolean, siteUrl: string): string[] {
  const url = `${siteUrl}/#practice-${p.practice_id}`;
  const role = p.has_goalies ? `You're signed up as ${p.role === "goalie" ? "a goalie" : "a field player"}. ` : "";
  const title = p.kind !== "practice" && p.name
    ? `${p.name} · SF Tsunami`
    : `SF Tsunami ${KIND[p.kind] ?? "practice"} · ${p.title}`;
  return [
    "BEGIN:VEVENT",
    `UID:${p.signup_id}@${neutral ? "pool.local" : new URL(siteUrl).hostname}`,
    `SEQUENCE:${Math.floor(Date.parse(p.changed_at) / 1000) % 2147483647}`,
    `DTSTAMP:${stamp(p.changed_at)}`,
    `DTSTART:${stamp(p.starts_at)}`,
    `DTEND:${stamp(p.ends_at)}`,
    `SUMMARY:${neutral ? "Pool" : escaped(title)}`,
    `LOCATION:${escaped([p.title, p.address].filter(Boolean).join(", "))}`,
    ...(neutral ? [] : [`DESCRIPTION:${escaped(`${role}To cancel or switch, open ${url}`)}`, `URL:${url}`]),
    "END:VEVENT",
  ];
}

export function calendarFile(feed: Feed, siteUrl: string): string {
  const { neutral, practices } = feed;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    neutral ? "PRODID:-//Pool//Calendar//EN" : "PRODID:-//SF Tsunami//Practice signup//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${neutral ? "Pool" : "SF Tsunami"}`,
    // How often to ask again. Apple and Outlook read these; Google keeps its own schedule.
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
    ...practices.flatMap((p) => eventLines(p, neutral, siteUrl)),
    "END:VCALENDAR",
  ].map(fold).join("\r\n") + "\r\n";
}
