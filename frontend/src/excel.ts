import { dayText, dateText } from "./dates.ts";
import ExcelJS from "exceljs";
import { Unzip, UnzipInflate, unzipSync, zipSync } from "fflate";
import type { MonthView, Roster } from "./types";

function requireValid(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

// Bound actual decompressed bytes before handing the workbook to ExcelJS.
function workbookBytes(bytes: Uint8Array) {
  const files: Record<string, Uint8Array> = Object.create(null);
  let total = 0,
    entries = 0;
  const zip = new Unzip((file) => {
    requireValid(++entries <= 512 && !file.name.includes(".."), "Cấu trúc Excel không hợp lệ.");
    if (!/\.(xml|rels)$/i.test(file.name)) return;
    const parts: Uint8Array[] = [];
    let size = 0;
    file.ondata = (err, data, last) => {
      if (err) throw err;
      total += data.length;
      requireValid(total <= 30 * 1024 * 1024, "Excel vượt 30 MB sau giải nén.");
      parts.push(data);
      size += data.length;
      if (!last) return;
      const out = new Uint8Array(size);
      let offset = 0;
      for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
      }
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(file.name)) {
        const xml = new TextDecoder().decode(out);
        requireValid(
          !/<(?:mergeCell|dimension)\b[^>]*ref="[^"]*:[A-Z]{3,}/i.test(xml) &&
            !/\br="[A-Z]+\d{5,}"/i.test(xml),
          "Bảng Excel quá lớn.",
        );
      }
      files[file.name] = out;
    };
    file.start();
  });
  zip.register(UnzipInflate);
  for (let i = 0; i < bytes.length; i += 4096)
    zip.push(bytes.subarray(i, i + 4096), i + 4096 >= bytes.length);
  requireValid(files["xl/workbook.xml"], "Không đọc được tệp .xlsx.");
  return zipSync(files, { level: 0 });
}

export async function readSchedule(file: File, month: string, reference: Roster) {
  requireValid(
    /\.xlsx$/i.test(file.name) && file.size > 0 && file.size <= 5 * 1024 * 1024,
    "Chọn tệp .xlsx tối đa 5 MB.",
  );
  const book = new ExcelJS.Workbook();
  try {
    const bytes = workbookBytes(new Uint8Array(await file.arrayBuffer()));
    await book.xlsx.load(bytes.buffer as ArrayBuffer, {
      ignoreNodes: ["mergeCells", "dataValidations", "drawing"],
    });
  } catch {
    throw new Error("Không đọc được .xlsx. Kiểm tra mẫu, mật khẩu và giới hạn 30 MB sau giải nén.");
  }
  const matches = book.worksheets.filter((s) => s.name === month || s.getCell("A1").text.includes(month));
  requireValid(matches.length === 1, "Cần đúng một bảng lịch tháng " + month);
  const sheet = matches[0];
  requireValid(sheet.rowCount <= 2000 && sheet.columnCount <= 200, "Bảng lịch quá lớn.");
  const head = [1, 2, 3, 4, 5].find((i) => sheet.getCell(i, 1).text.trim().toUpperCase() === "ID");
  requireValid(head, "Thiếu cột ID.");
  const cols = new Map<string, number>();
  sheet.getRow(head).eachCell((cell, col) => {
    if (col < 3) return;
    const v = cell.value;
    const day = cell.text.trim().split("\n")[0].trim();
    if (!(v instanceof Date) && !/^\d{1,2}$/.test(day)) return;
    const date = v instanceof Date ? v.toISOString().slice(0, 10) : month + "-" + day.padStart(2, "0");
    requireValid(
      Object.hasOwn(reference, date) && !cols.has(date),
      "Ngày sai hoặc trùng tại " + cell.address,
    );
    cols.set(date, col);
  });
  requireValid(cols.size === Object.keys(reference).length, "Thiếu cột ngày trong tháng.");
  const ids = new Set(Object.values(reference).flatMap((row) => Object.keys(row)));
  const schedule: Roster = Object.fromEntries(Object.keys(reference).map((d) => [d, {}]));
  for (let r = head + 1; r <= sheet.rowCount; r++) {
    const raw = sheet.getCell(r, 1).value;
    if (raw == null || !String(raw).trim()) continue;
    const id = Number(raw);
    requireValid(
      /^\d+$/.test(String(raw).trim()) && ids.delete(String(id)),
      "ID sai hoặc trùng ở dòng " + r,
    );
    for (const [date, col] of cols) {
      const cell = sheet.getCell(r, col),
        value = cell.value;
      const isFormula =
        value != null &&
        typeof value === "object" &&
        ("formula" in value || "sharedFormula" in value || "result" in value);
      requireValid(!isFormula, "Mã ca không hợp lệ hoặc có công thức tại " + cell.address);
      const text =
        value != null && typeof value === "object" && "richText" in value ? cell.text : String(value ?? "");
      const code =
        value === 1.3
          ? "1,3"
          : text.trim().toUpperCase().replaceAll("Đ", "D").replace("1, 3", "1,3") || "OFF";
      requireValid(
        ["1", "2", "3", "1,3", "OFF", "T", "DT", "CT", "LD", "P", "BKD"].includes(code),
        "Mã ca không hợp lệ hoặc có công thức tại " + cell.address,
      );
      if (Object.hasOwn(reference[date], id)) schedule[date][id] = code as Roster[string][number];
      else requireValid(code === "OFF", "Ô ngoài phạm vi lịch tại " + cell.address);
    }
  }
  requireValid(!ids.size, "Thiếu dòng nhân sự.");
  return schedule;
}

