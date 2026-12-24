// Vue component test without a browser. Render the real templates, including the dialogs.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { parse, compileScript } from "vue/compiler-sfc";
import ts from "typescript";
import * as vue from "vue";
import { setTimeout as wait } from "node:timers/promises";

const require = createRequire(import.meta.url);
const node = (type, text = "") => ({
  type,
  text,
  children: [],
  props: {},
  listeners: {},
  getRootNode() {
    return document;
  },
  addEventListener(e, fn) {
    this.listeners[e] = fn;
  },
  removeEventListener() {},
  options: [],
  validity: { customError: false },
  setCustomValidity(message) { this.validity.customError = !!message; },
});
const renderer = vue.createRenderer({
  createElement: (type) => node(type),
  createComment: (t) => node("comment"),
  createText: (t) => node("text", t),
  setText: (n, t) => (n.text = t),
  setElementText: (n, t) => {
    n.text = t;
    n.children = [];
  },
  patchProp: (n, k, old, v) => {
    if (k === "value") n.value = n._value = v;
    n.props[k] = v;
  },
  parentNode: (n) => n.parent,
  nextSibling: (n) => n.parent?.children[n.parent.children.indexOf(n) + 1],
  insert(n, parent, anchor) {
    n.parent = parent;
    parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, n);
  },
  remove(n) {
    if (n.parent) n.parent.children = n.parent.children.filter((c) => c !== n);
  },
  insertStaticContent(text, parent) {
    const child = node("static", text);
    child.parent = parent;
    parent.children.push(child);
    return [child, child];
  },
});
function compile(file, imports) {
  const source = readFileSync(new URL("../src/" + file, import.meta.url), "utf8");
  const code = file.endsWith(".vue")
    ? compileScript(parse(source, { filename: file }).descriptor, {
        id: "planning",
        inlineTemplate: true,
      }).content
    : source;
  const js = ts.transpile(code, {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  });
  const exports = {};
  const load = (key) =>
    key.endsWith("/dates") ? compile("dates.ts", {}) : key === "vue"
      ? vue
      : (imports[key] ??
        (key.endsWith(".vue")
          ? {
              default: {
                inheritAttrs: false,
                setup(_, ctx) {
                  return () => vue.h("section", ctx.slots.default?.());
                },
              },
            }
          : require(key)));
  new Function("require", "exports", js)(load, exports);
  return exports;
}
const flatten = (n) => [n, ...n.children.flatMap(flatten)];
const text = (n) =>
  flatten(n)
    .filter((x) => x.type !== "comment")
    .map((x) => x.text ?? "")
    .join("")
    .trim();

export async function planningUi(origin, token) {
  const raw = globalThis.fetch;
  const headers = { Origin: origin };
  if (token) headers.Cookie = "CF_Authorization=" + token;
  globalThis.fetch = (path, options = {}) =>
    typeof path === "string" && path.startsWith("/api/")
      ? raw(origin + path, {
          ...options,
          headers: { ...headers, ...options.headers },
        })
      : raw(path, options);
  globalThis.location = { hash: "#annual" };
  globalThis.window = {
    addEventListener() {},
    scrollTo() {},
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
  };
  globalThis.Document = class Document {};
  globalThis.ShadowRoot = class ShadowRoot {};
  globalThis.document = new Document();
  const api = compile("api.ts", {});
  const state = compile("state.ts", { "./api": api });
  const me = await api.api("/auth/me");
  api.setCsrf(me.csrf);
  await state.loadBootstrap();
  let app, root;
  async function mount(name) {
    app?.unmount();
    root = node("root");
    const component = compile("views/" + name + ".vue", {
      "../api": api,
      "../state": state,
    }).default;
    app = renderer.createApp(component);
    app.mount(root);
    await vue.nextTick();
  }
  async function click(label) {
    for (let i = 0; i < 100; i++) {
      const found = flatten(root).find(
        (n) => n.type === "button" && !n.props.disabled && text(n) === label,
      );
      if (found) {
        if (found.props.type === "submit") {
          let form = found.parent;
          while (form && form.type !== "form") form = form.parent;
          assert.ok(form, "Missing form for " + label);
          await form.props.onSubmit({ preventDefault() {} });
        } else await found.props.onClick({});
        await vue.nextTick();
        return;
      }
      await wait(30);
    }
    assert.fail(
      "Missing enabled button: " +
        label +
        " " +
        state.toast.message +
        " " +
        flatten(root)
          .filter((n) => n.type === "button")
          .slice(0, 6)
          .map(text)
          .join("|"),
    );
  }
  return {
    async start(workflow, options) {
      await state.refreshJobs();
      state.selectMonth(options.month ?? "2027-12");
      const monthly = Boolean(options.month);
      await mount(monthly ? "MonthlyView" : "AnnualView");
      await click(
        monthly ? (workflow === "repair" ? "Chạy repair" : "Repair Tết") : state.workflowNames[workflow],
      );
      if (workflow === "replan") {
        const input = flatten(root).find((n) => n.type === "input" && n.props.type === "number");
        input.props["onUpdate:modelValue"](options.staff_per_shift);
        await vue.nextTick();
      }
      await click(monthly ? "Bắt đầu repair" : "Bắt đầu");
      assert.ok(!state.toast.error, state.toast.message);
      const job = state.state.jobs[0];
      assert.equal(job.workflow, workflow);
      assert.ok(["queued", "running", "succeeded"].includes(job.status));
      app.unmount();
      app = null;
      return job.id;
    },
    async apply(id) {
      state.state.resultJobId = id;
      await mount("AnnualView");
      await click("Áp dụng phương án");
      assert.ok(!state.toast.error, state.toast.message);
      app.unmount();
      app = null;
    },
    close() {
      app?.unmount();
      globalThis.fetch = raw;
    },
  };
}

