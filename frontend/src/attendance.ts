export type Rows = Record<number, string[]>;
export interface Person {
  id: number;
  name: string;
  title: string;
  display_order?: number;
  shift: boolean;
  source: string[];
  base: string[];
}
export interface Month {
  pending?: { id: number };
  people: Person[];
  days: { date: string; weekday: number }[];
  quota_override?: number | null;
  defaults: string[];
  stamp: number;
  revision: number;
  saved: null | { holidays: string[]; rows: Rows };
}
export interface Duty {
  id: number;
  name: string;
  hours: number[];
  note: string;
}
export const labels: Record<string, string> = {
  "1": "C3",
  "2": "C2",
  "3": "C1",
  "+": "+",
  P: "P",
  L: "L",
  "": "",
};
export const codes = ["3", "2", "1", "+", "P", "L"];
export function totals(row: string[], quota: number) {
  const counts = codes.map((c) => row.filter((x) => x === c).length);
  const total = counts.slice(0, 4).reduce((a, b) => a + b, 0),
    target = quota - counts[4];
  return [...counts, total, target, total - target];
}
export function holidayRows(dates: string[], months: Month[], hours: number) {
  const result = new Map<number, Duty>();
  const rank = new Map(
    months.flatMap((m) =>
      m.people.map(
        (p) => [p.id, p.display_order ?? Number.MAX_SAFE_INTEGER] as const,
      ),
    ),
  );
  dates.forEach((date, i) => {
    const m = months.find(
      (m) => m.days[0].date.slice(0, 7) === date.slice(0, 7),
    )!;
    for (const p of m.people) {
      if (!p.shift) continue;
      const c = p.source[m.days.findIndex((d) => d.date === date)];
      const n = c === "1,3" ? 2 : ["1", "2", "3"].includes(c) ? 1 : 0;
      if (!n) continue;
      const row = result.get(p.id) ?? {
        id: p.id,
        name: p.name,
        hours: dates.map(() => 0),
        note: "",
      };
      row.hours[i] = n * hours;
      result.set(p.id, row);
    }
  });
  return [...result.values()].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
}