const ink = "203E53",
  navy = "0B4EA2",
  weekend = "E9F3FB";
const fill = (color: string): ExcelJS.FillPattern => ({
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FF" + color },
  bgColor: { argb: "FF" + color },
});
const edge = { style: "thin" as const, color: { argb: "FFB7C3CE" } };
const border = { top: edge, bottom: edge, left: edge, right: edge };

// V9 SUMPRODUCT masks count a double shift once per duty, including decimal-comma pastes.
function mask(range: string, shift?: number) {
  const terms = (shift ? [shift] : [1, 2, 3]).map((n) => "(" + range + '&""="' + n + '")');
  if (shift !== 2) terms.push("(SUBSTITUTE(" + range + '&""," ","")="1,3")', "(" + range + "=1.3)");
  return terms.length === 1 ? "--" + terms[0] : "--((" + terms.join("+") + ")>0)";
}

function addChecks(sheet: ExcelJS.Worksheet, view: MonthView, people: MonthView["employees"]) {
  if (!people.length) return;
  const { days, checks } = view;
  const meta = sheet.workbook.addWorksheet("Quy tắc Excel", { state: "hidden" });
  meta.addRow(["ID", "Điều độ viên"]);
  for (const p of people) meta.addRow([p.id, p.name]);
  const end = people.length + 1;
  const col = (i: number) => sheet.getColumn(i).letter;
  const lookup = (label: string, values: (id: number) => string | number, src: number, dst: number) => {
    meta.getCell(1, src).value = label;
    meta.getCell(1, dst).value = label + " theo hàng lịch";
    people.forEach((p, i) => {
      meta.getCell(i + 2, src).value = values(p.id);
      meta.getCell(i + 2, dst).value = {
        formula: `VLOOKUP('${view.month}'!$A${i + 3},$A$2:$${col(src)}$${end},${src},FALSE)`,
      };
    });
    return `'Quy tắc Excel'!$${col(dst)}$2:$${col(dst)}$${end}`;
  };
  const leaders = new Map<string, string>();
  let extra = 7;
  const previous = checks?.previous ?? view.previous ?? {};
  const missing = !Object.keys(previous).length;
  let prior = lookup(
    "Ca ngày trước tháng (0 = chưa có lịch)",
    (id) => previous[id] ?? (missing ? 0 : "OFF"),
    4,
    6,
  );
  const start = sheet.rowCount + 1;
  const labels = ["Check_ĐĐVPT", "Check_gối ca (rule 2)", "Tổng số ca 1", "Tổng số ca 2", "Tổng số ca 3"];
  const following = checks?.following;
  const next = new Date(Date.parse(days.at(-1)!.date) + 86400000).toISOString().slice(0, 10);
  if (following && Object.keys(following).length && checks?.rules.overlap !== "off")
    labels.push("Gối ca " + dayText(next));
  for (const label of labels) {
    const row = sheet.addRow([null, label]);
    row.height = missing && label === labels[1] ? 34 : 22;
    row.getCell(2).font = { size: 11, color: { argb: "FF" + ink } };
  }
  const good = fill("C6EFCE"),
    bad = fill("FFC7CE");
  const status = (
    r: number,
    c: number,
    current: string,
    other: string,
    threshold: number[],
    noPrior = false,
  ) => {
    const tests = threshold.map((n, i) => `SUMPRODUCT(${mask(current, i + 1)},${other})<${n}`);
    const fail = noPrior ? `IF(COUNTIF(${prior},0)>0,"Chưa có lịch","Thiếu")` : '"Thiếu"';
    sheet.getCell(r, c).value = { formula: `IF(OR(${tests.join(",")}),${fail},"OK")` };
  };
  const partners = Number(checks?.rules.partners ?? 1);
  const counts = new Map<string, string[]>();
  days.forEach((d, i) => {
    requireValid(d.staffing && d.leader_ids, "Thiếu định biên ngày " + d.date);
    const c = i + 3,
      current = `${col(c)}$3:${col(c)}$${end + 1}`;
    const ids = d.leader_ids,
      key = ids.join(",");
    if (!leaders.has(key)) {
      const src = i ? extra : 3;
      leaders.set(
        key,
        lookup(
          i ? "Phụ trách từ " + d.date : "ĐĐV phụ trách",
          (id) => Number(ids.includes(id)),
          src,
          i ? src + 1 : 5,
        ),
      );
      if (i) extra += 2;
    }
    if (checks?.rules.leader === "off") sheet.getCell(start, c).value = "Tắt";
    else
      status(
        start,
        c,
        current,
        leaders.get(key)!,
        d.staffing.map((q) => q.leaders),
      );
    if (checks?.rules.overlap === "off") sheet.getCell(start + 1, c).value = "Tắt";
    else status(start + 1, c, current, mask(prior), d.staffing.map(q=>q.partners??partners), !i && missing);
    d.staffing.forEach((q, j) => {
      const cell = sheet.getCell(start + 2 + j, c);
      cell.value = { formula: `SUMPRODUCT(${mask(current, j + 1)})` };
      const k = (q.exact == null ? "min" : "eq") + ":" + (q.exact ?? q.minimum);
      if (!counts.has(k)) counts.set(k, []);
      counts.get(k)!.push(cell.address);
    });
    prior = current;
  });
  const last = days.length + 2;
  if (labels.length > 5) {
    const range = lookup(next, (id) => following![id] ?? "OFF", extra, extra + 1);
    status(start + 5, last, range, mask(prior), Array.isArray(checks?.rules.nextPartners) ? checks.rules.nextPartners : [partners, partners, partners]);
  }
  for (let r = start; r < start + labels.length; r++) {
    for (let c = 3; c <= last; c++) {
      const cell = sheet.getCell(r, c);
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.font = { size: 11, color: { argb: "FF" + ink } };
    }
    if (r === start || r === start + 1 || r === start + 5)
      sheet.addConditionalFormatting({
        ref: `C${r}:${col(last)}${r}`,
        rules: ["OK", "Thiếu", "Chưa có lịch"].map((v, i) => ({
          type: "expression",
          priority: i + 1,
          formulae: [`C${r}="${v}"`],
          style: { fill: [good, bad, fill("FFF2CC")][i] },
        })),
      });
  }
  if (checks?.rules.staffing !== "off")
    for (const [k, cells] of counts) {
      const [kind, n] = k.split(":");
      sheet.addConditionalFormatting({
        ref: counts.size === 1 ? "C" + (start + 2) + ":" + col(last) + (start + 4) : cells.join(" "),
        rules: [
          {
            type: "cellIs",
            priority: 4,
            operator: (kind === "eq" ? "notEqual" : "lessThan") as ExcelJS.CellIsOperators,
            formulae: [n],
            style: { fill: bad },
          },
          {
            type: "cellIs",
            priority: 5,
            operator: (kind === "eq" ? "equal" : "greaterThanOrEqual") as ExcelJS.CellIsOperators,
            formulae: [n],
            style: { fill: good },
          },
        ],
      });
    }
}

