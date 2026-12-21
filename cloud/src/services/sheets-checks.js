// Each month owns 33 rows: active IDs, previous shifts, then up to 31 days.
// A = date, B:D = headcount (negative = minimum), E:G = leaders,
// H:J = overlap, K onward = leader flags in the displayed SHIFT/ADMIN order.
const rulesId = 100001;
const name = "_QUY_TAC";
const num = numberValue => ({userEnteredValue:{numberValue}});
const fx = expression => ({userEnteredValue:{formulaValue:"="+expression}});
function col(n) {
  return n > 0 ? col(Math.floor((n-1)/26)) + String.fromCharCode(65+(n-1)%26) : "";
}

export function addChecks(requests, sheets, month, board, rows, cell) {
  const sheetId = Number(month.replace("-",""));
  const current = sheets.find(s => s.properties.sheetId === sheetId);
  const meta = sheets.find(s => s.properties.sheetId === rulesId)?.properties;
  if (meta && meta.title !== name) throw new Error("rules tab");
  const [year,m] = month.split("-").map(Number);
  const offset = ((year-2000)*12+m-1)*33;
  const range = {sheetId:rulesId,startRowIndex:offset,endRowIndex:offset+33};
  // Remove only the conditional formats created by this module.
  const formats = current?.conditionalFormats ?? [];
  for (let index=formats.length-1; index>=0; index--) {
    if (formats[index].booleanRule?.condition?.values?.[0]?.userEnteredValue?.includes('N("AS_CHECK")'))
      requests.push({deleteConditionalFormatRule:{sheetId,index}});
  }
  if (!board) {
    if (meta && meta.gridProperties.rowCount >= offset+33)
      requests.push({updateCells:{range,rows:[],fields:"userEnteredValue"}});
    return;
  }
  const {days,checks} = board;
  const people = ["SHIFT","ADMIN"].flatMap(role=>board.employees.filter(p=>p.role===role));
  const n = people.length;
  const width = 10+Math.max(1,n);
  if (!meta) {
    requests.push({addSheet:{properties:{sheetId:rulesId,title:name,hidden:true,
      gridProperties:{rowCount:offset+33,columnCount:width}}}});
  } else {
    for (const [dimension,length] of [["ROWS",offset+33-meta.gridProperties.rowCount],
      ["COLUMNS",width-meta.gridProperties.columnCount]]) {
      if (length>0) requests.push({appendDimension:{sheetId:rulesId,dimension,length}});
    }
  }

  const last = new Date(Date.UTC(year,m-1,0)).toISOString().slice(0,10);
  const priorTab = last.slice(5,7)+"-"+last.slice(0,4);
  const priorCol = col(2+Number(last.slice(-2)));
  const priorIDs = `${offset-32}:${offset-32}`;
  const priorRange = `INDIRECT("'${priorTab}'!${priorCol}4:${priorCol}")`;
  const ids = people.map(p=>num(p.id));
  const prior = people.map((_,i) => offset ? fx(
    `IF(A${offset+2};IFNA(INDEX(${priorRange};MATCH(${col(11+i)}${offset+1};${priorIDs};0)-10);"");"")`) : {});
  const values = [
    {values:[{userEnteredValue:{stringValue:month}},...Array(9).fill({}),...ids]},
    {values:[offset ? fx(`IFERROR(AND(A${offset-32}="${last.slice(0,7)}";INDIRECT("'${priorTab}'!A2")="STT");FALSE)`) : num(0),
      ...Array(9).fill({}),...prior]},
    ...days.map(d=>({values:[num(d.day),
      ...d.staffing.map(q=>num(q.exact ?? -q.minimum)),
      ...d.staffing.map(q=>num(q.leaders)),
      ...d.staffing.map(q=>num(q.partners ?? checks.rules.partners)),
      ...people.map(p=>num(Number(d.leader_ids.includes(p.id))))]})),
  ];
  requests.push({updateCells:{range,rows:values,fields:"userEnteredValue"}});

  const start = rows.length;
  const labels = ["ĐĐV phụ trách","Gối ca","Tổng ca 1","Tổng ca 2","Tổng ca 3","Ca 3 → Ca 1"];
  const footer = labels.map(label=>({values:[{},cell(label,undefined,true)]}));
  const shifts = [1,2,3];
  const mask = (r,s) => `REGEXMATCH(${r}&"";"^${s===2?"2":s?"("+s+"|1,3)":"([123]|1,3)"}$")`;
  const sum = (a,b="1") => n ? `SUMPRODUCT(${a}*${b})` : "0";
  const ref = (c,r) => name+"!"+c+r;
  const flags = r => ref("K",r)+":"+col(width)+r;
  const data = i => col(i+3)+"4:"+col(i+3)+(n+3);
  for (const i of days.keys()) {
    const r = offset+3+i;
    const today = data(i), yesterday = i ? data(i-1) : "TRANSPOSE("+flags(offset+2)+")";
    const result = (rule,expression) => checks.rules[rule]==="off" ? '"Tắt"' :
      i || rule==="leader" ? expression : `IF(${ref("A",offset+2)};${expression};"Chưa có lịch")`;
    const status = (other,first) => {
      const tests = shifts.map(s=>`IF(${sum(mask(today,s),other)}<${ref(col(first+s-1),r)};"C${s}";"")`);
      return `LET(bad;TEXTJOIN(" ";TRUE;${tests.join(";")});IF(bad="";"OK";bad))`;
    };
    const formulas = [
      result("leader",status("TRANSPOSE("+flags(r)+")",5)),
      result("overlap",status(mask(yesterday),8)),
      ...shifts.map(s=>sum(mask(today,s))),
      result("rest_3_1",`IF(${sum(mask(today,1),mask(yesterday,3))}>0;"VP";"OK")`),
    ];
    formulas.forEach((expr,j)=>footer[j].values.push({
      ...fx(expr),userEnteredFormat:{horizontalAlignment:"CENTER",verticalAlignment:"MIDDLE",
        wrapStrategy:"WRAP",textFormat:{bold:true,fontSize:10}},
    }));
  }
  rows.push(...footer);
  const mark = (from,to,condition,ok=false) => requests.push({addConditionalFormatRule:{index:0,rule:{
    ranges:[{sheetId,startRowIndex:start+from,endRowIndex:start+to,startColumnIndex:2,endColumnIndex:days.length+2}],
    booleanRule:{condition:{type:"CUSTOM_FORMULA",values:[{userEnteredValue:
      `=AND(N("AS_CHECK")=0;${condition})`}]},format:{backgroundColor:ok?
      {red:0.8,green:0.95,blue:0.84}:{red:1,green:0.79,blue:0.79}}},
  }}});
  const here = "C"+(start+1);
  mark(0,6,`${here}="OK"`,true);
  mark(0,6,`OR(LEFT(${here};2)="C1";LEFT(${here};2)="C2";LEFT(${here};2)="C3";${here}="VP")`);
  if (checks.rules.staffing !== "off") {
    const target = `INDIRECT("_QUY_TAC!"&ADDRESS(${offset}+COLUMN();ROW()-${start+1}))`;
    mark(2,5,`LET(q;${target};IF(q<0;C${start+3}<-q;C${start+3}<>q))`);
  }
}
