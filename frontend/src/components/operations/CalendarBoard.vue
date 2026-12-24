<script setup lang="ts">
import { dayText, shiftText } from "../../dates";
import { computed, ref, watch, onMounted, onBeforeUnmount } from "vue";
import {
  ArrowRightLeft,
  Pencil,
  History,
  Upload,
  Download,
  Send,
  CalendarDays,
  ChevronDown,
} from "lucide-vue-next";
import type { Approval } from "../../types";
import { api, downloadExcel, downloadApprovalExcel } from "../../api";
import {
  admin,
  state,
  fail,
  notify,
  selectMonth,
  codeLabels,
  codeText,
  dateText,
} from "../../state";
import type {
  Board,
  Index,
  Channel,
  Person,
  PickedCell,
  Preview,
  Checks,
} from "../../types";
import ScheduleGrid from "../ScheduleGrid.vue";
import MonthPicker from "../MonthPicker.vue";
import Modal from "../Modal.vue";
import ShiftLegend from "../ShiftLegend.vue";
import ChangeList from "./ChangeList.vue";
import ReviewDialog from "./ReviewDialog.vue";
import { cellKey as key, registrationCells } from "./registrations";
import HistoryDialog from "./HistoryDialog.vue";
import WindowsDialog from "./WindowsDialog.vue";
import RegistrationDialog from "./RegistrationDialog.vue";
const props = withDefaults(defineProps<{ channel?: Channel; registration?: boolean }>(), { channel: "proposed" });
const showLegend = ref(false);
const proposed = props.channel === "proposed";
const board = ref<Board>(),
  index = ref<Index>();
const anchor = ref<DOMRect>();
const mode = ref<"swap" | "register" | null>(null);
const dialog = ref<
  | "history"
  | "windows"
  | "registration"
  | "assignment"
  | "confirm"
  | "recall"
  | "info"
  | null
>(null);
const busy = ref(false),
  error = ref(""),
  keep = ref(true);
const selected = ref<PickedCell[]>([]),
  assignment = ref("OFF");
const focus = ref<PickedCell>(),
  file = ref<HTMLInputElement>();
const assignmentAbroad = ref(false);
const assignmentNote = ref("");
const assignmentCodes = computed(() =>
  Object.entries(codeLabels).filter(([c]) => !proposed || c !== "1,3"),
);
const needsNote = computed(() => ["CT", "DT"].includes(assignment.value));
const active = computed(() => !!board.value?.version_id);
const publishing = proposed && !props.registration;
const employeeSteps = { second: "Lịch công bố lần 2", final: "Lịch chính thức" };
const steps = { optimized: "Lịch tối ưu", first: "Lịch công bố lần 1", ...employeeSteps };
const visibleSteps = computed(() => state.user?.role === "employee" ? employeeSteps : steps);
const archiveId = ref<number | null>(null);
const step = ref<keyof typeof steps>(admin.value ? "first" : "second");
const drafting = computed(() => publishing && step.value === "first" && board.value?.phase === "review");
const swapping = computed(() => publishing && step.value === "second" && board.value?.phase === "swap");
const canSwap = computed(() =>
  active.value && !archiveId.value && (!proposed || drafting.value || swapping.value) &&
  (admin.value || (!drafting.value && state.user?.role === "employee" && !!state.user.employee_id &&
    board.value!.employees.some(p => p.id === state.user?.employee_id))),
);
const canRegister = computed(() =>
  active.value && props.registration && !["swap", "final"].includes(board.value!.phase) &&
  state.user?.role !== "viewer" && (board.value!.opened || admin.value),
);
const url = computed(() => "/operations/" + state.month);
const path = computed(() => url.value + "/" + props.channel);
const name = (i: number) =>
  board.value?.employees?.find((e) => e.id === i)?.name || String(i);
