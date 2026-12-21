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
    if (requests[0].addSheet) sheets.push(requests[0].addSheet);
    return Response.json({});
  };
  await syncSheets(env);
  assert.equal(tokens,0);
  const write = sql => db.prepare("UPDATE operation_months SET revision=revision+1,"+sql+" WHERE month=?").bind(month).run();
  await write("current=proposal");
  await Promise.all([syncSheets(env),syncSheets(env)]);
  assert.equal(calls.length,1);
  assert.equal(sheets[0].properties.title,"03-2027");
  assert.equal(sheets[0].properties.gridProperties.frozenColumnCount,2);
  const latest = () => calls.at(-1).at(-1).updateCells;
  const first = () => latest().rows.find(r=>r.values[0].userEnteredValue.stringValue==="1").values;
  assert.equal(first()[2].userEnteredValue.stringValue,"1");
  assert.ok(!JSON.stringify(calls).includes("@"));
  await syncSheets(env);
  assert.equal(tokens,1);
  await write(`official_changes_json='{"2027-03-01":{"1":"DT"},"_notes":{"2027-03-01:1":"hidden"}}'`);
  await write(`official_changes_json='{"2027-03-01":{"1":"LD"},"_notes":{"2027-03-01:1":"hidden"}}'`);
  fail = true;
  await syncSheets(env);
  assert.equal(calls.length,2);
  assert.equal(first()[2].userEnteredValue.stringValue,"LĐ");
  assert.ok(first()[2].userEnteredFormat.backgroundColor);
  assert.ok(!JSON.stringify(calls).includes("hidden"));
  const status = (await admin("/years/2027/calendar")).sheets;
  assert.equal(status.pending,1);
  assert.equal(status.error,"Google 503");
  assert.ok(status.last);
  await employee("/years/2027/calendar",undefined,403);
  fail = false;
  await db.prepare("UPDATE web_meta SET value=json_set(value,'$.until',0) WHERE key LIKE 'sheets:%'").run();
  await syncSheets(env);
  assert.equal(calls.length,3);
  assert.equal(calls.at(-1).length,1);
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
  for (const {updateCells:sheet} of calls.slice(-2).map(batch=>batch.at(-1))) {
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
  const board = {days:[{date:"2027-12-31",day:31,weekday:4,holiday:"Test"}],
    employees:[{id:88,name:"Test",role:"OTHER"}],schedule:{"2027-12-31":{88:"1,3"}},changed:{}};
  const requests = sheetRequests("2027-12",board,"stamp",[]);
  const rows = requests.at(-1).updateCells.rows;
  assert.equal(rows[2].values[1].userEnteredValue.stringValue,"Khác");
  assert.equal(rows[3].values[2].userEnteredValue.stringValue,"1,3");
  assert.ok(rows[3].values[2].userEnteredFormat.backgroundColor);
  assert.throws(()=>sheetRequests("2027-12",board,"stamp",[{properties:{sheetId:202712,title:"Other"}}]));
  assert.deepEqual(sheetRequests("2027-12",null,"stamp",[]),[]);
});