const scheduleKindLabels: Record<string, string> = {
  registration: "Lịch đăng ký",
  year: "Kế hoạch năm",
  repair: "Lịch tối ưu",
  proposed: "Lịch công bố",
  official: "Lịch thực tế",
};
export function scheduleTitle(kind: string, month: string) {
  const label = scheduleKindLabels[kind] || kind;
  return `${label} · ${month.slice(5)}-${month.slice(0, 4)}`;
}

export async function writeSchedule(view: MonthView) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(view.month, { views: [{ state: "frozen", xSplit: 2, ySplit: 2 }] });
  const { days, schedule } = view;
  const registered = view.kind === "registration"
    ? new Map(view.registrations.map(r => [r.day + ":" + r.employee_id, r.code])) : null;
  const title = sheet.addRow([scheduleTitle(view.kind, view.month)]);
  sheet.mergeCells(1, 1, 1, days.length + 11);

  const header = sheet.addRow([
    "ID",
    "Họ và tên",
    ...days.map((d) => d.day + "\n" + ["T2", "T3", "T4", "T5", "T6", "T7", "CN"][d.weekday]),
    "Công",
    "Đêm",
    "Ngày",
    "Chiều",
    "T",
    "Lễ",
    "BKD",
    "CT",
    "ĐT",
  ]);

  const order = { SHIFT: 0, ADMIN: 1, OTHER: 2, INACTIVE: 3 };
  const people = [...view.employees].sort((a, b) => order[a.role] - order[b.role] || a.id - b.id);
  for (const p of people) {
    const stat = view.statistics.find((x) => x.employee_id === p.id);
    sheet.addRow([
      p.id,
      p.name,
      ...days.map((d) => {
        const v = registered?.get(d.date + ":" + p.id) ?? schedule[d.date]?.[p.id];
        if (v === "LD") return "LĐ";
        return !v || v === "OFF" ? null : /^[123]$/.test(v) ? Number(v) : v;
      }),
      stat?.basic_work,
      ...["1", "2", "3"].map((k) => stat?.counts[k]),
      stat ? (stat.counts.T ?? 0) : undefined,
      stat?.holiday_work,
      stat ? (stat.counts.BKD ?? 0) : undefined,
      stat ? (stat.counts.CT ?? 0) : undefined,
      stat ? (stat.counts.DT ?? 0) : undefined,
    ]);
  }
  title.getCell(1).font = { size: 14, color: { argb: "FF" + navy } };
  title.height = 24;
  header.height = 36;
  sheet.pageSetup = {
    ...sheet.pageSetup,
    orientation: "landscape",
    paperSize: 8 as ExcelJS.PaperSize, // A3 in OOXML (omitted by ExcelJS types)
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };
  sheet.getColumn(1).width = 7;
  sheet.getColumn(2).width = 26;
  for (let i = 3; i <= days.length + 11; i++) sheet.getColumn(i).width = 6;
  for (let n = 2; n <= people.length + 2; n++) {
    const row = sheet.getRow(n),
      person = people[n - 3];
    if (n > 2) row.height = 22;
    const color = "FFFFFF";
    for (let c = 1; c <= days.length + 11; c++) {
      const cell = row.getCell(c),
        d = days[c - 3];
      const rest = d && d.weekday > 4 && !d.holiday;
      cell.alignment = {
        horizontal: n > 2 && c === 2 ? "left" : "center",
        vertical: "middle",
        wrapText: n === 2,
      };
      if (d) cell.border = border;
      if (n === 2) {
        cell.fill = fill(d?.holiday ? "B42318" : rest ? "2464B5" : navy);
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      } else if (d) {
        cell.fill = fill(
          view.changed?.[d.date + ":" + person.id]
            ? "FFF2CC"
            : d.holiday
              ? "FDEBEC"
              : rest
                ? weekend
                : color,
        );
        const code = registered?.get(d.date + ":" + person.id) ?? schedule[d.date]?.[person.id];
        const special = ["LD", "P", "CT", "DT", "BKD"].includes(code ?? "");
        cell.font = { size: 12, bold: special, color: { argb: "FF" + (special ? "6D28D9" : ink) } };
        if (person.role === "OTHER" || !["year", "repair"].includes(view.kind)) cell.numFmt = "@";
      } else if (c === 2) cell.fill = fill(color);
    }
  }
  if (!registered) addChecks(
    sheet,
    view,
    people.filter((p) => p.role === "SHIFT" || p.role === "ADMIN"),
  );
  if (registered || view.kind === "proposed") {
    const reg = book.addWorksheet("Tổng hợp đăng ký");
    reg.addRow(["ID", "Nhân viên", "Ngày", "Loại", "Nội dung", "Người đăng ký", "Cập nhật"]);
    for (const r of view.registrations)
      reg.addRow([
        r.employee_id,
        people.find((p) => p.id === r.employee_id)?.name,
        dayText(r.day),
        r.code === "DT" ? "ĐT" : r.code === "LD" ? "LĐ" : r.code,
        r.note,
        r.updated_by,
        dateText(r.updated_at),
      ]);
    [9, 26, 16, 10, 55, 22, 31].forEach((w, i) => (reg.getColumn(i + 1).width = w));

    reg.views = [{ state: "frozen", ySplit: 1 }];
    reg.autoFilter = "A1:G" + reg.rowCount;
    reg.getRow(1).eachCell((cell) => {
      cell.fill = fill(navy);
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    });
    for (let n = 2; n <= reg.rowCount; n++) {
      const row = reg.getRow(n);
      row.height = 42;
      row.eachCell((c) => {
        c.alignment = { wrapText: true, vertical: "top" };
      });
    }
  }
  book.calcProperties.fullCalcOnLoad = true;
  // ExcelJS only exposes fullCalcOnLoad. Preserve V9 Excel 2016 recalculation settings.
  const files = unzipSync(new Uint8Array(await book.xlsx.writeBuffer()));
  const xml = new TextDecoder().decode(files["xl/workbook.xml"]);
  files["xl/workbook.xml"] = new TextEncoder().encode(
    xml.replace(
      "<calcPr ",
      '<calcPr calcMode="autoNoTable" forceFullCalc="1" iterate="1" iterateCount="100" iterateDelta="0.001" ',
    ),
  );
  return zipSync(files).buffer as ArrayBuffer;
}

