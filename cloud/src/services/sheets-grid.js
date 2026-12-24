import { addChecks } from "./sheets-checks.js";

// One reserved tab per month. All user data is literal text, never a formula.
const labels = { OFF: "", DT: "ĐT", LD: "LĐ" };
const blue = { red: 0.05, green: 0.28, blue: 0.52 };
const white = { red: 1, green: 1, blue: 1 };
const red = { red: 0.8, green: 0.05, blue: 0.05 };
const weekend = { red: 0.9, green: 0.94, blue: 1 };
const holiday = { red: 1, green: 0.89, blue: 0.89 };
const lavender = { red: 228 / 255, green: 213 / 255, blue: 1 };
const black = { red: 0, green: 0, blue: 0 };
const orange = { red: 180 / 255, green: 83 / 255, blue: 9 / 255 };
const yellow = { red: 1, green: 0.94, blue: 0.65 };

function cell(text, backgroundColor, bold = false, foregroundColor = blue, fontSize = 12) {
  return {
    userEnteredValue: { stringValue: String(text) },
    userEnteredFormat: {
      horizontalAlignment: "CENTER", verticalAlignment: "MIDDLE", backgroundColor,
      textFormat: { bold, foregroundColor, fontSize },
    },
  };
}

function grid(board, stamp, title) {
  const rows = [{ values: [
    cell("Cập nhật (VN) " + stamp, blue, true, white, 10), {},
    cell("LỊCH CA PHÒNG ĐIỀU ĐỘ A0 THÁNG " + title.replace("-", "/"), blue, true, white, 16),
  ] }];
  if (!board) return [...rows, { values: [cell("!", red), cell("ĐÃ THU HỒI LỊCH", red, true, white)] }];
  const { days, employees, schedule, changed } = board;
  const tint = d => d.holiday != null ? holiday : d.weekday >= 5 ? weekend : undefined;
  const header = (d, text) => cell(text, tint(d) ?? blue, true, d.holiday != null ? red : tint(d) ? blue : white);
  rows.push(
    { values: [cell("STT", blue, true, white), cell("Họ và tên", blue, true, white),
      ...days.map(d => header(d, String(d.day).padStart(2,"0")))] },
    { values: [{}, {}, ...days.map(d => header(d, d.weekday === 6 ? "CN" : "T" + (d.weekday + 2)))] },
  );
  let index = 0;
  for (const role of ["SHIFT", "ADMIN", "OTHER"]) {
    for (const p of employees) {
      if (p.role !== role) continue;
      const name = cell(p.name);
      name.userEnteredFormat.horizontalAlignment = "LEFT";
      rows.push({ values: [cell(++index), name, ...days.map(d => {
        const code = schedule[d.date][p.id] ?? "OFF";
        const shiftT = role === "SHIFT" && code === "T";
        const shift = cell(labels[code] ?? code, changed[d.date + ":" + p.id] ? yellow : shiftT ? lavender : tint(d),
          shiftT || code === "BKD", shiftT ? black : code === "BKD" ? orange : blue);
        shift.userEnteredFormat.numberFormat = { type: "TEXT" };
        return shift;
      })] });
    }
  }
  return rows;
}

function layout(sheetId, month, columns, current) {
  const size = (dimension, startIndex, endIndex, pixelSize) => ({ updateDimensionProperties: {
    range: { sheetId, dimension, startIndex, endIndex }, properties: { pixelSize }, fields: "pixelSize",
  } });
  const merge = (startRowIndex,endRowIndex,startColumnIndex,endColumnIndex) => ({ mergeCells: {
    range: { sheetId,startRowIndex,endRowIndex,startColumnIndex,endColumnIndex }, mergeType: "MERGE_ALL",
  } });
  const firstDay = Date.parse(month+"-01")/86400000+25569;
  const formula = `=TODAY()=${firstDay}+COLUMN()-3`;
  const requests = [
    { updateSheetProperties: { properties: {sheetId,gridProperties:{frozenRowCount:3,frozenColumnCount:2}},
      fields:"gridProperties.frozenRowCount,gridProperties.frozenColumnCount" } },
    size("COLUMNS",0,1,60), size("COLUMNS",1,2,235), size("COLUMNS",2,columns,60),
    size("ROWS",0,1,40), size("ROWS",1,undefined,30),
    merge(0,1,0,2), merge(0,1,2,columns), merge(1,3,0,1), merge(1,3,1,2),
  ];
  // Replace only the previous AutoShift rules, preserving any unrelated formatting.
  const rules = current?.conditionalFormats ?? [];
  for (let index = rules.length-1; index >= 0; index--) {
    if (rules[index].booleanRule?.condition?.values?.[0]?.userEnteredValue === formula)
      requests.push({deleteConditionalFormatRule:{sheetId,index}});
  }
  for (const header of [true,false]) {
    requests.push({ addConditionalFormatRule: { index: 0, rule: {
      ranges: [{ sheetId, startRowIndex: header ? 1 : 3, endRowIndex: header ? 3 : undefined,
        startColumnIndex: 2, endColumnIndex: columns }],
      booleanRule: {
        condition: { type: "CUSTOM_FORMULA", values: [{ userEnteredValue: formula }] },
        format: { backgroundColor: header ? {red:0.75,green:1,blue:0.8} : undefined,
          textFormat: { bold: true, foregroundColor: red } },
      },
    } } });
  }
  return requests;
}

export function sheetRequests(month, board, stamp, sheets) {
  const sheetId = Number(month.replace("-", ""));
  const title = month.slice(-2) + "-" + month.slice(0,4);
  const current = sheets.find(s => s.properties.sheetId === sheetId);
  if (current && current.properties.title !== title) throw new Error("tab");
  if (!board && !current) return [];
  const rows = grid(board, stamp, title);
  const columns = new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(-2)),0)).getUTCDate()+2;
  const requests = [];
  const checks = [];
  addChecks(checks,sheets,month,board,rows,cell);
  const props = current?.properties.gridProperties;
  if (!current) {
    const index = sheets.filter(s => s.properties.sheetId >= 200001 && s.properties.sheetId < sheetId).length;
    requests.push(
      { addSheet: { properties: { title, sheetId, index, gridProperties: {
        rowCount: Math.max(100,rows.length), columnCount: columns,
      } } } },
      { updateSpreadsheetProperties: { properties: { timeZone: "Asia/Ho_Chi_Minh", autoRecalc: "MINUTE" },
        fields: "timeZone,autoRecalc" } },
    );
  } else if (props.rowCount < rows.length) {
    requests.push({ appendDimension: { sheetId, dimension: "ROWS", length: rows.length - props.rowCount } });
  }
  if (!current?.merges?.some(r => r.startColumnIndex === 2 && r.endRowIndex === 1)) requests.push(...layout(sheetId,month,columns,current));
  requests.push(...checks);
  requests.push({ updateCells: { range: { sheetId }, rows, fields: "userEnteredValue,userEnteredFormat" } });
  if (board) {
    const line = {style:"SOLID",color:{red:0.78,green:0.83,blue:0.89}};
    requests.push({updateBorders:{
      range:{sheetId,startRowIndex:1,endRowIndex:rows.length,endColumnIndex:columns},
      top:line,bottom:line,left:line,right:line,innerHorizontal:line,innerVertical:line,
    }});
  }
  return requests;
}