function setupDocument() {
  globalThis.Document = class Document {};
  globalThis.document = new Document();
}

export async function accountUi() {
  setupDocument();
  const state = vue.reactive({ year: 2027, month: "2027-01", refresh: 0 });
  const admin = vue.ref(false);
  const store = { state, admin, fail: assert.fail, roleLabels: {}, workflowNames: {} };
  const reads = [];
  const api = {
    async api(path) {
      if (path === "/config") return { workflows: {}, labels: {} };
      if (path.endsWith("/calendar")) return null;
      reads.push(path);
      return {
        ...state,
        order: [7, 9],
        directory: [
          { id: 7, name: "Linked", in_year: 1 },
          { id: 9, name: "Leader", in_year: 1 },
          { id: 12, name: "Returning", in_year: 0 },
        ],
        people: [{ id: 7, name: "Linked", role: "INACTIVE" }],
        changes: [],
        pending: [],
        accounts: [
          {
            id: 2,
            employee_id: 7,
            name: "Linked",
            access_email: "linked@example.invalid",
            role: "employee",
            active: 1,
          },
          { id: 1, name: "Test", access_email: "test@example.invalid", role: "viewer", active: 1 },
        ],
      };
    },
  };
  const shared = compile("usePersonnel.ts", { "./api": api, "./state": store });
  const deps = { "../api": api, "../state": store, "../usePersonnel": shared };
  deps["../components/AccountSettings.vue"] = compile("components/AccountSettings.vue", deps);
  const root = node("root");
  const mount = async (view) => {
    const app = renderer.createApp(compile("views/" + view + ".vue", deps).default);
    app.mount(root);
    await wait(0);
    return app;
  };
  const settings = await mount("SettingsView");
  assert.doesNotMatch(text(root), /Tài khoản độc lập/);
  assert.equal(reads.length, 0);
  admin.value = true;
  await wait(0);
  assert.match(text(root), /Tài khoản độc lập/);
  assert.doesNotMatch(text(root), /linked@example.invalid/);
  assert.doesNotMatch(text(root), /Dữ liệu ưu tiên|OT cho Replan|Ngày đã công bố/);
  assert.ok(!reads.some((path) => path.includes("priority-inputs")));
  const click = async (label) => {
    flatten(root)
      .find((n) => n.type === "button" && (text(n) === label || n.props["aria-label"] === label))
      .props.onClick({});
    await vue.nextTick();
  };
  await click("Tạo tài khoản");
  assert.match(text(root), /Email đăng nhập Zero Trust/);
  assert.doesNotMatch(text(root), /Tên đăng nhập|ID nhân sự/);
  await click("Hủy");
  await click("Sửa tài khoản Test");
  assert.match(text(root), /Trạng thái tài khoản/);
  Object.assign(state, { year: 2028, month: "2028-01" });
  await wait(0);
  assert.equal(reads.at(-1), "/years/2028/personnel?month=2028-01");
  assert.doesNotMatch(text(root), /Trạng thái tài khoản/);
  settings.unmount();
  const personnel = await mount("PersonnelView");
  assert.match(text(root), /Thêm nhân sự/);
  assert.doesNotMatch(text(root), /Tạo tài khoản|Tài khoản độc lập/);
  await click("Sắp xếp");
  const ordered = () => flatten(root).filter((n) => n.type === "li" && n.props.draggable);
  assert.equal(ordered().length, 2);
  ordered()[1].props.onDragstart({});
  ordered()[0].props.onDrop({ preventDefault() {} });
  await vue.nextTick();
  assert.match(text(ordered()[0]), /Leader/);
  await click("Đưa xuống Leader");
  assert.match(text(ordered()[0]), /Linked/);
  await click("Hủy");
  await click("Sửa Linked");
  assert.match(text(root), /Trạng thái tài khoản/);
  await click("Hủy");
  await click("Thêm nhân sự");
  assert.doesNotMatch(text(root), /Trạng thái tài khoản/);
  assert.match(text(root), /Tài khoản ứng dụng/);
  assert.match(text(root), /Email đăng nhập Zero Trust/);
  assert.doesNotMatch(text(root), /Tên đăng nhập/);
  const choice = flatten(root).find((n) => n.type === "select" && text(n).includes("Returning"));
  assert.ok(choice);
  assert.doesNotMatch(text(choice), /Linked/);
  const idField = () => flatten(root).find((n) => n.type === "input" && n.props.type === "number");
  assert.equal(idField().value, 13);
  choice.props["onUpdate:modelValue"](12);
  choice.props.onChange();
  await vue.nextTick();
  assert.equal(idField().value, 12);
  assert.ok(flatten(root).some((n) => n.type === "input" && n.value === "Returning" && n.props.readonly));
  personnel.unmount();
}

