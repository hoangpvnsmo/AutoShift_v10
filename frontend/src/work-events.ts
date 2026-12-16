export type Person = {
  key: string;
  id: number;
  name: string;
  title: string;
  first: number;
  last: number;
  orders?: Record<number,number>;
  conflict: boolean;
};
export type Member = { person: string; start: string; end: string; origin: string };
export type Activity = {
  start?: string;
  end?: string;
  id: string;
  name: string;
  code: "CT" | "DT";
  abroad: boolean | null;
  source: "manual" | "official" | "mixed";
  members: Member[];
};
export type Tracking = {
  revision: number;
  people: Person[];
  events: Activity[];
  canUndo: boolean;
  conflicts: number;
};
export const scopeLabel = (v: boolean | null) =>
  v === null ? "Chưa phân loại" : v ? "Nước ngoài" : "Trong nước";
export const dateLabel = (d: string) => d.split("-").reverse().join("/");
export const bounds = (e: Activity) => [
  e.members[0].start,
  e.members.reduce((last, m) => (m.end > last ? m.end : last), ""),
];
export const span = (e: Activity) =>
  (e.start && e.end ? [e.start, e.end] : bounds(e)).map(dateLabel).join(" – ");
export const personLabel = (p: Person) =>
  p.name + (p.conflict ? " · #" + p.id + " (" + p.first + "–" + p.last + ")" : "");
export const duration = (start: string, end: string) => 1 + (Date.parse(end) - Date.parse(start)) / 86400000;

export function matrix(
  data: Tracking,
  filter: { from: number; to: number; person: string; title: string; code: string; scope: string },
) {
  const { from, to, person, title, code, scope } = filter;
  const lo = from + "-01-01",
    hi = to + "-12-31";
  const years = Array.from({ length: Number(to) - Number(from) + 1 }, (_, i) => from + i);
  const rows = data.people
    .filter((p) => (!person || p.key === person) && (!title || p.title === title))
    .sort((a,b)=>(a.orders?.[to] ?? Infinity)-(b.orders?.[to] ?? Infinity) || a.id-b.id)
    .map((p) => ({
      p,
      ct: 0,
      dt: 0,
      ctDays: 0,
      dtDays: 0,
      nn: 0,
      unknown: 0,
      years: years.map(() => 0),
      cells: new Map<string, string[]>(),
    }));
  const people = new Map(rows.map((row) => [row.p.key, row]));
  const foreign = new Set<string>();
  const events = data.events.filter((e) => {
    if ((code && code !== e.code) || (scope && scope !== String(e.abroad))) return false;
    const seen = new Set<string>(), starts = new Map<string, string>();
    for (const m of e.members) {
      if (!starts.has(m.person)) starts.set(m.person, m.start);
      const row = people.get(m.person);
      if (!row || m.end < lo || m.start > hi) continue;
      const days = duration(m.start < lo ? lo : m.start, m.end > hi ? hi : m.end);
      if (e.code === "CT") row.ctDays += days;
      else row.dtDays += days;
      if (!seen.has(m.person)) {
        seen.add(m.person);
        row.cells.set(e.id, []);
        if (e.code === "CT") row.ct++;
        else row.dt++;
        if (e.abroad === null) row.unknown++;
        if (e.abroad) {
          const index = Number(starts.get(m.person)!.slice(0, 4)) - from;
          if (index >= 0) {
            row.nn++;
            row.years[index]++;
            foreign.add(e.id);
          }
        }
      }
      row.cells.get(e.id)!.push(dateLabel(m.start) + " – " + dateLabel(m.end));
    }
    return !!seen.size;
  });
  return { rows, years, events, foreignCount: foreign.size };
}

export function suggestions(events: Activity[]) {
  const pairs: Activity[][] = [];
  for (let i = 0; i < events.length; i++) {
    const a = events[i],
      end = bounds(a)[1];
    for (let j = i + 1; j < events.length; j++) {
      const b = events[j];
      if (Date.parse(b.members[0].start) - Date.parse(end) > 86400000) break;
      if (
        a.code !== b.code ||
        a.abroad !== b.abroad ||
        (!a.id.startsWith("auto-") && !b.id.startsWith("auto-"))
      )
        continue;
      const words = (s: string) =>
        s
          .toLowerCase()
          .split(/[^\p{L}\d]+/u)
          .filter((x) => x.length > 1);
      const match = words(a.name).some((w) => words(b.name).includes(w));
      if (match || a.members[0].start === b.members[0].start) pairs.push([a, b]);
    }
  }
  return pairs;
}
