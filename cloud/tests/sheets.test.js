import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportPKCS8, jwtVerify } from "jose";
import { isolatedSite } from "./isolated-site.js";
import { monthVersion } from "../src/repositories/year-data.js";
import { syncSheets, sheetsStatus } from "../src/services/sheets.js";
import { sheetRequests } from "../src/services/sheets-grid.js";

test("Sheets sends only published shifts, coalesces edits, retries and clears a recall", async t => {
  const { env, db, client } = await isolatedSite(t);
  const admin = await client("admin"), employee = await client("employee");
  const month = "2027-03", id = "local-test-spreadsheet-2027";
  const schedule = Object.fromEntries(Array.from({length:31}, (_,i) =>
    [month + "-" + String(i+1).padStart(2,"0"), {1:"1",2:"2",3:"3",4:"OFF"}]));
  const { insert, digest } = await monthVersion(db,month,schedule,"test");
  await db.batch([insert, db.prepare(`INSERT INTO operation_months(month,proposal)
    SELECT month,id FROM month_versions WHERE digest=?`).bind(digest)]);
  await syncSheets(env);
  assert.equal(await sheetsStatus(env,2027),undefined);
  const {privateKey,publicKey} = await generateKeyPair("RS256",{extractable:true});
  env.SHEETS_FILE_ID = id;
  env.SHEETS_SERVICE_ACCOUNT = JSON.stringify({client_email:"test@example.invalid",private_key:await exportPKCS8(privateKey)});
  const calls = [], sheets = [], original = globalThis.fetch;
  let fail = false, tokens = 0;
  globalThis.fetch = async (url,options) => {
    if (url === "https://oauth2.googleapis.com/token") {
      assert.equal(options.redirect,"manual");
      const {payload} = await jwtVerify(options.body.get("assertion"), publicKey, {issuer:"test@example.invalid",audience:url});
      assert.equal(payload.scope,"https://www.googleapis.com/auth/spreadsheets");
      tokens++;
      return Response.json({access_token:"local"});
    }
    if (!String(url).startsWith("https://sheets.googleapis.com/")) return original(url,options);
    assert.equal(options.redirect,"manual");
    assert.equal(options.headers.Authorization,"Bearer local");
    assert.ok(url.includes("/"+id));
    if (url.includes("?fields=")) return Response.json({sheets});
    assert.ok(url.endsWith(":batchUpdate"));
    const {requests} = JSON.parse(options.body);
    calls.push(requests);
    if (fail) return new Response(null,{status:503});
    if (requests[0].addSheet) {
      const tab = requests[0].addSheet;
      tab.merges = requests.filter(r=>r.mergeCells).map(r=>r.mergeCells.range);
      tab.properties.gridProperties = {...tab.properties.gridProperties,
        ...requests.find(r=>r.updateSheetProperties).updateSheetProperties.properties.gridProperties};
      sheets.push(tab);
    }
    const rules = requests.find(r=>r.addSheet?.properties.title==="_QUY_TAC");
    if (rules) sheets.push(rules.addSheet);
    return Response.json({});
  };
  await syncSheets(env);
  assert.equal(tokens,0);
  const write = sql => db.prepare("UPDATE operation_months SET revision=revision+1,"+sql+" WHERE month=?").bind(month).run();
  await write("current=proposal");
  await Promise.all([syncSheets(env),syncSheets(env)]);
  assert.equal(calls.length,1);
  assert.equal(sheets[0].properties.title,"03-2027");
  assert.equal(sheets[1].properties.title,"_QUY_TAC");
  assert.equal(sheets[1].properties.hidden,true);
  assert.equal(sheets[0].properties.gridProperties.frozenColumnCount,2);
  const latest = () => calls.at(-1).find(r=>r.updateCells?.range.sheetId>=200001).updateCells;
  assert.equal(sheets[0].properties.gridProperties.frozenRowCount,3);
  assert.match(latest().rows[0].values[2].userEnteredValue.stringValue,/A0 THÁNG 03\/2027/);
  assert.equal(latest().rows[1].values[2].userEnteredValue.stringValue,"01");
  assert.equal(latest().rows[2].values[2].userEnteredValue.stringValue,"T2");
  const first = () => latest().rows[3].values;
  assert.equal(first()[0].userEnteredValue.stringValue,"1");
  assert.equal(first()[2].userEnteredValue.stringValue,"1");
  assert.ok(!JSON.stringify(calls).includes("@"));
  await syncSheets(env);
  assert.equal(tokens,1);
  await write(`official_changes_json='{"2027-03-01":{"1":"DT"},"_notes":{"2027-03-01:1":"private-note-do-not-send"}}'`);
  await write(`official_changes_json='{"2027-03-01":{"1":"LD"},"_notes":{"2027-03-01:1":"private-note-do-not-send"}}'`);
  fail = true;
  await syncSheets(env);
  assert.equal(calls.length,2);
  assert.equal(first()[2].userEnteredValue.stringValue,"LĐ");
  assert.ok(first()[2].userEnteredFormat.backgroundColor);
  assert.ok(!JSON.stringify(calls).includes("private-note-do-not-send"));
  const status = (await admin("/years/2027/calendar")).sheets;
  assert.equal(status.pending,1);
  assert.equal(status.error,"Google 503");
  assert.ok(status.last);
  await employee("/years/2027/calendar",undefined,403);
  fail = false;
  await db.prepare("UPDATE web_meta SET value=json_set(value,'$.until',0) WHERE key LIKE 'sheets:%'").run();
  await syncSheets(env);
  assert.equal(calls.length,3);
  assert.deepEqual(calls.at(-1).filter(r=>!r.addConditionalFormatRule).map(r=>Object.keys(r)[0]),
    ["updateCells","updateCells","updateBorders"]);
  assert.equal((await sheetsStatus(env,2027)).pending,0);
  await db.prepare("UPDATE employee_profiles SET name='=1+1',profile_revision=profile_revision+1 WHERE employee_id=1").run();
  await syncSheets(env);
  assert.deepEqual(first()[1].userEnteredValue,{stringValue:"=1+1"});
  await write("current=NULL");
  await syncSheets(env);
  assert.equal(latest().rows.length,2);
  assert.match(JSON.stringify(latest()),/ĐÃ THU HỒI/);
  assert.deepEqual(latest().range,{sheetId:202703});
  await syncSheets(env);
  assert.equal(calls.length,5);
  await write("current=proposal");
  await syncSheets(env);
  assert.equal(calls.length,6);
  assert.equal(first()[2].userEnteredValue.stringValue,"LĐ");

  // Display-only changes can leave the scheduling generation unchanged.
  const addMonth = async (key, days) => {
    const base = Object.fromEntries(Array.from({length:days}, (_,i) =>
      [key+"-"+String(i+1).padStart(2,"0"), {1:"1",2:"2",3:"3",4:"OFF"}]));
    const version = await monthVersion(db,key,base,"test");
    await db.batch([version.insert,db.prepare(`INSERT INTO operation_months(month,current)
      SELECT month,id FROM month_versions WHERE digest=?`).bind(version.digest)]);
  };
  await addMonth("2027-04",30);
  await syncSheets(env);
  const change = (day,role) => db.prepare(`INSERT INTO personnel_changes
    (year,employee_id,effective_from,payload_json,state,created_by) VALUES(2027,88,?,?,'applied','test')`)
    .bind(day,JSON.stringify({role}));
  await db.batch([
    db.prepare("INSERT INTO employee_profiles(year,employee_id,name) VALUES(2027,88,'Sample Other')"),
    change("2027-03-01","OTHER"),
  ]);
  await syncSheets(env);
  await syncSheets(env);
  assert.match(JSON.stringify(latest()),/Sample Other/);
  await change("2027-04-01","INACTIVE").run();
  await syncSheets(env);
  await syncSheets(env);
  for (const {updateCells:sheet} of calls.slice(-2).map(batch=>batch.find(r=>r.updateCells?.range.sheetId>=200001))) {
    const visible = JSON.stringify(sheet.rows).includes("Sample Other");
    assert.equal(visible, sheet.range.sheetId === 202703);
    const key = sheet.range.sheetId === 202703 ? "2027-03" : "2027-04";
    const board = await admin("/operations/"+key+"/official");
    assert.equal(visible,board.employees.some(p=>p.id===88));
  }
  await admin("/years",{year:2028},201);
  await addMonth("2028-03",31);
  assert.equal((await sheetsStatus(env,2028)).pending,1);
  assert.equal((await sheetsStatus(env,2027)).pending,0);
  await syncSheets(env);
  assert.equal(latest().range.sheetId,202803);
  assert.equal(sheets.at(-1).properties.title,"03-2028");
  assert.equal(sheets.at(-1).properties.index,2);
  assert.equal((await sheetsStatus(env,2028)).id,id);
  assert.equal((await sheetsStatus(env,2028)).pending,0);
});

