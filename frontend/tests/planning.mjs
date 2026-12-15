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
    key === "vue"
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
        await found.props.onClick({});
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
  await click("Sửa Linked");
  assert.match(text(root), /Trạng thái tài khoản/);
  await click("Hủy");
  await click("Thêm nhân sự");
  assert.doesNotMatch(text(root), /Trạng thái tài khoản/);
  assert.match(text(root), /Tài khoản ứng dụng/);
  assert.match(text(root), /Email đăng nhập Zero Trust/);
  assert.doesNotMatch(text(root), /Tên đăng nhập/);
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
    confirm_swaps: true,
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
  assert.equal(all("input").length, 4);
  assert.match(text(root), /đang khác nhau/);
  assert.equal(saved, undefined);
  const save = () => all("form")[0].props.onSubmit({ preventDefault() {} });
  await save();
  assert.deepEqual(saved.proposed, { ...policy.official, staffing: "warn" });
  assert.deepEqual(saved.official, policy.official);
  assert.equal(saved.confirm_swaps, true);
  all("button")[0].props.onClick();
  await vue.nextTick();
  await save();
  assert.deepEqual(saved, { proposed: defaults, official: defaults, revision: 4, confirm_swaps: false });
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
  assert.match(text(root), /Cần quản lý duyệt ngoại lệ/);
  assert.doesNotMatch(text(root), /Lich-Tet\.xlsx/);
  const confirmBtn = () => flatten(root).find((n) => n.type === "button" && text(n) === "Xác nhận");
  assert.equal(confirmBtn().props.disabled, true);
  admin.value = true;
  await vue.nextTick();
  assert.match(text(root), /Ngoại lệ đã duyệt/);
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