export async function policyUi() {
  setupDocument();
  const defaults = {
    leader: "block",
    overlap: "block",
    staffing: "block",
    headcount: null,
    leaders: null,
    partners: 1,
  };
  const policy = {
    revision: 4,
    proposed: { ...defaults, staffing: "warn", headcount: 3 },
    official: { ...defaults, headcount: 4, leaders: 0 },
  };
  let saved;
  const component = compile("components/operations/OperationalPolicy.vue", {
    "../../state": { notify() {}, fail: assert.fail },
    "../../api": {
      async api(path, method, body) {
        if (method === "PUT") return (saved = structuredClone(body));
        return { defaults, policy, labels: { leader: "A", overlap: "B", staffing: "C" } };
      },
    },
  }).default;
  const root = node("root");
  const app = renderer.createApp(component);
  app.mount(root);
  await wait(0);
  const all = (type) => flatten(root).filter((n) => n.type === type);
  assert.equal(all("table").length, 1);
  assert.equal(all("select").length, 6);
  assert.equal(all("input").length, 3);
  assert.match(text(root), /đang khác nhau/);
  assert.equal(saved, undefined);
  const save = () => all("form")[0].props.onSubmit({ preventDefault() {} });
  await save();
  assert.deepEqual(saved.proposed, { ...policy.official, staffing: "warn" });
  assert.deepEqual(saved.official, policy.official);
  assert.ok(!Object.hasOwn(saved, "confirm_swaps"));
  all("button")[0].props.onClick();
  await vue.nextTick();
  await save();
  assert.deepEqual(saved, { proposed: defaults, official: defaults, revision: 4 });
  app.unmount();
}

export async function reviewUi() {
  setupDocument();
  const admin = vue.ref(false);
  const store = { admin, dateText: (s) => s };
  const ReviewDialog = compile("components/operations/ReviewDialog.vue", {
    "../../state": store,
  }).default;
  const HistoryDialog = compile("components/operations/HistoryDialog.vue", {
    "../../state": store,
  }).default;
  const board = {
    month: "2027-02",
    employees: [{ id: 1, name: "Nguyễn Văn A" }],
    history: [
      {
        id: 9,
        epoch: 1,
        action: "Nhập Excel lãnh đạo",
        actor: "admin",
        stamp: "2027-01-20T00:00:00Z",
        filename: "Lich-Tet.xlsx",
        changes: [],
        exceptions: [
          {
            day: "2027-02-06",
            shift: 1,
            message: "Phụ trách 0/1 người.",
            actor: "admin",
            reason: "Trực Tết",
            stamp: "2027-01-20T00:00:00Z",
          },
        ],
      },
    ],
  };
  const preview = {
    changes: [],
    checks: {
      rows: [],
      counts: {},
      rules: {},
      issues: [
        {
          day: "2027-02-06",
          shift: 1,
          rule: "leader",
          level: "block",
          key: "k1",
          approved: true,
          message: "Phụ trách 0/1 người.",
        },
        {
          day: "2027-02-07",
          shift: 2,
          rule: "staffing",
          level: "block",
          key: "k2",
          message: "Có 2 người, cần đúng 3.",
        },
        {
          day: "2027-02-07",
          shift: 0,
          rule: "overlap",
          level: "warn",
          message: "Gối ca 0/1 người.",
        },
      ],
    },
  };
  let confirmed;
  const root = node("root");
  const app = renderer.createApp({
    setup: () => () =>
      vue.h("div", [
        vue.h(ReviewDialog, {
          board,
          preview,
          title: "Kiểm tra lịch",
          error: "",
          busy: false,
          onConfirm: (accept, approval) => (confirmed = { accept, approval }),
        }),
        vue.h(HistoryDialog, { board, canSwap: true }),
      ]),
  });
  app.mount(root);
  await wait(0);
  assert.match(text(root), /Cần quản lý duyệt vi phạm/);
  assert.doesNotMatch(text(root), /Lich-Tet\.xlsx/);
  assert.doesNotMatch(text(root), /06\/02/);
  assert.match(text(root), /Giữ nguyên 1 vi phạm đã duyệt/);
  const confirmBtn = () => flatten(root).find((n) => n.type === "button" && text(n) === "Xác nhận");
  assert.equal(confirmBtn().props.disabled, true);
  admin.value = true;
  await vue.nextTick();
  assert.match(text(root), /Lich-Tet\.xlsx/);
  assert.match(text(root), /Trực Tết/);
  const boxes = flatten(root).filter((n) => n.type === "input" && n.props.type === "checkbox");
  assert.equal(boxes.length, 2);
  boxes[0].checked = true;
  boxes[0].listeners.change({ target: boxes[0] });
  boxes[1].checked = true;
  boxes[1].listeners.change({ target: boxes[1] });
  await vue.nextTick();
  assert.equal(confirmBtn().props.disabled, true);
  const area = flatten(root).find((n) => n.type === "textarea");
  area.value = "  Lãnh đạo phê duyệt lịch Tết  ";
  area.listeners.input({ target: area });
  await vue.nextTick();
  assert.equal(confirmBtn().props.disabled, false);
  confirmBtn().props.onClick({});
  assert.deepEqual(confirmed, {
    accept: true,
    approval: { exceptions: ["k2"], reason: "Lãnh đạo phê duyệt lịch Tết" },
  });
  app.unmount();
}

