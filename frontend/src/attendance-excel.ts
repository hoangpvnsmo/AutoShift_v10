import ExcelJS from "exceljs";

import { labels, type Person, type Rows, type Duty } from "./attendance.ts";
const company = "VẬN HÀNH HỆ THỐNG ĐIỆN VÀ THỊ TRƯỜNG ĐIỆN QUỐC GIA";
function title(
  s: ExcelJS.Worksheet,
  r: number,
  start: number,
  end: number,
  text: string,
) {
  if (end > start) s.mergeCells(r, start, r, end);
  const c = s.getCell(r, start);
  c.value = text;
  c.font = {
    name: "Times New Roman",
    bold: true,
    size: r === 4 || r === 5 ? 14 : 11,
  };
  c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  s.getRow(r).height = 30;
}
function format(
  s: ExcelJS.Worksheet,
  first: number,
  last: number,
  n: number,
  holiday: boolean,
) {
  s.pageSetup = {
    paperSize: 9,
    orientation: s.name === "Trực ca" ? "portrait" : "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 1,
    horizontalCentered: true,
  };
  for (let j = 1; j <= n; j++)
    s.getColumn(j).width =
      j === 1
        ? 6
        : j === 2
          ? 26
          : j === 3
            ? 14
            : holiday
              ? j === n
                ? 18
                : 10
              : j > 34
                ? 12
                : 4;
  for (let r = first; r <= last; r++) {
    const header = r < first + (holiday ? 2 : 3);
    s.getRow(r).height = header ? (r === 9 ? 86 : 28) : 22;
    for (let j = 1; j <= n; j++) {
      const c = s.getCell(r, j);
      const edge = { style: "thin" as const };
      c.border = { top: edge, bottom: edge, left: edge, right: edge };
      c.font = {
        name: "Times New Roman",
        size: 11,
        bold: header || (holiday && r === last),
      };
      c.alignment = {
        horizontal: j === 2 && !header ? "left" : "center",
        vertical: "middle",
        wrapText: true,
      };
    }
  }
  const signatures = holiday
    ? ["Người lập", s.name === "Trực ca" ? "P.TRƯỞNG PHÒNG" : "TRƯỞNG PHÒNG"]
    : ["Người chấm công", "Phụ trách bộ phận", "Người duyệt"];
  signatures.forEach((v, i) =>
    title(
      s,
      last + 2,
      Math.floor((i * n) / signatures.length) + 1,
      Math.floor(((i + 1) * n) / signatures.length),
      v,
    ),
  );
  s.getRow(last + 3).height = 65;
}
export async function timeBook(month: string, people: Person[], rows: Rows) {
  const book = new ExcelJS.Workbook();
  for (const night of [false, true]) {
    const s = book.addWorksheet(
        night ? "Bảng chấm công ca đêm" : "Bảng chấm công",
      ),
      n = night ? 39 : 38;
    title(s, 1, 1, 26, "CÔNG TY TNHH MTV " + company);
    title(s, 2, 1, 26, "PHÒNG ĐIỀU ĐỘ");
    title(
      s,
      5,
      1,
      n,
      night ? "BẢNG CHẤM CÔNG CA ĐÊM" : "BẢNG CHẤM CÔNG THỜI GIAN",
    );
    title(s, 6, 1, n, "Tháng " + month.slice(5) + " năm " + month.slice(0, 4));
    ["STT", "Họ và tên", "Ngạch bậc lương hoặc cấp bậc chức vụ"].forEach(
      (v, i) => {
        s.mergeCells(8, i + 1, 9, i + 1);
        s.getCell(8, i + 1).value = v;
      },
    );
    title(s, 8, 4, 34, "Ngày làm việc trong tháng");
    title(s, 8, 35, n, "Quy ra công");
    const days = Array.from({ length: 31 }, (_, i) => i + 1);
    s.getRow(9).values = [
      undefined,
      undefined,
      undefined,
      ...days,
      "Số công hưởng lương sản phẩm",
      "Số công hưởng lương thời gian",
      "Số công nghỉ việc, ngừng việc hưởng 100% lương",
      "Số công nghỉ việc, ngừng việc hưởng <100% lương",
      ...(night ? ["Số công hưởng BHXH"] : []),
    ];
    s.getRow(10).values = [
      "A",
      "B",
      "C",
      ...days,
      32,
      33,
      34,
      35,
      ...(night ? [36] : []),
    ];
    people.forEach((p, i) => {
      const r = i + 11;
      s.getRow(r).values = [
        i + 1,
        p.name,
        p.title,
        ...rows[p.id].map((c) => (night ? (c === "1" ? "+" : "") : labels[c])),
      ];
      s.getCell(r, 36).value = {
        formula: (night ? ["+"] : ["C1", "C2", "C3", "+"])
          .map((c) => "COUNTIF(D" + r + ":AH" + r + ',"' + c + '")')
          .join("+"),
      };
    });
    format(s, 8, 10 + people.length, n, false);
  }
  return book.xlsx.writeBuffer();
}
export async function holidayBook(name: string, dates: string[], rows: Duty[]) {
  const book = new ExcelJS.Workbook();
  for (const [sheet, mode] of [
    ["Từ xa", "TRỰC QUA ĐIỆN THOẠI"],
    ["Trực ca", "TRỰC CA TẠI CƠ QUAN"],
    ["Tại cơ quan", "TRỰC TẠI CƠ QUAN"],
  ]) {
    const s = book.addWorksheet(sheet),
      n = dates.length + 5;
    const active = sheet === "Trực ca";
    title(s, 1, 1, n, "CÔNG TY " + company);
    title(s, 2, 1, n, "PHÒNG: ĐIỀU ĐỘ");
    title(
      s,
      4,
      1,
      n,
      "BẢNG THỐNG KÊ NHÂN CÔNG TRỰC " +
        name.toUpperCase() +
        " NĂM " +
        dates[0].slice(0, 4),
    );
    title(
      s,
      5,
      1,
      n,
      dates.map((d) => d.split("-").reverse().join("/")).join(", "),
    );
    title(s, 6, 1, n, "HÌNH THỨC TRỰC: " + mode);
    ["STT", "HỌ VÀ TÊN", "Bộ phận trực"].forEach((t, i) => {
      s.mergeCells(7, i + 1, 8, i + 1);
      s.getCell(7, i + 1).value = t;
    });
    title(s, 7, 4, n - 1, "SỐ GIỜ TRỰC");
    s.mergeCells(7, n, 8, n);
    s.getCell(7, n).value = "Ghi chú";
    dates.forEach(
      (d, i) =>
        (s.getCell(8, i + 4).value = d.slice(5).split("-").reverse().join("/")),
    );
    s.getCell(8, n - 1).value = "Tổng cộng";
    const last = 9 + (active ? rows.length : 12);
    for (let r = 9; r < last; r++) {
      const p = rows[r - 9];
      s.getRow(r).values = active
        ? [r - 8, p.name, "Điều độ", ...p.hours, null, p.note]
        : [r - 8];
      s.getCell(r, n - 1).value = {
        formula: "SUM(D" + r + ":" + s.getCell(r, n - 2).address + ")",
      };
    }
    title(s, last, 1, 3, "Tổng cộng");
    for (let j = 4; j < n; j++)
      s.getCell(last, j).value = {
        formula:
          "SUM(" +
          s.getCell(9, j).address +
          ":" +
          s.getCell(last - 1, j).address +
          ")",
      };
    format(s, 7, last, n, true);
  }
  return book.xlsx.writeBuffer();
}
