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

export const workPeriods = { past: "Thực tế", future: "Tương lai", annual: "Tổng năm" };
export function periodText(report: import("./types").Report, period: keyof typeof workPeriods) {
  const { year, today, months, proposed, missing } = report;
  const monthNum = report.period?.length === 7 ? Number(report.period.slice(5)) : null;
  const start = monthNum ? `${report.period}-01` : `${year}-01-01`;
  const end = monthNum
    ? new Date(Date.UTC(year, monthNum, 0)).toISOString().slice(0, 10)
    : `${year}-12-31`;
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  const from = period === "future" && today > start ? today : start;
  const to = period === "past" && yesterday < end ? yesterday : end;
  if (from > to) {
    const scope = monthNum ? `Tháng ${String(monthNum).padStart(2, "0")}/${year}` : "Năm này";
    return period === "past" ? `${scope} chưa bắt đầu.` : `${scope} đã kết thúc.`;
  }
  let source = period === "past" ? "Lịch thực tế" : "Thực tế + Tương lai";
  if (period === "future") {
    const groups = new Map<string, number[]>();
    const last = monthNum ?? 12;
    for (let i = Number(from.slice(5, 7)); i <= last; i++) {
      const month = year + "-" + String(i).padStart(2, "0");
      const key = months.includes(month) ? "Thực tế" : proposed.includes(month) ? "Dự kiến" : "Kế hoạch năm";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(i);
    }
    source = [...groups].map(([key, list]) => key + " tháng " + list.join(", ")).join(" · ");
  } else if (missing.length) {
    source += " · Chưa tính ngày đã qua thiếu lịch thực tế ở tháng " + missing.map(m => m.slice(5)).join(", ");
  }
  return dayText(from) + " – " + dayText(to) + " · " + source;
}