export async function attendanceUi(month) {
  setupDocument();
  const component = compile("views/AttendanceView.vue", {
    "../api": { api: async () => month },
    "../attendance": compile("attendance.ts", {}),
    "../state": { state: { month: "2027-03", year: 2027, years: [{ year: 2027 }] }, fail: assert.fail, codeText: String },
  }).default;
  const root = node("root");
  const app = renderer.createApp(component);
  app.mount(root);
  await wait(0);
  assert.ok(flatten(root).some((n) => n.type === "button" && text(n) === "Chấm công"));
  assert.equal(flatten(root).filter((n) => n.type === "select").length, month.people.length * 31);
  const click = async (label) => {
    flatten(root)
      .find((n) => n.type === "button" && text(n) === label)
      .props.onClick();
    await vue.nextTick();
  };
  for (const row of flatten(root).filter((n) => n.type === "tr")) {
    const summary = flatten(row)
      .filter((n) => n.type === "th" || n.type === "td")
      .slice(-9);
    assert.ok(summary.slice(0, 6).every((cell) => cell.props.style?.right == null));
    assert.deepEqual(
      summary.slice(6).map((cell) => cell.props.style.right),
      ["104px", "52px", "0px"],
    );
  }
  await click("Chấm công lễ");
  await click("Cấu hình");
  assert.ok(text(root).includes("Trực ca tại cơ quan"));
  app.unmount();
}

export async function cellActionsUi() {
  setupDocument();
  globalThis.window = { setInterval };
  const day = "2027-01-15",
    person = { id: 1, name: "Test", role: "SHIFT" };
  for (const [channel, role, code] of [
    ["official", "admin", "1"],
    ["proposed", "admin", "CT"],
    ["proposed", "employee", "1"],
    ["official", "employee", "1"],
    ["official", "viewer", "1"],
  ]) {
    const state = { month: "2027-01", today: day, years: [], user: { role, employee_id: 1 } };
    const board = {
      version_id: 1,
      today: day,
      demo: false,
      published: channel === "official",
      days: [{ date: day, day: 15, weekday: 4 }],
      statistics: [],
      temporary: true, phase: role === "admin" ? "review" : "swap",
      employees: [person],
      registrations: [],
      pending: [],
      history: [],
      swappable: ["1"],
      shift_hours: { 1: { start: "22:45", end: "07:30", start_day_offset: -1, end_day_offset: 0 } },
      schedule: { [day]: { 1: code } },
      notes: { [day + ":1"]: "Test note" },
      abroad: { [day + ":1"]: true },
    };
    const store = {
      state,
      admin: vue.ref(role === "admin"),
      codeText: String,
      codeLabels: { 1: "Night", CT: "Trip" },
      fail: assert.fail,
    };
    const view = compile("components/operations/CalendarBoard.vue", {
      "../../state": store,
      "../../api": { api: async (path) => (path.endsWith("/index") ? { today: day } : board) },
      "./registrations": compile("components/operations/registrations.ts", { "../../state": store }),
      "../ScheduleGrid.vue": compile("components/ScheduleGrid.vue", {
        "../state": { codeText: String, roleLabels: { SHIFT: "Shift", ADMIN: "Partial", OTHER: "Other" } },
      }),
    }).default;
    const root = node("root"),
      app = renderer.createApp(view, { channel });
    app.mount(root);
    try {
      await wait(0);
      const button = (label) => flatten(root).find((n) => n.type === "button" && text(n) === label);
      assert.ok(!button("Đổi ca") && !button("Sửa ô"));
      const cell = flatten(root).find(n => n.props.class?.includes("cell-content"));
      assert.equal(flatten(root).some(n => n.props["aria-current"] === "date"), channel === "official");
      assert.ok(cell.props["aria-label"].includes("15/01/2027"));
      cell.props.onClick({ currentTarget: { getBoundingClientRect: () => ({}) } });
      await vue.nextTick();
      if (code === "1") assert.match(text(root), /Ca đêm từ 22h45 \(hôm trước\) - 7h30/);
      assert.equal(!!button("Sửa ô"), role === "admin" || (role === "employee" && channel === "official"));
      assert.equal(!!button("Đổi ca"), role !== "viewer" && code === "1");
      if (channel === "proposed") {
        assert.equal(!!button("Lịch tối ưu"), role !== "employee");
        assert.equal(!!button("Lịch công bố lần 1"), role !== "employee");
        assert.equal(!!button("Công bố lần 1"), role === "admin");
        assert.ok(button("Lịch công bố lần 2") && button("Lịch chính thức"));
      }
      if (code === "CT") {
        button("Sửa ô").props.onClick();
        await vue.nextTick();
        assert.ok(flatten(root).some((n) => n.type === "input" && n.value === "Test note"));
      } else if (button("Đổi ca")) {
        button("Đổi ca").props.onClick();
        await vue.nextTick();
        assert.equal(flatten(root).filter(n => n.props.class?.includes("cell-picked")).length, 1);
      }
    } finally {
      app.unmount();
    }
  }
}

