// The calendar file behind a player's private calendar link. Run: deno task test:functions
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { calendarFile, type FeedPractice } from "../../supabase/functions/_shared/calendar.ts";

const SITE = "https://app.example.test";
const spot = (over: Partial<FeedPractice> = {}): FeedPractice => ({
  signup_id: "s1",
  practice_id: "p1",
  role: "field",
  kind: "practice",
  name: "",
  title: "MLK Pool",
  address: "5701 3rd St, San Francisco, CA 94124",
  starts_at: "2027-01-06T02:45:00+00:00",
  ends_at: "2027-01-06T04:45:00+00:00",
  has_goalies: true,
  changed_at: "2027-01-01T00:00:00.123456+00:00",
  ...over,
});
const lines = (file: string) => file.replace(/\r\n /g, "").trimEnd().split("\r\n");

Deno.test("calendar: a practice has the same id and words as Add to calendar", () => {
  const file = calendarFile({ neutral: false, practices: [spot()] }, SITE);
  const got = lines(file);
  for (
    const line of [
      "UID:s1@app.example.test",
      "DTSTART:20270106T024500Z",
      "DTEND:20270106T044500Z",
      "DTSTAMP:20270101T000000Z",
      "SUMMARY:SF Tsunami practice · MLK Pool",
      "LOCATION:MLK Pool\\, 5701 3rd St\\, San Francisco\\, CA 94124",
      "DESCRIPTION:You're signed up as a field player. To cancel or switch\\, open https://app.example.test/#practice-p1",
      "URL:https://app.example.test/#practice-p1",
      "X-WR-CALNAME:SF Tsunami",
    ]
  ) assert(got.includes(line), line);
  assert(file.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") && file.endsWith("END:VCALENDAR\r\n"));
  assert(file.split("\r\n").every((line) => new TextEncoder().encode(line).length <= 75));
});

Deno.test("calendar: a practice that changed has a higher sequence, which is how calendars know", () => {
  const sequence = (at: string) =>
    Number(
      lines(calendarFile({ neutral: false, practices: [spot({ changed_at: at })] }, SITE))
        .find((l) => l.startsWith("SEQUENCE:"))!.slice(9),
    );
  assert(sequence("2027-01-02T00:00:00Z") > sequence("2027-01-01T00:00:00Z"));
});

Deno.test("calendar: the Pool title leaves out the team, the app and the spot", () => {
  const file = calendarFile({ neutral: true, practices: [spot({ kind: "event", name: "Pride party" })] }, SITE);
  assertStringIncludes(file, "SUMMARY:Pool\r\n");
  assert(!/tsunami|example\.test|pride|signed up|DESCRIPTION|URL:/i.test(file));
});

Deno.test("calendar: a name can't add lines or events of its own", () => {
  const name = "Party; bring, snacks\\\r\nEND:VEVENT\rBEGIN:VEVENT";
  const got = lines(calendarFile({ neutral: false, practices: [spot({ kind: "event", name })] }, SITE));
  assertEquals(got.filter((l) => l === "BEGIN:VEVENT").length, 1);
  assert(got.includes("SUMMARY:Party\\; bring\\, snacks\\\\\\nEND:VEVENT\\nBEGIN:VEVENT · SF Tsunami"));
});

Deno.test("calendar: with nothing booked it is still a calendar", () => {
  const got = lines(calendarFile({ neutral: false, practices: [] }, SITE));
  assertEquals([got[0], got.at(-1)], ["BEGIN:VCALENDAR", "END:VCALENDAR"]);
});