export async function writePersonnel(title: string, headers: string[], rows: ExcelJS.CellValue[][]) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Nhân sự", {
    views: [{ state: "frozen", xSplit: 0, ySplit: 2 }],
  });
  sheet.addRow([title]);
  sheet.mergeCells(1, 1, 1, Math.max(1, headers.length));
  sheet.getRow(1).height = 24;
  sheet.getCell(1, 1).font = { bold: true, size: 12, color: { argb: "FF" + navy } };
  const head = sheet.addRow(headers);
  head.height = 26;
  head.eachCell((cell, i) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = fill("0B4EA2");
    cell.alignment = { horizontal: "center", vertical: "middle" };
    const maxLen = Math.max(headers[i - 1]?.length ?? 8, ...rows.map((r) => String(r[i - 1] ?? "").length));
    sheet.getColumn(i).width = Math.min(42, Math.max(10, maxLen + 4));
  });
  sheet.addRows(rows);
  for (let r = 3; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    row.height = 20;
    row.eachCell({ includeEmpty: true }, (cell, c) => {
      cell.alignment = {
        horizontal: c === 1 && typeof cell.value === "number" ? "center" : "left",
        vertical: "middle",
      };
    });
  }
  if (headers.length)
    sheet.autoFilter = {
      from: "A2",
      to: sheet.getCell(sheet.rowCount, headers.length).address,
    };
  return book.xlsx.writeBuffer();
}