export async function shiftSettingsUi(view) {
  setupDocument();
  let saved;
  const component = compile("components/ShiftSettings.vue", {
    "../state": { notify() {}, fail: assert.fail, codeText: String },
    "../api": { async api(path, method, body) {
      assert.equal(path, "/years/2027/shifts");
      if (method==="PUT") {
        saved = JSON.parse(JSON.stringify(body));
        return {generation:view.generation+1,planned:false};
      }
      return structuredClone(view);
    }},
  }).default;
  const root=node("root");
  const app=renderer.createApp(component,{year:2027,generation:view.generation});
  app.mount(root);
  await wait(0);
  try {
    const nodes=flatten(root);
    assert.equal(nodes.filter(n=>n.props.type==="time").length,6);
    assert.match(text(root),/Cấu hình ca trực/);
    await nodes.find(n=>n.type==="form").props.onSubmit({preventDefault(){}});
    assert.deepEqual(saved.rows,view.months[0].rows);
    assert.equal(saved.from,1);
    assert.equal(saved.to,12);
    assert.equal(saved.history,null);

    const dates=Object.keys(view.history);
    const [first,second,third]=view.people;
    const paste=async (person,date,value)=>{
      const target=flatten(root).find(n=>n.props["aria-label"]===person.name+" "+date);
      let prevented=false;
      target.props.onPaste({preventDefault(){prevented=true;}, clipboardData:{getData:()=>value}});
      assert.ok(prevented);
      await vue.nextTick();
      const failed=text(root).includes("Chưa dán") || text(root).includes("vượt bảng");
      await nodes.find(n=>n.type==="form").props.onSubmit({preventDefault(){}});
      await vue.nextTick();
      return failed;
    };
    assert.equal(await paste(first,dates[0],"1\t2\t\tđt\tBKĐ\r\nCT\tT\t3\t\t\r\n"),false);
    assert.deepEqual(dates.map(d=>saved.history[d][first.id]),["1","2","OFF","DT","BKD"]);
    assert.deepEqual(dates.map(d=>saved.history[d][second.id]),["CT","T","3","OFF","OFF"]);
    assert.equal(saved.history[dates[0]][third.id],"");
    assert.equal(await paste(third,dates[0],"LĐ"),false);
    assert.equal(saved.history[dates[0]][third.id],"LD");
    assert.equal(await paste(first,dates[1]," "+second.name.toLowerCase()+" \tĐT\t1\n"+first.name+"\t3\t2"),false);
    assert.equal(saved.history[dates[1]][second.id],"DT");
    assert.equal(saved.history[dates[1]][first.id],"3");
    const before=structuredClone(saved.history);
    for(const invalid of ["2\t1\n3\t1,3","1\t2\n3",first.name+"\t3\n"+first.name+"\t2","Unknown\t1","1\t2\t3\t1\t2\t3"]){
      assert.equal(await paste(first,dates[0],invalid),true);
      assert.deepEqual(saved.history,before);
    }
    assert.equal(await paste(view.people.at(-1),dates[0],"2\n1"),true);
    assert.deepEqual(saved.history,before);
  } finally { app.unmount(); }
}

export async function todayColumnUi() {
  setupDocument();
  const roleLabels = { SHIFT: "Full", ADMIN: "Partial", OTHER: "Other" };
  const grid = compile("components/ScheduleGrid.vue", {
    "../state": { codeText: String, roleLabels },
  }).default;
  const dates = ["2027-03-14", "2027-03-15"];
  const data = {
    employees: Object.keys(roleLabels).map((role, id) => ({ id, name: role, role })),
    days: dates.map((date, i) => ({ date, day: 14 + i, weekday: i ? 0 : 6, holiday: i ? "Test" : "" })),
    changed: { "2027-03-14:1": true },
    schedule: { [dates[0]]: {0:"T",1:"T",2:"T"} }, statistics: [],
  };
  const today = vue.ref(dates[0]);
  const root = node("root");
  const app = renderer.createApp({ render: () => vue.h(grid, { data, today: today.value }) });
  app.mount(root);
  try {
    for (const date of [...dates, "2027-04-01", undefined]) {
      today.value = date;
      await vue.nextTick();
      assert.equal(flatten(root).filter(n => n.props.class?.includes("code-shift-t")).length, 1);
      const marked = flatten(root).filter(n => n.props.class?.split(" ").includes("today"));
      if (!dates.includes(date)) {
        assert.equal(marked.length, 0);
        continue;
      }
      assert.equal(marked.length, 5);
      assert.equal(marked[0].props["aria-current"], "date");
      assert.equal(text(marked[0]), date.slice(-2));
      assert.equal(marked.some(n => n.props.class.includes("schedule-changed")), date === dates[0]);
    }
  } finally {
    app.unmount();
  }
}

