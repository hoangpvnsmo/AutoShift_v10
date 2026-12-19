export function dayText(day?: string | null) {
  return day?.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1") ?? "";
}

export function datesInText(text: string) {
  return text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, dayText);
}

export function isoDay(text: string) {
  const clean = text.trim();
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(clean)) return "";
  const day = clean.split("/").reverse().join("-");
  return Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day) ? day : "";
}

const vietnam = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function dateText(value?: string | null) {
  if (!value) return "—";
  if (value.length === 10) return dayText(value);
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : value + "Z");
  return Number.isFinite(date.getTime()) ? vietnam.format(date) : "—";
}

export type ShiftHours = Record<string, {
  start: string; end: string; start_day_offset: number; end_day_offset: number;
}>;

function clock(time: string, offset: number) {
  return time.replace(/^0/, "").replace(":", "h") +
    (offset < 0 ? " (hôm trước)" : offset > 0 ? " (hôm sau)" : "");
}

export function shiftText(code: string, hours?: ShiftHours) {
  const labels = ["", "Ca đêm", "Ca ngày", "Ca chiều"];
  return code.split(",").map(id => {
    const h = hours?.[id];
    const label = labels[Number(id)];
    if (!label || !h?.start || !h.end) return label || "";
    return label + " từ " + clock(h.start, h.start_day_offset) + " - " + clock(h.end, h.end_day_offset);
  }).join("\n");
}