export async function writeApprovalSchedule(view: MonthView & { today?: string }) {
  const book = new ExcelJS.Workbook();
  const { days, schedule } = view;
  const lastCol = days.length + 2;
  const sheet = book.addWorksheet(view.month);
  sheet.pageSetup = {
    orientation: "landscape",
    paperSize: 9, // A4
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
  };

  const font = (opts: Partial<ExcelJS.Font> = {}): Partial<ExcelJS.Font> => ({
    name: "Times New Roman",
    size: 11,
    color: { argb: "FF" + ink },
    ...opts,
  });
  const black = "FF000000";
  const leftEnd = Math.min(11, Math.floor(lastCol / 2));
  const rightStart = Math.max(leftEnd + 1, lastCol - 15);
  const stamp = /^\d{4}-\d{2}-\d{2}$/.test(view.today ?? "")
    ? view.today!
    : new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const [ty, tm, td] = stamp.split("-");
  const [my, mm] = view.month.split("-");

  const headerLines: [number, number, number, string, Partial<ExcelJS.Font>][] = [
    [1, 1, leftEnd, "CÔNG TY VẬN HÀNH HỆ THỐNG ĐIỆN VÀ", { size: 10, color: { argb: black } }],
    [2, 1, leftEnd, "THỊ TRƯỜNG ĐIỆN QUỐC GIA", { size: 10, color: { argb: black } }],
    [3, 1, leftEnd, "PHÒNG ĐIỀU ĐỘ", { size: 10, bold: true, underline: true, color: { argb: black } }],
    [4, 1, leftEnd, "Số: ....../ĐĐ", { size: 10, color: { argb: black } }],
    [1, rightStart, lastCol, "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", { size: 10, bold: true, color: { argb: black } }],
    [2, rightStart, lastCol, "Độc lập - Tự do - Hạnh phúc", { size: 10, bold: true, underline: true, color: { argb: black } }],
    [3, rightStart, lastCol, `Hà Nội, ngày ${td} tháng ${tm} năm ${ty}`, { size: 10, italic: true, color: { argb: black } }],
    [5, 1, lastCol, `LỊCH ĐI CA THÁNG ${mm} NĂM ${my}`, { size: 13, bold: true, color: { argb: black } }],
  ];
  for (const [r, c1, c2, text, f] of headerLines) {
    sheet.mergeCells(r, c1, r, c2);
    const cell = sheet.getCell(r, c1);
    cell.value = text;
    cell.font = font(f);
    cell.alignment = { horizontal: "center", vertical: "middle" };
  }
  [16, 16, 17, 16, 24].forEach((h, i) => (sheet.getRow(i + 1).height = h));

  const headRow1 = 6;
  const headRow2 = 7;
  sheet.mergeCells(headRow1, 1, headRow2, 1);
  sheet.mergeCells(headRow1, 2, headRow2, 2);
  sheet.getCell(headRow1, 1).value = "Số\nTT";
  sheet.getCell(headRow1, 2).value = "Họ và tên";
  const weekdays = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
  days.forEach((d, i) => {
    sheet.getCell(headRow1, i + 3).value = d.day;
    sheet.getCell(headRow2, i + 3).value = weekdays[d.weekday];
  });
  sheet.getRow(headRow1).height = 20;
  sheet.getRow(headRow2).height = 19;
  for (const r of [headRow1, headRow2]) {
    for (let c = 1; c <= lastCol; c++) {
      const cell = sheet.getCell(r, c);
      const d = days[c - 3];
      const rest = d && d.weekday > 4 && !d.holiday;
      cell.fill = fill(d?.holiday ? "B42318" : rest ? "2464B5" : navy);
      cell.font = font({ size: r === headRow2 && c >= 3 ? 10 : 11, bold: true, color: { argb: "FFFFFFFF" } });
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: c === 1 };
      cell.border = border;
    }
  }

  const order = { SHIFT: 0, ADMIN: 1, OTHER: 2, INACTIVE: 3 };
  const people = [...view.employees]
    .filter((p) => p.role !== "INACTIVE")
    .sort((a, b) => order[a.role] - order[b.role]);
  const displayCode = (v?: string | null) => {
    if (!v || v === "OFF" || v === "BKD") return null;
    if (v === "LD") return "LĐ";
    if (v === "DT") return "ĐT";
    return /^[123]$/.test(v) ? Number(v) : v;
  };
  people.forEach((p, idx) => {
    const r = headRow2 + 1 + idx;
    const row = sheet.getRow(r);
    row.height = 20;
    const stt = row.getCell(1);
    stt.value = idx + 1;
    stt.font = font({ size: 11 });
    stt.alignment = { horizontal: "center", vertical: "middle" };
    stt.fill = fill("FFFFFF");
    stt.border = border;

    const nameCell = row.getCell(2);
    nameCell.value = p.name;
    nameCell.font = font({ size: 11 });
    nameCell.alignment = { horizontal: "left", vertical: "middle" };
    nameCell.fill = fill("FFFFFF");
    nameCell.border = border;

    days.forEach((d, i) => {
      const cell = row.getCell(i + 3);
      const raw = schedule[d.date]?.[p.id];
      const rest = d.weekday > 4 && !d.holiday;
      const special = ["LD", "P", "CT", "DT"].includes(raw ?? "");
      cell.value = displayCode(raw);
      cell.fill = fill(d.holiday ? "FDEBEC" : rest ? weekend : "FFFFFF");
      cell.font = font({ size: 11, bold: special, color: { argb: "FF" + (special ? "6D28D9" : ink) } });
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = border;
      if (typeof cell.value === "string") cell.numFmt = "@";
    });
  });

  sheet.getColumn(1).width = 5;
  sheet.getColumn(2).width = 24;
  for (let c = 3; c <= lastCol; c++) sheet.getColumn(c).width = 4.5;

  const dotRow = headRow2 + people.length + 2;
  const recvRow = dotRow + 1;
  const noteRow = recvRow + 1;
  const white = "FFFFFFFF";

  const dotCell = sheet.getCell(dotRow, 2);
  dotCell.value = "./.";
  dotCell.font = font({ size: 11, color: { argb: white } });
  dotCell.alignment = { horizontal: "left", vertical: "middle" };

  const recvCell = sheet.getCell(recvRow, 2);
  recvCell.value = "Nơi nhận:";
  recvCell.font = font({ size: 11, color: { argb: white } });
  recvCell.alignment = { horizontal: "left", vertical: "middle" };

  sheet.mergeCells(noteRow, 2, noteRow, leftEnd);
  const noteCell = sheet.getCell(noteRow, 2);
  noteCell.value = "Ghi chú";
  noteCell.font = font({ size: 11, bold: true, underline: true, color: { argb: black } });
  noteCell.alignment = { horizontal: "left", vertical: "middle" };

  const signStart = Math.max(leftEnd + 1, lastCol - 7);
  const anchorStart = Math.max(3, signStart - 6);
  sheet.mergeCells(recvRow, signStart, recvRow, lastCol);
  const signTitle = sheet.getCell(recvRow, signStart);
  signTitle.value = "Lãnh đạo phòng";
  signTitle.font = font({ size: 11, bold: true, color: { argb: black } });
  signTitle.alignment = { horizontal: "center", vertical: "middle" };

  const signNameRow = recvRow + 9;
  if (anchorStart < signStart) {
    sheet.mergeCells(signNameRow, anchorStart, signNameRow, signStart - 1);
    const signAnchor = sheet.getCell(signNameRow, anchorStart);
    signAnchor.value = "Phạm Minh Đức";
    signAnchor.font = font({ size: 11, bold: true, color: { argb: white } });
    signAnchor.alignment = { horizontal: "center", vertical: "middle" };
  }
  sheet.mergeCells(signNameRow, signStart, signNameRow, lastCol);
  const signName = sheet.getCell(signNameRow, signStart);
  signName.value = "Phạm Minh Đức";
  signName.font = font({ size: 11, bold: true, color: { argb: black } });
  signName.alignment = { horizontal: "center", vertical: "middle" };

  return book.xlsx.writeBuffer();
}