// Exercise the real grid -> dialog -> request boundary, without writing to a live API.
export async function scheduleFlowUi(flow) {
  setupDocument();
  globalThis.window = { setInterval };
  const month = "2027-01", day = month + "-05", next = month + "-16";
  const state = { month, today: day, years: [], user: { role: "employee", employee_id: 1 } };
  const store = {
    state, admin: vue.ref(false), codeText: String, dateText: String,
    codeLabels: { 1: "Night", 2: "Day", BKD: "Unavailable", T: "Hành chính" },
    roleLabels: { SHIFT: "Shift", ADMIN: "Partial", OTHER: "Other" },
    notify() {}, fail: assert.fail,
  };
  const proposed = flow.startsWith("register");
  const data = {
    month, version_id: 1, revision: 7, today: day, demo: false, opened: true,
    published: !proposed, temporary: flow === "register-temp" || !proposed,
    employees: [{id: 1, name: "A", role: "SHIFT"}, {id: 2, name: "B", role: "ADMIN"}],
    days: [day, next].map((date, i) => ({date, day: i ? 16 : 5, weekday: i ? 5 : 1})),
    schedule: { [day]: {1: "1", 2: "2"}, [next]: {1: "2", 2: "1"} },
    history: [], statistics: [], swappable: ["1", "2"], alternatives: {},
    registrations: flow === "repair" ? [{day, employee_id: 1, code: "CT", note: "Note"}] : [],
  };
  const posts = [];
  async function api(path, method, body) {
    if (body) posts.push({path, body});
    return path.endsWith("/index") ? {today: day} : data;
  }
  const imports = {
    "../../state": store, "../../api": {api},
    "../ScheduleGrid.vue": compile("components/ScheduleGrid.vue", {"../state": store}),
    "./registrations": compile("components/operations/registrations.ts", {"../../state": store}),
  };
  if (proposed) imports["./RegistrationDialog.vue"] = compile("components/operations/RegistrationDialog.vue", {
    ...imports, "../DateField.vue": compile("components/DateField.vue", {}),
  });
  const repair = flow === "repair";
  const view = compile("components/operations/" + (repair ? "RepairRegistrations" : "CalendarBoard") + ".vue", imports).default;
  const root = node("root");
  const app = renderer.createApp(view, repair ? {data, result:false} : {registration:proposed,channel: proposed ? "proposed" : "official"});
  const all = () => flatten(root);
  const click = async label => {
    const button = all().find(n => n.type === "button" && text(n) === label);
    assert.ok(button && !button.props.disabled, label);
    button.props.onClick({});
    await wait(0);
  };
  const pick = async i => {
    const cell = all().filter(n => n.props.class?.includes("cell-content"))[i];
    cell.props.onClick({currentTarget: {getBoundingClientRect: () => ({})}});
    await vue.nextTick();
  };
  app.mount(root);
  try {
    await wait(0);
    if (flow === "register-temp") await click("Đăng ký");
    await pick(0);
    if (repair) {
      assert.ok(text(root).includes("A · 05/01/2027"));
      assert.ok(text(root).includes("Note"));
      return;
    }
    if (proposed) {
      if (flow === "register-T") {
        await click("T · Hành chính");
        assert.doesNotMatch(text(root), /Nước ngoài|Nội dung công tác|Nội dung đào tạo/);
      }
      const inputs = all().filter(n => n.props.placeholder === "dd/mm/yyyy");
      assert.deepEqual(inputs.map(n=>n.value), ["05/01/2027","05/01/2027"]);
      inputs[1].props.onInput({target:{value:"16/01/2027"}});
      await vue.nextTick();
      await all().find(n=>n.type==="form").props.onSubmit({preventDefault(){}});
      assert.equal(posts[0].path, "/months/2027-01/registrations");
      assert.equal(posts[0].body.until, next);
      assert.equal(posts[0].body.day, day);
      assert.equal(posts[0].body.code, flow === "register-T" ? "T" : "BKD");
      assert.equal(posts[0].body.note, "");
      assert.equal(posts[0].body.abroad, null);
    } else {
      if (flow === "swap") {
        await click("Đổi ca");
        await pick(3);
        await click("Xem trước · 2 ô");
        assert.deepEqual(posts[0].body.pairs, [[{day,employee_id:1},{day:next,employee_id:2}]]);
      } else {
        await click("Sửa ô");
        await click("Kiểm tra thay đổi");
        assert.equal(posts[0].body.cells[0].day, day);
      }
      assert.equal(posts[0].path, "/operations/2027-01/official/edit");
      assert.equal(posts[0].body.preview, true);
    }
    assert.equal(posts.length, 1);
    assert.equal(posts[0].body.revision, 7);
  } finally { app.unmount(); }
}

export async function reportPeriodsUi() {
  setupDocument();
  let requests = 0;
  const rows = q => [{ employee_id: 1, name: "Test", counts: {}, q, standard_work: 2 }];
  const imports = {
    "../state": { state: {year: 2027, years: [{year: 2027}]}, numberText: String, codeText: String, roleLabels: {} },
    "../api": { api: async () => {
      requests++;
      return {year: 2027, today: "2027-06-15", months: ["2027-06"], proposed: ["2027-07"],
        missing: [], people: [], past: rows(1), future: rows(3), annual: rows(4),
        details: [{employee_id: 1, name: "Test", code: "CT", start: "2027-06-01", end: "2027-06-02", days: 2, note: "Demo CT"}]};
    } },
  };
  imports["../components/StatisticsTable.vue"] = compile("components/StatisticsTable.vue", imports);
  const root = node("root");
  const app = renderer.createApp(compile("views/ReportsView.vue", imports).default);
  app.mount(root);
  await wait(0);
  assert.match(text(root), /14\/06\/2027/);
  assert.ok(flatten(root).some(n => n.props.class === "deficit"));
  for (const [label, expected] of [["Tương lai","Dự kiến tháng 7"],["Tổng năm","Thực tế + Tương lai"]]) {
    flatten(root).find(n => n.type === "button" && text(n) === label).props.onClick();
    await vue.nextTick();
    assert.ok(text(root).includes(expected));
    assert.ok(flatten(root).some(n => n.props.class === "surplus"));
  }
  assert.equal(requests, 1);
  assert.doesNotMatch(text(root), /Xuất Excel/);
  const button = label => flatten(root).find(n => n.type === "button" && text(n) === label);
  button("Chi tiết CT-ĐT").props.onClick();
  await wait(0);
  assert.match(text(root), /Demo CT/);
  assert.doesNotMatch(text(root), /Xuất Excel/);
  button("Làm mới").props.onClick();
  await wait(0);
  assert.equal(requests, 2);
  app.unmount();
}