test("Sheets keeps OTHER, literal codes and the year boundary, protects unrelated tabs", () => {
  const board = {checks:{rules:{partners:1}},days:[{date:"2027-12-31",day:31,weekday:4,holiday:"Test",
    staffing:[1,2,3].map(()=>({minimum:3,leaders:1})), leader_ids:[]}],
    employees:[{id:88,name:"Test",role:"OTHER"}],schedule:{"2027-12-31":{88:"1,3"}},changed:{}};
  const requests = sheetRequests("2027-12",board,"stamp",[]);
  const rows = requests.find(r=>r.updateCells?.range.sheetId>=200001).updateCells.rows;
  assert.equal(rows.length,10);
  assert.equal(rows[3].values[1].userEnteredValue.stringValue,"Test");
  assert.equal(rows[3].values[2].userEnteredFormat.textFormat.fontSize,12);
  const old = {properties:{sheetId:202712,title:"12-2027",gridProperties:{rowCount:100}},
    conditionalFormats: requests.filter(r=>r.addConditionalFormatRule?.rule.booleanRule.condition.values[0].userEnteredValue.includes("TODAY")).map(r=>r.addConditionalFormatRule.rule)};
  const upgrade = sheetRequests("2027-12",board,"stamp",[old]);
  assert.deepEqual(upgrade.filter(r=>r.addSheet).map(r=>r.addSheet.properties.title),["_QUY_TAC"]);
  assert.equal(upgrade.filter(r=>r.mergeCells).length,4);
  assert.deepEqual(upgrade.filter(r=>r.deleteConditionalFormatRule).map(r=>r.deleteConditionalFormatRule.index),[1,0]);
  assert.equal(rows[3].values[2].userEnteredValue.stringValue,"1,3");
  assert.ok(rows[3].values[2].userEnteredFormat.backgroundColor);
  assert.throws(()=>sheetRequests("2027-12",board,"stamp",[{properties:{sheetId:202712,title:"Other"}}]));
  assert.deepEqual(sheetRequests("2027-12",null,"stamp",[]),[]);
});

