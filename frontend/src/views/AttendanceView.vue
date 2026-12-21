<script setup lang="ts">
import { dayText, datesInText } from "../dates";
import DateField from "../components/DateField.vue";
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { LoaderCircle } from "lucide-vue-next";
import { api, saveExcel } from "../api";
import { state, fail, notify, statuses, codeText } from "../state";
import Modal from "../components/Modal.vue";
import MonthPicker from "../components/MonthPicker.vue";
import { codes, labels, totals, holidayRows, type Duty, type Month, type Rows } from "../attendance";

const tab = ref(0),
  month = ref(state.month),
  year = ref(state.year),
  busy = ref(false),
  config = ref(false);
const data = ref<Month>(),
  rows = ref<Rows>({}),
  holidays = ref<string[]>([]);
const event = ref(""),
  dates = ref<string[]>([]),
  hours = ref(8),
  duty = ref<Duty[]>([]),
  picked = ref("");
const issues = ref<string[]>([]),
  task = ref(0),
  taskStatus = ref<"queued" | "running">("queued");
const path = () => "/attendance/" + month.value;
const people = computed(() => data.value?.people ?? []);
const quota = computed(
  () => data.value?.quota_override ?? data.value?.days.filter((d) => d.weekday < 5 && !holidays.value.includes(d.date)).length ?? 0,
);
const sum = (a: number[]) => a.reduce((x, y) => x + Number(y), 0);
const daily = computed(() => dates.value.map((_, i) => sum(duty.value.map((p) => p.hours[i]))));
let alive = true;
onUnmounted(() => {
  alive = false;
});
async function run(fn: () => Promise<unknown>) {
  if (busy.value) return;
  busy.value = true;
  issues.value = [];
  try {
    await fn();
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
function load() {
  return run(async () => {
    if (!month.value) {
      month.value = state.month;
    }
    data.value = undefined;
    task.value = 0;
    const m = await api<Month>(path());
    data.value = m;
    task.value = m.pending?.id ?? 0;
    const saved = m.saved;
    holidays.value = saved?.holidays ?? m.defaults;
    rows.value = Object.fromEntries(m.people.map((p) => [p.id, [...(saved?.rows[p.id] ?? p.base)]]));
    if (m.pending?.id) void pollJob(m.pending.id);
  });
}
onMounted(load);
watch(
  () => state.month,
  (next) => {
    month.value = next;
    if (!tab.value) void load();
  },
);
function send<T>(action: string) {
  return api<T>(path(), "POST", {
    action,
    revision: data.value!.revision,
    stamp: data.value!.stamp,
    rows: action === "solve" ? undefined : rows.value,
    holidays: holidays.value,
    confirmed: action === "save",
  });
}
async function cancel() {
  const id = task.value;
  if (!id) return;
  try {
    await api("/jobs/" + id + "/cancel", "POST", {});
  } catch (e) {
    fail(e);
  } finally {
    if (task.value === id) task.value = 0;
  }
}
async function pollJob(id: number) {
  task.value = id;
  taskStatus.value = "queued";
  try {
    while (alive && task.value === id) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (!alive || task.value !== id) return;
      const r = await api<{ status: string; log: string; rows?: Rows }>(path() + "?job=" + id);
      if (r.status === "queued" || r.status === "running") {
        taskStatus.value = r.status;
        continue;
      }
      if (r.status === "cancelled") return;
      if (!r.rows) throw Error(r.log || "Không có kết quả");
      rows.value = r.rows;
      notify("Đã cân đối. Đối chiếu các ô màu vàng trước khi lưu.");
      break;
    }
  } catch (e) {
    fail(e);
  } finally {
    if (task.value === id) task.value = 0;
  }
}
async function solve() {
  const { id } = await send<{ id: number }>("solve");
  await pollJob(id);
}
async function check() {
  issues.value = (await send<{ errors: string[] }>("check")).errors;
  if (!issues.value.length) notify("Đủ công và đúng ràng buộc");
  return !issues.value.length;
}
async function save() {
  if (
    (await check()) &&
    confirm("Xác nhận đã đối chiếu các điều chỉnh với hồ sơ thực tế và có căn cứ chấm công hợp lệ?")
  ) {
    data.value!.revision = (await send<{ revision: number }>("save")).revision;
    notify("Đã lưu bảng công tháng " + month.value);
  }
}
function addDate() {
  if (picked.value && picked.value.startsWith(year.value + "-")) {
    dates.value = [...new Set([...dates.value, picked.value])].sort();
    picked.value = "";
    duty.value = [];
  }
}
async function collect() {
  duty.value = [];
  const months = [...new Set(dates.value.map((d) => d.slice(0, 7)))];
  const sources = [];
  for (const m of months) sources.push(await api<Month>("/attendance/" + m));
  duty.value = holidayRows(dates.value, sources, hours.value);
  if (!duty.value.length) notify("Không có người trực trong các ngày đã chọn");
}
async function download() {
  const excel = await import("../attendance-excel");
  if (tab.value)
    saveExcel(
      await excel.holidayBook(event.value, dates.value, duty.value),
      "Truc-le-" + dates.value[0] + ".xlsx",
    );
  else if ((await check()) && confirm("Đã đối chiếu và xác nhận các điều chỉnh trước khi xuất?"))
    saveExcel(
      await excel.timeBook(month.value, people.value, rows.value),
      "Cham-cong-" + month.value + ".xlsx",
    );
}
const unknown = computed(() =>
  data.value?.people.some((p) =>
    p.source.some((c) => !["", "OFF", "BKD", "T", "CT", "DT", "LD", "NB", "P", "1", "2", "3", "1,3"].includes(c)),
  ),
);
</script>
<template>
  <section class="page">
    <div class="panel">
      <nav class="tab-bar">
        <button
          v-for="(name, i) in ['Chấm công thời gian', 'Chấm công lễ']"
          :class="{ active: tab === i }"
          :disabled="busy"
          @click="
            tab = i;
            issues = [];
          "
        >
          {{ name }}
        </button>
      </nav>
      <div class="panel-toolbar">
        <MonthPicker v-if="!tab" all-years />
        <select
          v-else
          v-model="year"
          :disabled="busy"
          @change="
            dates = [];
            duty = [];
            picked = '';
          "
        >
          <option v-for="y in state.years" :value="y.year">{{ y.year }}</option>
        </select>
        <button class="button" :disabled="busy || (!tab && !data)" @click="config = true">Cấu hình</button>
        <template v-if="!tab && data">
          <span>Chuẩn {{ quota }} công</span>
          <button class="button primary" :disabled="busy || !!task" @click="run(solve)">
            Chấm công
          </button>
          <button class="button" :disabled="busy || !!task" @click="run(check)">Kiểm tra</button>
          <button class="button" :disabled="busy || !!task" @click="run(save)">Lưu</button>
        </template>
        <template v-if="tab"
          ><span>{{ event }}</span
          ><button
            class="button primary"
            :disabled="busy || !dates.length || !event.trim() || !(hours > 0 && hours <= 24)"
            @click="run(collect)"
          >
            Lấy lịch thực tế
          </button></template
        >
        <button
          class="button push-right"
          :disabled="
            busy ||
            (!tab && !!task) ||
            (tab
              ? !duty.length ||
                duty.some((p) => p.hours.some((h) => !Number.isFinite(h) || h < 0 || h > 24))
              : !data)
          "
          @click="run(download)"
        >
          Xuất Excel
        </button>
      </div>
      <div v-if="task && !tab" class="job-banner job-running att-banner" aria-live="polite">
        <LoaderCircle :size="17" class="spin" />
        <span class="badge" :class="taskStatus">{{ statuses[taskStatus] }}</span>
        <strong>Cân đối chấm công</strong>
        <span class="banner-description">{{
          taskStatus === "running" ? "Bộ giải đang cân đối chấm công." : "Đang chờ bộ giải nhận tác vụ."
        }}</span>
        <div class="banner-actions">
          <button class="button small" @click="cancel">Hủy</button>
        </div>
      </div>
      <div class="notice" v-if="!tab && unknown">Có mã lạ. Kiểm tra các ô đề xuất + trước khi lưu.</div>
      <div class="notice" v-if="issues.length">{{ issues.map(datesInText).join(" · ") }}</div>
      <div class="gridbox" v-if="!tab && data">
        <table class="att">
          <thead>
            <tr>
              <th>Họ và tên</th>
              <th
                v-for="d in data.days"
                :class="{
                  week: d.weekday >= 5,
                  holiday: holidays.includes(d.date),
                }"
              >
                {{ d.date.slice(-2) }}<br />{{ d.weekday === 6 ? "CN" : "T" + (d.weekday + 2) }}
              </th>
              <th
                v-for="(title, i) in [...codes.map((c) => labels[c]), 'Tổng công', 'Yêu cầu', 'Lệch']"
                :class="{ fixed: i >= 6 }"
                :style="i >= 6 ? { right: (8 - i) * 52 + 'px' } : undefined"
              >
                {{ title }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in people" :key="p.id">
              <td>{{ p.name }}</td>
              <td
                v-for="(d, i) in data.days"
                :title="p.name + ' · ' + dayText(d.date) + ' · Lịch gốc: ' + (codeText(p.source[i]) || 'OFF')"
                :class="{
                  week: d.weekday >= 5,
                  holiday: holidays.includes(d.date),
                  changed:
                    rows[p.id][i] !== p.base[i] ||
                    p.source[i] === '1,3' ||
                    (!p.shift && ['1', '2', '3'].includes(p.source[i])),
                }"
              >
                <select
                  v-model="rows[p.id][i]"
                  :disabled="busy || p.source[i] === 'P'"
                  @change="issues = []"
                  :aria-label="p.name + ' ' + dayText(d.date)"
                >
                  <option
                    v-for="c in ['', ...codes]"
                    :value="c"
                    :disabled="
                      c === 'P' ||
                      (!p.shift && ['1', '2', '3'].includes(c)) ||
                      (d.weekday >= 5 && ['+', 'L'].includes(c))
                    "
                  >
                    {{ labels[c] }}
                  </option>
                </select>
              </td>
              <td
                v-for="(v, i) in totals(rows[p.id], quota)"
                :class="{ fixed: i >= 6, bad: i === 8 && v !== 0 }"
                :style="i >= 6 ? { right: (8 - i) * 52 + 'px' } : undefined"
              >
                {{ v }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else-if="tab && duty.length" class="gridbox">
        <table class="att">
          <thead>
            <tr>
              <th>STT</th>
              <th>Họ và tên</th>
              <th>Bộ phận trực</th>
              <th v-for="d in dates">
                {{ d.slice(5).split("-").reverse().join("/") }}
              </th>
              <th>Tổng cộng</th>
              <th>Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(p, i) in duty">
              <td>{{ i + 1 }}</td>
              <td>{{ p.name }}</td>
              <td>Điều độ</td>
              <td v-for="(_, j) in dates">
                <input type="number" min="0" max="24" v-model.number="p.hours[j]" />
              </td>
              <td>{{ sum(p.hours) }}</td>
              <td><input v-model="p.note" /></td>
            </tr>
            <tr>
              <td colspan="3">Tổng cộng</td>
              <td v-for="n in daily">{{ n }}</td>
              <td>{{ sum(daily) }}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="empty-state">
        {{
          busy
            ? "Đang tải…"
            : tab
              ? "Chọn đợt lễ và ngày trực trong Cấu hình."
              : "Chọn tháng đã công bố lịch thực tế."
        }}
      </div>
    </div>
    <Modal v-if="config" title="Cấu hình chấm công" @close="config = false">
      <div class="settings">
        <template v-if="!tab && data"
          ><b>Ngày lễ và nghỉ bù · {{ month.split("-").reverse().join("/") }}</b>
          <div class="calendar">
            <button
              v-for="d in data.days"
              class="button"
              :class="{ primary: holidays.includes(d.date) }"
              @click="
                holidays = holidays.includes(d.date)
                  ? holidays.filter((h) => h !== d.date)
                  : [...holidays, d.date]
              "
            >
              {{ d.date.slice(-2) }}
            </button>
          </div>
        </template>
        <template v-else>
          <label>Tên đợt lễ <input v-model="event" placeholder="Quốc khánh" /></label>
          <label
            >Giờ mỗi ca <input type="number" v-model.number="hours" min="1" max="24" @change="duty = []"
          /></label>
          <b>Trực ca tại cơ quan</b>
          <form @submit.prevent="addDate">
            <DateField v-model="picked" :min="year + '-01-01'" :max="year + '-12-31'" required /><button
              class="button"
              type="submit"
            >
              Thêm ngày
            </button>
          </form>
          <button
            v-for="d in dates"
            class="button"
            @click="
              dates = dates.filter((h) => h !== d);
              duty = [];
            "
          >
            {{ dayText(d) }} ×
          </button>
        </template>
        <button
          class="button primary"
          @click="
            config = false;
            issues = [];
          "
        >
          Xong
        </button>
      </div></Modal
    >
  </section>
</template>
<style scoped>
.gridbox {
  overflow: auto;
  max-height: calc(100dvh - 205px);
}
.att {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 12px;
}
.att td,
.att th {
  background: white;
  text-align: center;
  min-width: 34px;
  padding: 4px;
  border-right: 1px solid #dce5ee;
  border-bottom: 1px solid #dce5ee;
}
.att th {
  position: sticky;
  top: 0;
  background: #edf4fa;
  z-index: 3;
}
.att tr > :first-child {
  position: sticky;
  left: 0;
  white-space: nowrap;
  text-align: left;
  padding: 6px 10px;
  z-index: 2;
}
.att .fixed {
  position: sticky;
  min-width: 52px;
  width: 52px;
  max-width: 52px;
  box-sizing: border-box;
  background: #eef5fc;
  z-index: 2;
}
.att thead .fixed,
.att thead th:first-child {
  z-index: 4;
}
.att .week {
  background: #edf1f6;
}
.att .holiday {
  background: #fce2e1;
}
.att .changed {
  background: #fff0b8;
}
.bad,
.notice {
  color: #b34124;
}
.att select {
  appearance: none;
  min-width: 28px;
  width: 100%;
  height: 24px;
  border: none;
  background: transparent;
  padding: 0;
  text-align: center;
  font: inherit;
  cursor: pointer;
}
.att input[type="number"] {
  width: 64px;
}
.notice {
  padding: 10px;
  max-height: 88px;
  overflow: auto;
}
.settings {
  padding: 16px;
  display: grid;
  gap: 9px;
  max-height: 70vh;
  overflow: auto;
}
.calendar {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 4px;
}
.att-banner {
  margin: 8px 16px;
  padding: 6px 12px;
  background: var(--primary-soft);
  border-radius: 4px;
}
</style>