export async function annualCandidateStatsUi() {
  setupDocument();
  let applied = false;
  let candidateCalls = 0;
  const rows = (q) => [{
    employee_id: 1, name: "Test A", basic_work: q, holiday_work: 0,
    past_work: 0, future_work: q, shift_ot_minutes: 0, task_ot_minutes: 0,
    counts: {}, q, standard_work: 250,
  }];
  const job = () => ({
    id: 7, workflow: "year_balance", year: 2027, month: null,
    status: "succeeded", actor: "Admin", created_at: "2027-01-02T00:00:00Z",
    finished_at: "2027-01-02T00:01:00Z", result_id: 2, applied,
    report: { changed_cells: 4, changed_months: ["2027-06"] },
  });
  const store = {
    admin: vue.ref(true),
    dateText: String,
    numberText: (v, d = 2) => (v == null ? "—" : Number(v).toFixed(d)),
    fail: assert.fail,
    navigate() {},
    notify() {},
    selectMonth() {},
    statuses: { planned: "Đã lập" },
    workflowNames: { year_balance: "Cân bằng năm", annual: "Lập kế hoạch năm", replan: "Lập lại kế hoạch năm" },
    state: vue.reactive({
      year: 2027, month: "2027-06", refresh: 0, resultJobId: null,
      jobs: [job()],
    }),
    async refreshJobs() {
      store.state.jobs = [job()];
    },
  };
  const api = {
    uploadFile: assert.fail,
    async api(path, method = "GET") {
      if (path === "/jobs/7/apply" && method === "POST") {
        applied = true;
        return { ok: true };
      }
      if (path === "/years/2027")
        return { year: 2027, base_revision_id: 1, current_revision_id: applied ? 2 : 1, months: [], revisions: [] };
      if (path === "/years/2027/statistics")
        return rows(applied ? 250 : 248);
      if (path === "/years/2027/statistics?job_id=7") {
        candidateCalls++;
        return rows(250);
      }
      if (path === "/jobs/7") return job();
      assert.fail("Unexpected request: " + method + " " + path);
    },
  };
  const imports = {
    "../api": api,
    "../state": store,
    "../components/StatisticsTable.vue": compile("components/StatisticsTable.vue", { "../state": store }),
  };
  const root = node("root");
  const app = renderer.createApp(compile("views/AnnualView.vue", imports).default);
  app.mount(root);
  try {
    await wait(0);
    const btn = (label) => flatten(root).find((n) => n.type === "button" && text(n) === label);
    assert.equal(candidateCalls, 1);
    assert.equal(btn("Phương án mới")?.props["aria-pressed"], true);
    assert.ok(text(root).includes("250.000"));
    assert.ok(!text(root).includes("248.000"));

    btn("Lịch hiện tại").props.onClick();
    await vue.nextTick();
    assert.equal(btn("Lịch hiện tại")?.props["aria-pressed"], true);
    assert.ok(text(root).includes("248.000"));
    assert.equal(candidateCalls, 1);

    btn("Phương án mới").props.onClick();
    await vue.nextTick();
    assert.ok(text(root).includes("250.000"));

    await btn("Áp dụng phương án").props.onClick();
    await wait(0);
    assert.equal(btn("Lịch hiện tại"), undefined);
    assert.equal(btn("Phương án mới"), undefined);
    assert.ok(text(root).includes("250.000"));
  } finally {
    app.unmount();
  }
}

export async function jobPriorityUi() {
  setupDocument();
  const state = vue.reactive({ jobs: [
    {id:3, status:"queued", workflow:"annual"},
    {id:2, status:"queued", workflow:"repair"},
    {id:1, status:"running", workflow:"attendance"},
  ] });
  const root = node("root");
  const view = compile("components/JobMonitor.vue", {
    "../api": {},
    "../state": {state, admin:true, statuses:{}, workflowNames:{annual:"Annual",repair:"Repair",attendance:"Attendance"}},
  });
  const app = renderer.createApp(view.default);
  app.mount(root);
  try {
    assert.match(text(root), /Attendance/);
    state.jobs.pop();
    await vue.nextTick();
    assert.match(text(root), /Repair/);
  } finally {
    app.unmount();
  }
}

