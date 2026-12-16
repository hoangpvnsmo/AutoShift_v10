<script setup lang="ts">
import { computed, reactive, ref, onMounted, watch } from "vue";
import { RefreshCw, Settings2 } from "lucide-vue-next";
import { api } from "../api";
import { admin, state, codeLabels } from "../state";
import { matrix, personLabel, scopeLabel, span, type Tracking } from "../work-events";
import EventManager from "./EventManager.vue";
// Sticky offsets follow the widths the browser assigns to unwrapped text.
const header = ref<HTMLTableRowElement>();
watch(header, (row, _, cleanup) => {
  if (!row) return;
  const columns = Array.from(row.cells).slice(0, 4);
  const table = row.closest("table")!;
  const observer = new ResizeObserver(() => {
    let offset = 0;
    columns.forEach((cell, i) => {
      offset += cell.getBoundingClientRect().width;
      table.style.setProperty("--left-" + (i + 2), offset + "px");
    });
  });
  columns.forEach(cell => observer.observe(cell));
  cleanup(() => observer.disconnect());
});
const data = ref<Tracking>(),
  busy = ref(false),
  error = ref(""),
  manage = ref(false);
const filters = reactive({
  from: state.year - 2,
  to: state.year,
  person: "",
  title: "",
  code: "",
  scope: "",
});
const titles = computed(() => [...new Set(data.value?.people.map((p) => p.title).filter(Boolean))]);
const valid = computed(
  () =>
    Number.isInteger(filters.from) &&
    Number.isInteger(filters.to) &&
    filters.from >= 1900 &&
    filters.to <= 2199 &&
    filters.to >= filters.from,
);
const table = computed(() => (data.value && valid.value ? matrix(data.value, filters) : null));
const cards = computed(() => {
  const { events, rows } = table.value!;
  return [
    ["Công tác", events.filter((e) => e.code === "CT").length],
    ["Đào tạo", events.filter((e) => e.code === "DT").length],
    ["Nước ngoài", table.value!.foreignCount],
    ["Chưa ghi nhận đi nước ngoài", rows.filter((r) => !r.nn).length],
  ];
});
async function load() {
  busy.value = true;
  error.value = "";
  try {
    data.value = await api<Tracking>("/work-events");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
function updated(next: Tracking) {
  for (const e of next.events.filter((e) => !data.value?.events.some((old) => old.id === e.id)))
    for (const m of e.members) {
      filters.from = Math.min(filters.from, +m.start.slice(0, 4));
      filters.to = Math.max(filters.to, +m.end.slice(0, 4));
    }
  data.value = next;
}
onMounted(load);
</script>
<template>
  <Teleport to="#tracking-actions">
    <button class="button push-right" @click="load" :disabled="busy"><RefreshCw :size="14" />Làm mới</button>
    <button v-if="admin && data" :disabled="busy || !valid" class="button primary" @click="manage = true">
      <Settings2 :size="15" />Quản lý sự kiện
    </button>
  </Teleport>
  <div class="panel-toolbar">
    <label>Từ năm <input type="number" min="1900" max="2199" v-model.number="filters.from" /></label>
    <label>Đến năm <input type="number" min="1900" max="2199" v-model.number="filters.to" /></label>
    <select aria-label="Nhân sự" v-model="filters.person">
      <option value="">Tất cả nhân sự</option>
      <option v-for="p in data?.people" :value="p.key">{{ personLabel(p) }}</option>
    </select>
    <select aria-label="Chức danh" v-model="filters.title">
      <option value="">Tất cả chức danh</option>
      <option v-for="t in titles">{{ t }}</option>
    </select>
    <select aria-label="Hoạt động" v-model="filters.code">
      <option value="">Tất cả hoạt động</option>
      <option value="CT">Công tác</option>
      <option value="DT">Đào tạo</option>
    </select>
    <select aria-label="Phạm vi" v-model="filters.scope">
      <option value="">Tất cả phạm vi</option>
      <option v-for="s in [true, false, null]" :value="String(s)">{{ scopeLabel(s) }}</option>
    </select>
  </div>
  <div v-if="busy" class="loading-bar"></div>
  <p v-if="error || !valid" class="error-message">{{ error || "Kiểm tra khoảng năm từ 1900 đến 2199." }}</p>
  <template v-if="table && data">
    <div class="cards">
      <div v-for="[label, value] in cards">
        {{ label
        }}<strong>{{ value }} {{ label === "Chưa ghi nhận đi nước ngoài" ? "người" : "" }}</strong>
      </div>
    </div>
    <div v-if="data.people.some((p) => p.conflict)" class="inline-note">
      Có ID hoặc họ tên trùng giữa các hồ sơ. Các cặp ID và họ tên khác nhau được giữ riêng.
    </div>
    <div v-if="data.conflicts" class="inline-note">
      {{ data.conflicts }} ngày khai báo thủ công trùng lịch chính thức. Chỉ tính lịch chính thức.
    </div>
    <div class="matrix">
      <table class="data-table">
        <thead>
          <tr ref="header">
            <th>Họ và tên</th>
            <th>Chức danh</th>
            <th>Công tác</th>
            <th>Đào tạo</th>
            <th>Tổng NN</th>
            <th v-for="y in table.years">{{ y }} NN</th>
            <th
              class="event"
              v-for="e in table.events"
              :key="e.id"
              :title="span(e) + ' · ' + scopeLabel(e.abroad)"
            >
              <small>{{ span(e) }}</small
              >{{ codeLabels[e.code] }} · {{ e.name }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in table.rows" :key="r.p.key">
            <td>{{ personLabel(r.p) }}</td>
            <td>{{ r.p.title || "—" }}</td>
            <td>{{ r.ct }}</td>
            <td>{{ r.dt }}</td>
            <td>
              <strong>{{ r.nn }}</strong>
            </td>
            <td v-for="n in r.years">{{ n || "–" }}</td>
            <td v-for="e in table.events" :key="e.id">
              <span
                v-if="r.cells.has(e.id)"
                :class="['mark', { foreign: e.abroad, unknown: e.abroad === null }]"
                :title="scopeLabel(e.abroad) + ' · ' + r.cells.get(e.id)?.join(', ')"
                >{{ e.abroad === null ? "?" : e.abroad ? "NN" : "TN" }}</span
              >
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="!table.events.length" class="empty-inline">Chưa có sự kiện phù hợp.</div>
    <div class="panel-footer">
      NN · Nước ngoài &nbsp; TN · Trong nước &nbsp; ? · Chưa phân loại. Mỗi lượt tính một lần theo năm bắt đầu
      tham gia. Di chuột lên ô để xem ngày tham gia.
    </div>
    <EventManager v-if="admin && manage" :data="data" @updated="updated" @close="manage = false" />
  </template>
</template>
<style scoped>
.panel-toolbar label {
  margin: 0;
  flex-direction: row;
  align-items: center;
}
input[type="number"] {
  width: 86px;
}
select {
  max-width: 210px;
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(165px, 1fr));
  gap: 10px;
  padding: 14px;
}
.cards div {
  padding: 12px 15px;
  border: 1px solid var(--line);
  border-radius: 7px;
  color: #526e86;
  font-size: 12px;
}
.cards strong {
  display: block;
  font-size: 19px;
  color: var(--primary);
  margin-top: 6px;
}
.matrix {
  overflow: auto;
  max-height: 60vh;
}
.matrix table {
  width: max-content;
  min-width: 100%;
  border-collapse: separate;
  border-spacing: 0;
}
.matrix :is(td, th) {
  text-align: center;
  min-width: 82px;
  padding: 11px 8px;
}
.matrix th {
  position: sticky;
  top: 0;
  z-index: 2;
}
.matrix .event {
  min-width: 168px;
  max-width: 210px;
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.5;
}
.event small {
  display: block;
  font-weight: 400;
  color: var(--muted);
  margin-bottom: 3px;
}
.matrix :is(th, td):first-child {
  position: sticky;
  left: 0;
  text-align: left;
  min-width: 170px;
  white-space: nowrap;
}
.matrix :is(th, td):nth-child(2) {
  position: sticky;
  left: var(--left-2);
  min-width: 114px;
  white-space: nowrap;
}
.matrix td:nth-child(-n + 5) {
  background: white;
  z-index: 1;
}
.matrix th:first-child {
  z-index: 4;
}
@media (min-width: 601px) {
  .matrix th:nth-child(2) {
    z-index: 3;
  }
}
@media (min-width: 900px) {
  .matrix th:nth-child(-n + 5) {
    z-index: 3;
  }
}
.matrix :is(td, th):nth-child(5) {
  box-shadow: 2px 0 var(--line);
}
@media (min-width: 900px) {
  .matrix :is(th, td):nth-child(3) {
    position: sticky;
    left: var(--left-3);
  }
  .matrix :is(th, td):nth-child(4) {
    position: sticky;
    left: var(--left-4);
  }
  .matrix :is(th, td):nth-child(5) {
    position: sticky;
    left: var(--left-5);
  }
}
@media (max-width: 600px) {
  .matrix :is(th, td):nth-child(2) {
    position: static;
  }
  .matrix th:nth-child(2) {
    position: sticky;
    left: auto;
    z-index: 2;
  }
}
.mark {
  display: inline-block;
  border-radius: 12px;
  padding: 3px 10px;
  color: #176352;
  background: #e6f6f1;
  font-weight: 600;
}
.foreign {
  color: #6642ac;
  background: #f0eaff;
}
.unknown {
  color: #835611;
  background: #fff4d9;
}
</style>