const registrations = computed(() =>
  registrationCells(board.value?.registrations || []),
);
const keys = computed(() => selected.value.map(key));
const choices = ref<Record<string, string>>({});
const pairs = computed(() => {
  const data = board.value!;
  const code = (c: PickedCell) => data.schedule[c.day][c.employee_id];
  const label = (c: PickedCell) =>
    name(c.employee_id) + " (" + c.day.slice(-2) + " · " + code(c) + ")";
  return selected.value
    .filter((_, i) => i % 2 === 0)
    .map((a, i) => {
      const b = selected.value[2 * i + 1];
      const id = key(a) + "/" + (b ? key(b) : "");
      const options =
        b && a.day === b.day
          ? data.alternatives[code(a) + "|" + code(b)]
          : null;
      return {
        a,
        b,
        id,
        options,
        label: label(a) + (b ? " ⇄ " + label(b) : ""),
      };
    });
});
function optionText(a: PickedCell, b: PickedCell, left: string, right: string) {
  if ([left, right].includes("1,3"))
    return "Gộp cho " + name(left === "1,3" ? a.employee_id : b.employee_id);
  const recipient =
    board.value!.schedule[a.day][a.employee_id] === "OFF" ? a : b;
  return (
    "Chuyển ca " +
    (recipient === a ? left : right) +
    " cho " +
    name(recipient.employee_id)
  );
}
const preview = ref<Preview>(),
  title = ref("");
const baselineLabel = computed(() => !proposed ? "lúc công bố" :
  step.value === "first" ? "lịch tối ưu" : "lần 1");
const hints = computed(() => {
  const out = { ...registrations.value.hints };
  for (const [k, note] of Object.entries(board.value?.notes || {})) {
    const [day, id] = k.split(":");
    const value = board.value?.abroad?.[k];
    out[k] = [codeText(board.value?.schedule[day]?.[Number(id)]), note,
      value == null ? "Chưa phân loại" : value ? "Nước ngoài" : "Trong nước"].join(" · ");
  }
  for (const [k, x] of Object.entries(board.value?.changed || {})) {
    const [d, id] = k.split(":");
    out[k] = [
      baselineLabel.value.charAt(0).toUpperCase() +
        baselineLabel.value.slice(1) +
        " · " +
        (codeText(x.old) || "OFF"),
      "Hiện tại · " +
        (codeText(board.value?.schedule[d]?.[Number(id)]) || "OFF"),
      x.actor + " · " + dateText(x.stamp),
      out[k],
    ]
      .filter(Boolean)
      .join("\n");
  }
  return out;
});
const overlay = computed(() => props.registration ? registrations.value.overlay : undefined);
const status = computed(() => archiveId.value ? "Đã thu hồi · Chỉ xem" : !active.value ? "Chưa có lịch" : drafting.value ? "Bản lãnh đạo đang sửa"
  : swapping.value ? "Đang mở đổi ca" : props.registration ? "Đăng ký" : proposed ? "Chỉ xem" : "Đã công bố");
let token = 0,
  timer: number | undefined,
  ready = false;