export async function monthStagesUi() {
  setupDocument();
  globalThis.window = { setInterval, clearInterval };
  const month = "2027-01", day = month + "-01";
  const state = vue.reactive({ month, jobs: [], refresh: 0, resultJobId: null });
  let exported;
  const imports = {
    "../state": { state, fail: assert.fail, dateText: String },
    "../api": {
      api: async path => {
        if (path === "/jobs/8") return {id:8,applied:false};
        const params = new URL(path,"https://example.invalid").searchParams;
        const mode = params.get("view");
        if (mode === "year") assert.equal(params.get("job_id"), "8");
        const code = mode === "year" ? "1" : mode === "latest" ? "3" : "BKD";
        return {month, kind: mode, version_id:1, state:{draft_job_id:8},
          repair_job_id:mode === "latest" ? null : 8,
          schedule:{[day]:{1:code}}, before:{[day]:{1:mode === "latest" ? "3" : "2"}},
          registrations:[{day,employee_id:1,code:mode === "latest" ? "DT" : "BKD"}]};
      },
      downloadExcel: async data => { exported = data; },
    },
  };
  const root = node("root");
  const app = renderer.createApp(compile("views/MonthlyView.vue",imports).default);
  const click = async label => {
    const button = flatten(root).find(n=>n.type === "button" && text(n) === label);
    assert.ok(button && !button.props.disabled,label);
    button.props.onClick();
    await wait(0);
  };
  app.mount(root);
  try {
    await wait(0);
    for (const [label,code,registration] of [
      ["Kế hoạch năm gốc","1",undefined], ["Lịch đăng ký","2","BKD"],
      ["Lịch tối ưu","BKD","BKD"], ["Lịch đăng ký","2","BKD"], ["Đăng ký hiện tại","3","DT"],
    ]) {
      await click(label);
      await click("Xuất Excel");
      assert.equal(exported.schedule[day][1],code);
      assert.equal(exported.registrations[0]?.code,registration);
    }
  } finally { app.unmount(); }
}

export async function windowsUi() {
  setupDocument();
  let saved;
  const view = compile("components/operations/WindowsDialog.vue", {
    "../../state": {state:{year:2096},notify(){}},
    "../../api": {api: async (_, method, body) => { saved = body.entries; }},
  }).default;
  const root = node("root");
  const app = renderer.createApp(view, {index:{today:"2096-01-01",months:[]}});
  app.mount(root);
  try {
    const boxes = flatten(root).filter(n => n.props.type === "checkbox");
    assert.equal(boxes.length,24);
    assert.ok(boxes.every(n => n.checked));
    async function toggle(input) {
      input.checked = !input.checked;
      input.listeners.change({target:input});
      input.props.onChange();
      await vue.nextTick();
    }
    await toggle(boxes[0]);
    assert.equal(boxes[1].checked,false);
    await toggle(boxes[1]);
    assert.equal(boxes[0].checked,true);
    await toggle(boxes[1]);
    await toggle(boxes[2]);
    await flatten(root).find(n=>n.type==="form").props.onSubmit({preventDefault(){}});
    assert.deepEqual(saved,[
      {month:"2096-01",visible:true,opened:false,open_from:null,deadline:null},
      {month:"2096-02",visible:false,opened:false,open_from:null,deadline:null},
    ]);
  } finally { app.unmount(); }
}

export async function guideUi() {
  const {window, location, fetch} = globalThis;
  globalThis.location = {hash:"#guide"};
  globalThis.window = {addEventListener() {}};
  const root = node("root");
  const view = compile("views/GuideView.vue", {"lucide-vue-next":{ChevronDown:()=>null, ZoomIn:()=>null,
    Crown:()=>vue.h("svg",{"data-icon":"crown"}), Star:()=>vue.h("svg",{"data-icon":"star"})}}).default;
  const app = renderer.createApp(view);
  try {
    const store = compile("state.ts", {"./api":{}});
    assert.equal(store.state.page,"guide");
    for (const role of ["admin","employee","viewer"]) {
      store.state.user = {role};
      assert.ok(store.canView("guide"));
      assert.equal(store.canView("settings"), role === "admin");
    }
    globalThis.fetch = async path => {
      assert.equal(path,"/huong-dan/huong-dan.md");
      return new Response(readFileSync(new URL("../public"+path, import.meta.url)));
    };
    app.mount(root);
    await wait(0);
    const nodes = flatten(root);
    assert.equal(nodes.find(n=>n.type==="img").props.src,"/huong-dan/quy-trinh.png");
    assert.equal(nodes.filter(n=>n.type==="details").length,8);
    assert.equal(nodes.filter(n=>n.type==="i").length,5);
    assert.deepEqual(nodes.filter(n=>n.type==="svg").map(n=>n.props["data-icon"]), ["crown","star"]);
    const tables = nodes.filter(n=>n.type==="tbody");
    assert.equal(tables.length,2);
    assert.deepEqual(tables.map(t=>flatten(t).filter(n=>n.type==="tr").length),[3,3]);
    assert.ok(text(tables[0]).includes("Gộp cho A"));
    assert.ok(text(tables[1]).includes("Chuyển ca 3 cho B"));
    assert.ok(text(root).includes("Chỉ được gộp, tách hoặc đổi ca kép (1,3) tại Lịch thực tế"));
    assert.ok(text(root).includes("Lịch công bố lần 2: Vào đây"));
    assert.ok(text(root).includes("Tách ca: A trực ca 1,3"));
    assert.ok(!text(root).includes("BKĐ"));
    assert.ok(!text(root).includes("**"));
  } finally {
    app.unmount();
    Object.assign(globalThis,{window, location, fetch});
  }
}
