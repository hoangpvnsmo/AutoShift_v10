// One reserved tab per month. All user data is literal text, never a formula.
const groups = { SHIFT: "Đi ca toàn phần", ADMIN: "Đi ca bán phần", OTHER: "Khác" };
const labels = { OFF: "", DT: "ĐT", LD: "LĐ" };
const blue = { red: 0.05, green: 0.28, blue: 0.52 };
const white = { red: 1, green: 1, blue: 1 };
const red = { red: 0.8, green: 0.05, blue: 0.05 };
const weekend = { red: 0.9, green: 0.94, blue: 1 };
const holiday = { red: 1, green: 0.89, blue: 0.89 };
const yellow = { red: 1, green: 0.94, blue: 0.65 };

function cell(text, backgroundColor, bold = false, foregroundColor = blue) {
  const userEnteredValue = { stringValue: String(text) };
  if (!backgroundColor && !bold) return { userEnteredValue };
  return {
    userEnteredValue,
    userEnteredFormat: { backgroundColor, textFormat: { bold, foregroundColor } },
  };
}

function grid(board, stamp) {
  const rows = [{ values: [cell("Giờ VN", blue, true, white), cell(stamp, blue, true, white)] }];
  if (!board) return [...rows, { values: [cell("!", red), cell("ĐÃ THU HỒI LỊCH", red, true, white)] }];
  const { days, employees, schedule, changed } = board;
  const tint = d => d.holiday != null ? holiday : d.weekday >= 5 ? weekend : undefined;
  rows.push({ values: [
    cell("STT", blue, true, white), cell("Họ và tên", blue, true, white),
    ...days.map(d => cell(d.day + " " + (d.weekday === 6 ? "CN" : "T" + (d.weekday + 2)),
      tint(d) ?? blue, true, d.holiday != null ? red : tint(d) ? blue : white)),
  ] });
  let index = 0;
  for (const [role, title] of Object.entries(groups)) {
    const people = employees.filter(p => p.role === role);
    if (!people.length) continue;
    rows.push({ values: [cell("", weekend), cell(title, weekend, true)] });
    for (const p of people) {
      rows.push({ values: [cell(++index), cell(p.name), ...days.map(d => {
        const code = schedule[d.date][p.id] ?? "OFF";
        return cell(labels[code] ?? code, changed[d.date + ":" + p.id] ? yellow : tint(d));
      })] });
    }
  }
  return rows;
}

export function sheetRequests(month, board, stamp, sheets) {
  const sheetId = Number(month.replace("-", ""));
  const title = month.slice(-2) + "-" + month.slice(0,4);
  const current = sheets.find(s => s.properties.sheetId === sheetId);
  if (current && current.properties.title !== title) throw new Error("tab");
  if (!board && !current) return [];
  const rows = grid(board, stamp);
  const requests = [];
  const rowCount = Math.max(100, rows.length);
  if (!current) {
    // Sheets stores dates as day numbers since 30/12/1899. No locale-specific separators.
    const firstDay = Date.parse(month+"-01")/86400000+25569;
    const width = (startIndex, endIndex, pixelSize) => ({ updateDimensionProperties: {
      range: { sheetId, dimension: "COLUMNS", startIndex, endIndex },
      properties: { pixelSize }, fields: "pixelSize",
    } });
    requests.push(
      { addSheet: { properties: { title, sheetId, index: sheets.filter(s => s.properties.sheetId >= 200001 && s.properties.sheetId < sheetId).length, gridProperties: {
        frozenRowCount: 2, frozenColumnCount: 2, rowCount, columnCount: 33,
      } } } },
      width(0,1,65), width(1,2,220), width(2,33,54),
      { updateSpreadsheetProperties: { properties: { timeZone: "Asia/Ho_Chi_Minh", autoRecalc: "MINUTE" },
        fields: "timeZone,autoRecalc" } },
      ...[true,false].map(header => ({ addConditionalFormatRule: { index: 0, rule: {
        ranges: [{ sheetId, startRowIndex: header ? 1 : 2, endRowIndex: header ? 2 : undefined, startColumnIndex: 2, endColumnIndex: board.days.length + 2 }],
        booleanRule: {
          condition: { type: "CUSTOM_FORMULA", values: [{
            userEnteredValue: `=TODAY()=${firstDay}+COLUMN()-3`,
          }] },
          format: { backgroundColor: header ? {red:0.75,green:1,blue:0.8} : undefined, textFormat: { bold: true, foregroundColor: red } },
        },
      } } })),
    );
  } else if (current.properties.gridProperties.rowCount < rows.length) {
    requests.push({ appendDimension: { sheetId, dimension: "ROWS",
      length: rows.length - current.properties.gridProperties.rowCount } });
  }
  // A range (rather than a start cell) also clears obsolete staff and recalled shifts.
  requests.push({ updateCells: { range: { sheetId }, rows, fields: "userEnteredValue,userEnteredFormat" } });
  return requests;
}