function clear() {
  dialog.value = null;
  error.value = "";
  mode.value = null;
  selected.value = [];
  choices.value = {};
  focus.value = undefined;
  preview.value = undefined;
}
async function load() {
  const id = ++token;
  try {
    const params = new URLSearchParams();
    if (proposed) params.set("view", props.registration ? "registration" : step.value);
    if (archiveId.value) params.set("stage_id", String(archiveId.value));
    const res = await api<Board>(path.value + (params.size ? "?" + params : ""));
    if (id === token) {
      board.value = res;
      state.connected = true;
    }
  } catch (e) {
    if (id === token) {
      board.value = undefined;
      error.value = (e as Error).message;
    }
  }
}
async function refresh() {
  clear();
  if (!(await poll(true))) await load();
}
async function poll(force = false) {
  if ((!force && document.hidden) || busy.value || dialog.value || mode.value)
    return false;
  try {
    const next = await api<Index>("/operations/index");
    if (!ready || dialog.value || mode.value || busy.value) return false;
    const old = index.value;
    index.value = next;
    state.connected = true;
    state.today = next.today;
    if (
      !proposed && !archiveId.value &&
      next.latest &&
      old?.latest !== next.latest &&
      state.month !== next.latest
    ) {
      selectMonth(next.latest);
      return true;
    } else if (!old || next.stamp !== old.stamp || next.today !== old.today) {
      await load();
      return true;
    }
  } catch (e) {
    state.connected = false;
    if (!index.value) fail(e);
  }
  return false;
}
const onVisible = () => {
  if (!document.hidden) void poll();
};
onMounted(async () => {
  ready = true;
  timer = window.setInterval(poll, 5000);
  document.addEventListener?.("visibilitychange", onVisible);
  await poll(true);
});
onBeforeUnmount(() => {
  ready = false;
  token++;
  clearInterval(timer);
  document.removeEventListener?.("visibilitychange", onVisible);
});
watch([() => state.month, step], () => { archiveId.value = null; });
watch(
  [() => state.month, step, archiveId],
  () => {
    clear();
    board.value = undefined;
    if (ready) void load();
  },
);
const otherFocus = computed(() => board.value?.employees.some(
  p => p.id === focus.value?.employee_id && p.role === "OTHER",
));
function choose(person: Person, day: string, code: string | undefined, rect: DOMRect) {
  if (person.role === "OTHER" && (mode.value === "swap" || mode.value === "register"))
    return notify("Nhóm Khác không đổi hoặc đăng ký ca.", true);
  const cell = { day, employee_id: person.id };
  if (mode.value === "swap") {
    if (!admin.value && day < board.value!.today)
      return notify("Chỉ quản lý được sửa ngày đã qua.", true);
    if (!board.value!.swappable.includes(code || ""))
      return notify(
        proposed
          ? "Chọn ca 1, 2, 3 hoặc ngày nghỉ."
          : "Chọn ca 1, 2, 3, 1,3 hoặc ngày nghỉ.",
        true,
      );
    const idx = keys.value.indexOf(key(cell));
    if (idx >= 0) {
      selected.value.splice(idx, 1);
      for (const id in choices.value)
        if (!pairs.value.some((pair) => pair.id === id))
          delete choices.value[id];
    } else {
      if (
        selected.value.length % 2 &&
        selected.value.at(-1)?.employee_id === person.id
      )
        return notify("Hãy chọn hai người khác nhau.", true);
      selected.value.push(cell);
    }
    return;
  }
  focus.value = cell;
  anchor.value = rect;
  if (
    person.role !== "OTHER" && canRegister.value &&
    (admin.value || person.id === state.user?.employee_id)
  ) {
    dialog.value = "registration";
    return;
  }
  dialog.value = "info";
}
function openAssignment(cell: PickedCell) {
  const current = board.value!;
  assignment.value = current.schedule[cell.day][cell.employee_id] || "OFF";
  assignmentAbroad.value = !!current.abroad?.[key(cell)];
  assignmentNote.value = current.notes?.[key(cell)] || "";
  dialog.value = "assignment";
}
function setMode(m: typeof mode.value) {
  clear();
  mode.value = m;
}
let commit: (accept: boolean, approval: Approval) => Promise<unknown>;
async function review(
  label: string,
  perform: (preview: boolean, accept: boolean, approval?: Approval) => Promise<Preview>,
) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const source = path.value;
    const result = await perform(true, false);
    if (!ready || source !== path.value) return;
    preview.value = result;
    title.value = label;
    commit = (accept, approval) => perform(false, accept, approval);
    dialog.value = "confirm";
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
async function save(fn: () => Promise<unknown>, msg: string) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await fn();
    clear();
    notify(msg);
    if (ready && board.value) await load();
  } catch (e) {
    error.value = (e as Error).message;
    if (!dialog.value) fail(e);
  } finally {
    busy.value = false;
  }
}
function edit(body: object, label: string) {
  const revision = board.value!.revision;
  const endpoint = path.value + "/edit";
  review(label, (preview, accept, approval) =>
    api(endpoint, "POST", { ...body, revision, preview, accept, ...approval }),
  );
}
function exchange() {
  const payload = pairs.value.map(({ a, b, id }) =>
    choices.value[id] ? [a, b, choices.value[id]] : [a, b],
  );
  edit({ pairs: payload }, "Xác nhận đổi ca");
}
function publish() {
  const revision = board.value!.revision,
    first = drafting.value,
    endpoint = url.value + (first ? "/publish-first" : "/publish");
  review(first ? "Công bố lần 1" : "Công bố lần 2 và chốt lịch chính thức", async (preview, accept, approval) => {
    const checks = await api<Checks>(endpoint, "POST", {
      revision,
      preview,
      accept,
      ...approval,
    });
    if (!preview && ready) step.value = first ? "second" : "final";
    return { changes: [], checks };
  });
}
function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  const chosen = input.files?.[0];
  input.value = "";
  if (!chosen || busy.value) return;
  const current = board.value!;
  const endpoint = url.value + "/import";
  const parsed = import("../../excel").then(m => m.readSchedule(chosen, current.month, current.schedule));
  const archive = chosen.size <= 1024 * 1024;
  const notice = archive ? "" : " · Trên 1 MB, chỉ lưu lịch đã nhập, không lưu tệp gốc";
  review("Nhập lịch lãnh đạo · " + chosen.name + notice, async (preview, accept, approval) =>
    api<Preview>(endpoint, "POST", {
      revision: current.revision, month: current.month, schedule: await parsed,
      original: preview || !archive ? undefined : {
        name: chosen.name, data: await new Promise<string>((resolve,reject)=>{
          const reader=new FileReader();
          reader.onerror=()=>reject(new Error("Không đọc được Excel."));
          reader.onload=()=>resolve(String(reader.result).split(",")[1]);
          reader.readAsDataURL(chosen);
        }),
      },
      preview, accept, ...approval,
    }),
  );
}
function confirmReview(accept: boolean, approval: Approval) {
  save(() => commit(accept, approval), "Đã cập nhật lịch.");
}
</script>
<template>
  <section class="page calendar-board">
    <div class="panel schedule-panel">
      <div class="panel-toolbar board-month">
        <h2>{{ publishing ? "Lịch công bố" : proposed ? "Lịch đăng ký" : "Lịch thực tế" }}</h2>
        <MonthPicker all-years />
        <button
          v-if="!proposed"
          class="button today-link"
          aria-label="Tháng hiện tại"
          :disabled="
            !state.years.some((y) => y.year === Number(state.today.slice(0, 4)))
          "
          @click="selectMonth(state.today.slice(0, 7))"
        >
          <CalendarDays :size="15" /><span>Tháng hiện tại</span>
        </button>
        <span :class="['badge', active ? 'approved' : 'draft']">{{
          status
        }}</span>
        <select v-if="admin && (archiveId || board?.archives?.length)" v-model="archiveId"
          aria-label="Phiên bản lịch" :disabled="busy">
          <option :value="null">Hiện hành</option>
          <option v-for="item in board?.archives" :key="item.id" :value="item.id">
            Thu hồi {{ dateText(item.recalled_at) }}
          </option>
        </select>
        <div
          v-if="(board && active) || (admin && registration && index)"
          class="board-actions"
        >
          <template v-if="board && active">
            <button
              v-if="registration && canRegister"
              class="button"
              @click="setMode('register')"
            >
              Đăng ký
            </button>
            <button
              v-if="!registration && (!publishing || step !== 'optimized')"
              class="button"
              @click="dialog = 'history'"
            >
              <History :size="15" />Lịch sử
            </button>
            <button
              class="button"
              @click="
                downloadExcel({
                  ...board,
                  kind: publishing
                    ? steps[step]
                    : registration
                      ? 'registration'
                      : 'Lịch thực tế',
                }).catch(fail)
              "
            >
              <Download :size="15" />Xuất Excel
            </button>
            <button
              v-if="publishing && step === 'final'"
              class="button"
              @click="downloadApprovalExcel(board).catch(fail)"
            >
              <Download :size="15" />Xuất lịch trình
            </button>
            <button
              class="button legend-toggle"
              :aria-expanded="showLegend"
              aria-controls="board-legend"
              @click="showLegend = !showLegend"
            >
              Chú thích <ChevronDown :size="14" />
            </button>
            <template v-if="publishing && admin && !archiveId && board.temporary">
              <template v-if="drafting">
                <input
                  type="file"
                  hidden
                  ref="file"
                  accept=".xlsx"
                  @change="upload"
                />
                <button class="button" @click="file?.click()">
                  <Upload :size="15" />Nhập lịch lãnh đạo
                </button>
              </template>
              <button
                v-if="drafting || swapping"
                class="button primary"
                :disabled="busy || board.stale"
                @click="publish"
              >
                <Send :size="15" />{{ drafting ? "Công bố lần 1" : "Công bố lần 2" }}
              </button>
              <button
                v-if="swapping || (step === 'final' && board.published)"
                class="button danger"
                @click="
                  keep = true;
                  dialog = 'recall';
                "
              >
                Thu hồi lần {{ swapping ? 1 : 2 }}
              </button>
            </template>
          </template>
          <button
            v-if="admin && registration && index"
            class="button"
            @click="dialog = 'windows'"
          >
            Quản lý đăng ký
          </button>
        </div>
      </div>
      <nav v-if="publishing" class="tab-bar" aria-label="Các mốc công bố">
        <button v-for="(label, key) in visibleSteps" :key="key" :class="{active: step === key}"
          :disabled="busy" @click="step = key">{{ label }}</button>
      </nav>
      <div v-if="!board && error" class="empty-state">{{ error }}</div>
      <div v-else-if="!board" class="loading-bar"></div>
      <div v-else-if="!active" class="empty-state">
        {{
          proposed
            ? "Chưa có lịch cho mốc này."
            : "Tháng này chưa được công bố lịch chính thức."
        }}
      </div>
      <template v-else>
        <div
          v-if="registration && !['swap', 'final'].includes(board.phase)"
          class="inline-note"
        >
          {{
            board.opened
              ? "Đang mở đăng ký"
              : admin
                ? "Đã đóng · chỉ quản lý được đăng ký"
                : "Đã đóng đăng ký"
          }}{{
            board.open_from && board.today < board.open_from
              ? " · Mở từ " + dayText(board.open_from)
              : ""
          }}{{ board.deadline ? " · Hạn " + dayText(board.deadline) : "" }} ·
          {{ board.registrations.length }} ô
        </div>
        <div v-if="!archiveId && board.stale" class="inline-note warning-note">
          Có đăng ký mới chưa được xử lý. Cần chạy lại Repair trước khi công bố.
        </div>
        <div v-if="mode" class="panel-toolbar op-select">
          <span>{{
            mode === "swap"
              ? "Chọn từng cặp ô cần đổi, kể cả khác ngày trong tháng."
                : "Chọn ngày bắt đầu trên hàng của điều độ viên."
          }}</span>
          <button
            v-if="mode === 'swap'"
            :disabled="!selected.length || selected.length % 2 !== 0 || busy"
            class="button primary"
            @click="exchange"
          >
            Xem trước · {{ selected.length }} ô
          </button>
          <button class="button" @click="clear">Hủy chọn</button>
          <div v-if="selected.length" class="op-pairs">
            <div v-for="pair in pairs" :key="pair.id" class="swap-pair">
              <span>{{ pair.label }}</span>
              <div
                v-if="pair.options"
                class="swap-options"
                role="radiogroup"
                :aria-label="pair.label"
              >
                <label
                  ><input
                    type="radio"
                    :name="pair.id"
                    :checked="!choices[pair.id]"
                    @change="delete choices[pair.id]"
                  />Đổi nguyên ô</label
                >
                <label v-for="(right, left) in pair.options" :key="left">
                  <input
                    type="radio"
                    :name="pair.id"
                    v-model="choices[pair.id]"
                    :value="left"
                  />
                  {{ optionText(pair.a, pair.b, left, right) }}
                </label>
              </div>
            </div>
          </div>
        </div>
        <div
          id="board-legend"
          class="table-toolbar"
          :class="{ folded: !showLegend }"
        >
          <ShiftLegend />
          <span v-if="!proposed || (publishing && ['first','second'].includes(step))" class="op-legend"
            >Đã đổi so với {{ baselineLabel }}</span
          >
        </div>
        <ScheduleGrid
          :data="board"
          :today="proposed ? undefined : board.today"
          :selected="keys"
          :hints="hints"
          :overlay="overlay"
          editable
          @cell="choose"
        />
        <details v-if="board.checks?.issues.length" class="op-pad">
          <summary>
            {{ board.checks.issues.length }} lưu ý kiểm tra lịch
          </summary>
          <p v-for="x in board.checks.issues">
            <strong v-if="x.approved">Vi phạm đã duyệt · </strong>
            {{ dayText(x.day) }} {{ x.shift ? "· Ca " + x.shift : "" }} · {{ x.message }}
          </p>
        </details>
        <div v-if="board.history.length" class="panel-footer">
          Cập nhật {{ dateText(board.history[0].stamp) }} ·
          {{ board.history[0].actor }} · {{ board.history[0].action }}
        </div>
      </template>
    </div>
    <template v-if="board">
      <WindowsDialog
        v-if="dialog === 'windows' && index"
        :index="index"
        @close="clear"
        @saved="refresh"
      />
      <RegistrationDialog
        v-if="dialog === 'registration' && focus"
        :board="board"
        :cell="focus"
        @close="clear"
        @saved="refresh"
      />
      <Modal
        v-if="dialog === 'info' && focus"
        :anchor="anchor"
        :title="name(focus.employee_id) + ' · ' + dayText(focus.day)"
        @close="clear"
      >
        <p class="op-pre">
          {{
            [shiftText(board.schedule[focus.day][focus.employee_id] || "", board.shift_hours), hints[key(focus)]]
              .filter(Boolean).join("\n") || codeLabels[board.schedule[focus.day][focus.employee_id]]
          }}
        </p>
        <div v-if="canSwap" class="actions">
          <button
            v-if="!otherFocus && board.swappable.includes(board.schedule[focus.day][focus.employee_id]) && (admin || focus.day >= board.today)"
            class="button primary"
            @click="dialog = null; mode = 'swap'; selected = [focus]"
          >
            <ArrowRightLeft :size="15" />Đổi ca
          </button>
          <button
            v-if="admin || ((!proposed || (swapping && otherFocus)) && focus.day >= board.today)"
            class="button"
            @click="openAssignment(focus)"
          >
            <Pencil :size="15" />Sửa ô
          </button>
        </div>
      </Modal>
      <Modal
        v-if="dialog === 'assignment' && focus"
        :title="name(focus.employee_id) + ' · ' + dayText(focus.day)"
        @close="clear"
      >
        <label
          >Mã ca<select
            v-model="assignment"
            @change="
              assignmentAbroad = assignment === board.schedule[focus.day][focus.employee_id] && !!board.abroad?.[key(focus)];
              assignmentNote =
                assignment === board.schedule[focus.day][focus.employee_id]
                  ? board.notes?.[key(focus)] || ''
                  : ''
            "
          >
            <option v-for="[c, label] in assignmentCodes" :key="c" :value="c">
              {{ codeText(c) || "OFF" }} · {{ label }}
            </option>
          </select></label
        >
        <label v-if="needsNote">
          {{ assignment === "CT" ? "Nội dung công tác" : "Nội dung đào tạo" }} *
          <input
            v-model="assignmentNote"
            required
            maxlength="300"
            placeholder="Nhập nội dung"
          />
        </label>
        <label v-if="needsNote" class="checkbox-line">
          <input type="checkbox" v-model="assignmentAbroad" /> Nước ngoài
        </label>
        <div class="dialog-footer">
          <button
            class="button primary"
            :disabled="needsNote && !assignmentNote.trim()"
            @click="
              edit(
                {
                  cells: [
                    {
                      ...focus,
                      code: assignment,
                      abroad: needsNote ? assignmentAbroad : null,
                      note: needsNote ? assignmentNote.trim() : '',
                    },
                  ],
                },
                'Sửa lịch',
              )
            "
          >
            Kiểm tra thay đổi
          </button>
        </div>
      </Modal>
      <HistoryDialog
        v-if="dialog === 'history'"
        :board="board"
        :can-swap="canSwap"
        @close="clear"
        @undo="edit({ undo: $event }, 'Hoàn tác')"
      />
      <Modal
        v-if="dialog === 'recall'"
        :title="swapping ? 'Thu hồi lần 1' : 'Thu hồi lần 2'"
        @close="clear"
      >
        <p>
          Tháng {{ state.month }} sẽ trở lại {{ swapping ? 'bản lãnh đạo' : 'bước đổi ca tự do' }}. Mọi phiên bản được
          giữ trong lịch sử.
        </p>
        <label class="checkbox-line"
          ><input type="radio" :value="true" v-model="keep" />Giữ toàn bộ thay
          đổi hiện hành</label
        >
        <label class="checkbox-line"
          ><input type="radio" :value="false" v-model="keep" />Khôi phục lịch
          lúc công bố</label
        >
        <p v-if="error" class="error-message">{{ error }}</p>
        <div class="dialog-footer">
          <button
            class="button danger"
            :disabled="busy"
            @click="
              save(
                () =>
                  api(url + (swapping ? '/recall-first' : '/recall'), 'POST', {
                    revision: board!.revision,
                    keep,
                  }).then(() => { step = swapping ? 'first' : 'second' }),
                'Đã thu hồi công bố.',
              )
            "
          >
            Xác nhận thu hồi
          </button>
        </div>
      </Modal>
      <ReviewDialog
        v-if="dialog === 'confirm' && preview"
        :title="title"
        :board="board"
        :preview="preview"
        :error="error"
        :busy="busy"
        @close="clear"
        @confirm="confirmReview"
      />
    </template>
  </section>
</template>

<style scoped>
.swap-pair,
.swap-options {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.swap-options label {
  flex-direction: row;
  align-items: center;
  margin: 0;
  min-height: 36px;
  font-size: inherit;
  gap: 5px;
  cursor: pointer;
  padding: 6px 9px;
  border-radius: 6px;
  background: white;
  border: 1px solid var(--line);
}
.swap-options label:has(:checked) {
  border-color: var(--primary);
  font-weight: 600;
}
@media (max-width: 900px) {
  .op-pairs:has(.swap-options) {
    max-height: 32dvh;
  }
}
</style>
