// A player's bookings as an iCalendar file (RFC 5545), for the calendar link on their Account page. The
// wording and ids of a practice match the single-practice file the site makes ("Add to calendar", site/booking.js). No secrets or clients,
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
// Someone on the roster. Its days have no times.
export type FeedTournament = {
  id: string;
  role: string;
  name: string;
  pool_name: string | null;
  starts_on: string;
  ends_on: string;
};
// A club event someone said they're going to, or took a shift at.
export type FeedEvent = { id: string; title: string; place: string; starts_at: string; ends_at: string };
export type Feed = {
  neutral: boolean;
  practices: FeedPractice[];
  tournaments: FeedTournament[];
  events: FeedEvent[];
};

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

type Entry = {
  id: string;
  changedAt: string;
  when: string[];
  title: string;
  place: string;
  details: string;
  url: string;
};

// Neutral entries carry no words about the team, and none that lead to it.
const lines = (e: Entry, neutral: boolean, siteUrl: string): string[] => [
  "BEGIN:VEVENT",
  `UID:${e.id}@${neutral ? "pool.local" : new URL(siteUrl).hostname}`,
  `SEQUENCE:${Math.floor(Date.parse(e.changedAt) / 1000) % 2147483647}`,
  `DTSTAMP:${stamp(e.changedAt)}`,
  ...e.when,
  `SUMMARY:${escaped(e.title)}`,
  ...(e.place ? [`LOCATION:${escaped(e.place)}`] : []),
  ...(neutral ? [] : [`DESCRIPTION:${escaped(e.details)}`, `URL:${e.url}`]),
  "END:VEVENT",
];
const times = (startsAt: string, endsAt: string) => [`DTSTART:${stamp(startsAt)}`, `DTEND:${stamp(endsAt)}`];

function practice(p: FeedPractice, neutral: boolean, siteUrl: string): Entry {
  const url = `${siteUrl}/#practice-${p.practice_id}`;
  const role = p.has_goalies ? `You're signed up as ${p.role === "goalie" ? "a goalie" : "a field player"}. ` : "";
  const title = p.kind !== "practice" && p.name
    ? `${p.name} · SF Tsunami`
    : `SF Tsunami ${KIND[p.kind] ?? "practice"} · ${p.title}`;
  return {
    id: p.signup_id,
    changedAt: p.changed_at,
    when: times(p.starts_at, p.ends_at),
    title: neutral ? "Pool" : title,
    place: [p.title, p.address].filter(Boolean).join(", "),
    details: `${role}To cancel or switch, open ${url}`,
    url,
  };
}

// The database keeps no time of the last change for these two, so each answer counts as the newest one.
function tournament(t: FeedTournament, neutral: boolean, siteUrl: string, now: string): Entry {
  const url = `${siteUrl}/#tournaments/${t.id}`;
  const day = (date: string, add = 0) =>
    new Date(Date.parse(`${date}T00:00:00Z`) + add * 86400e3).toISOString().slice(0, 10).replaceAll("-", "");
  return {
    id: t.id,
    changedAt: now,
    // An all-day entry ends on the day after its last day.
    when: [`DTSTART;VALUE=DATE:${day(t.starts_on)}`, `DTEND;VALUE=DATE:${day(t.ends_on, 1)}`],
    title: neutral ? "Pool" : `${t.name} · SF Tsunami`,
    place: t.pool_name ?? "",
    details: `You're on the roster as ${t.role === "goalie" ? "a goalie" : "a field player"}. For details, open ${url}`,
    url,
  };
}

// The place of a social can say as much as its title, so a neutral entry leaves both out.
function clubEvent(e: FeedEvent, neutral: boolean, siteUrl: string, now: string): Entry {
  const url = `${siteUrl}/#events`;
  return {
    id: e.id,
    changedAt: now,
    when: times(e.starts_at, e.ends_at),
    title: neutral ? "Plans" : `${e.title} · SF Tsunami`,
    place: neutral ? "" : e.place,
    details: `For details, or if you can't make it, open ${url}`,
    url,
  };
}

export function calendarFile(feed: Feed, siteUrl: string, now = new Date().toISOString()): string {
  const { neutral } = feed;
  const entries = [
    ...feed.practices.map((p) => practice(p, neutral, siteUrl)),
    ...feed.tournaments.map((t) => tournament(t, neutral, siteUrl, now)),
    ...feed.events.map((e) => clubEvent(e, neutral, siteUrl, now)),
  ];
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
    ...entries.flatMap((e) => lines(e, neutral, siteUrl)),
    "END:VCALENDAR",
  ].map(fold).join("\r\n") + "\r\n";
}