test("Sheet formulas align IDs, per-day rules, double shifts and year boundary", () => {
  const rules = {partners:1};
  const days = [1,2].map(day=>({date:"2028-01-0"+day,day,weekday:day+4,leader_ids:[day],
    staffing:[{exact:2,leaders:1,partners:2},{minimum:3,leaders:1},{minimum:1,leaders:0}]}));
  const employees = [{id:2,role:"ADMIN"},{id:3,role:"OTHER"},{id:1,role:"SHIFT"}];
  const board = {days, employees, checks:{rules}, changed:{}, schedule:{
    "2028-01-01":{1:"1,3",2:"2",3:"1"}, "2028-01-02":{1:"1",2:"3",3:"2"},
  }};
  const requests = sheetRequests("2028-01",board,"stamp",[]);
  const [meta,tab] = requests.filter(r=>r.updateCells).map(r=>r.updateCells);
  const nums = r => meta.rows[r].values.map(v=>v.userEnteredValue?.numberValue);
  assert.deepEqual(nums(0).slice(10),[1,2]);
  assert.deepEqual(nums(2).slice(1),[2,-3,-1,1,1,0,2,1,1,1,0]);
  assert.deepEqual(nums(3).slice(10),[0,1]);
  const prev = meta.rows[1].values[10].userEnteredValue.formulaValue;
  assert.ok(prev.includes("'12-2027'!AG4:AG") && prev.includes("MATCH(K"));
  const formula = (r,i) => tab.rows.slice(-6)[r].values[i+2].userEnteredValue.formulaValue;
  assert.ok(formula(0,0).includes("TRANSPOSE(_QUY_TAC!K"));
  assert.ok(formula(1,0).includes("Chưa có lịch"));
  assert.ok(formula(1,1).includes("C4:C5") && formula(1,1).includes("D4:D5"));
  assert.ok(formula(5,1).includes("(3|1,3)") && formula(5,1).includes("(1|1,3)"));
  for (const shift of [1,2,3]) {
    const expr = formula(shift+1,0);
    assert.ok(expr.includes("C4:C5"));
    const re = new RegExp(expr.match(/;"([^"]+)"/)[1]);
    const count = ["1,3","2","CT","T","LĐ","P","BKD",""].filter(code=>re.test(code)).length;
    assert.equal(count,1);
  }
  const current = {properties:{sheetId:202801,title:"01-2028",gridProperties:{rowCount:100}},
    merges:[{startColumnIndex:2,endRowIndex:1}],
    conditionalFormats:requests.filter(r=>r.addConditionalFormatRule).map(r=>r.addConditionalFormatRule.rule)};
  const hidden = requests.find(r=>r.addSheet?.properties.hidden).addSheet;
  Object.assign(rules,{staffing:"off",leader:"off",overlap:"off",rest_3_1:"off"});
  const refresh = sheetRequests("2028-01",board,"stamp",[current,hidden]);
  assert.equal(refresh.filter(r=>r.deleteConditionalFormatRule).length,3);
  assert.equal(refresh.filter(r=>r.addConditionalFormatRule).length,2);
  const footer = refresh.find(r=>r.updateCells?.range.sheetId===202801).updateCells.rows.slice(-6);
  for (const i of [0,1,5]) assert.equal(footer[i].values[2].userEnteredValue.formulaValue,'="Tắt"');
  const recall = sheetRequests("2028-01",null,"stamp",[current,hidden]);
  assert.deepEqual(recall.find(r=>r.updateCells?.range.sheetId===100001).updateCells.rows,[]);
});
test("SHIFT T matches ADMIN text on lavender, BKD is orange and changed backgrounds are preserved", () => {
  const board = {days:[{date:"2027-12-01",day:1,weekday:2,leader_ids:[1],
    staffing:Array(3).fill({exact:1,leaders:1,partners:1})}], checks:{rules:{partners:1}},
    employees:["SHIFT","ADMIN","OTHER","OTHER"].map((role,id)=>({role,id:id+1})),
    changed:{"2027-12-01:1":true},schedule:{"2027-12-01":{1:"T",2:"T",3:"T",4:"BKD"}}};
  const tab = sheetRequests("2027-12",board,"stamp",[]).find(r=>r.updateCells?.range?.sheetId===202712).updateCells;
  const [shift,admin,other,bkd] = tab.rows.slice(3,7).map(r=>r.values[2].userEnteredFormat);
  assert.deepEqual(shift.textFormat,admin.textFormat);
  const fresh = sheetRequests("2027-12",{...board,changed:{}},"stamp",[])
    .find(r=>r.updateCells?.range?.sheetId===202712).updateCells;
  assert.deepEqual(fresh.rows[3].values[2].userEnteredFormat.backgroundColor,{red:238/255,green:228/255,blue:1});
  assert.equal(bkd.textFormat.bold,shift.textFormat.bold);
  assert.deepEqual(bkd.textFormat.foregroundColor,{red:180/255,green:83/255,blue:9/255});
  assert.equal(shift.textFormat.bold,false);
  assert.equal(shift.backgroundColor.blue,0.65);
  assert.deepEqual(admin.textFormat,other.textFormat);
  assert.equal(admin.textFormat.bold,false);
});
