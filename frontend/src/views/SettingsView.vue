<script setup lang="ts">
import { dayText, dateText } from "../dates";
import DateField from "../components/DateField.vue";
import { computed, ref, watch } from "vue";
import { ArrowDown, ArrowUp, CirclePlus, Save, Trash2 } from "lucide-vue-next";
import AccountSettings from "../components/AccountSettings.vue";
import ShiftSettings from "../components/ShiftSettings.vue";
import MailSettings from "../components/MailSettings.vue";
import OperationalPolicy from "../components/operations/OperationalPolicy.vue";
import { api } from "../api";
import { admin, fail, notify, state, workflowNames } from "../state";
import type { CalendarConfig, Workflow, WorkflowConfig } from "../types";
const configs = ref<Record<Workflow, WorkflowConfig> | null>(null);
const labels = ref<Record<string, string>>({});
const workflow = ref<Workflow>("repair");
const managed=ref(false);
const calendar = ref<CalendarConfig | null>(null);
const sheets = computed(() => calendar.value?.sheets);
const goal = ref("");
const holidayDay = ref(`${state.year}-01-01`);
const holidayName = ref("");
const busy = ref(false);
watch(workflow, () => {
  goal.value = "";
});
function restoreOrder() {
  if (config.value) config.value.order = [...config.value.defaults.order];
}
const config = computed(() => configs.value?.[workflow.value]);
const available = computed(
  () =>
    config.value?.available.filter(
      (g) => !config.value?.order.includes(g.id),
    ) || [],
);
let requestId = 0;
async function load() {
  const current = ++requestId;
  calendar.value = null;
  managed.value = false;
  holidayDay.value = `${state.year}-01-01`;
  holidayName.value = "";
  try {
    const [a, b] = await Promise.all([
      api<{
        workflows: Record<Workflow, WorkflowConfig>;
        labels: Record<string, string>;
      }>("/config"),
      api<CalendarConfig>(`/years/${state.year}/calendar`),
    ]);
    if (current !== requestId) return;
    configs.value = a.workflows;
    labels.value = a.labels;
    calendar.value = b;
  } catch (e) {
    if (current === requestId) fail(e);
  }
}
watch(() => state.year, load, { immediate: true });
function move(index: number, delta: number) {
  const order = config.value?.order;
  if (!order || index + delta < 0 || index + delta >= order.length) return;
  [order[index], order[index + delta]] = [order[index + delta]!, order[index]!];
}
function addGoal() {
  if (
    goal.value &&
    config.value &&
    available.value.some((g) => g.id === goal.value)
  ) {
    config.value.order.push(goal.value);
    goal.value = "";
  }
}
async function saveConfig() {
  if (!config.value) return;
  busy.value = true;
  try {
    await api(`/config/${workflow.value}`, "PUT", {
      parameters: config.value.parameters,
      order: config.value.order,
    });
    notify(
      "Đã lưu cấu hình. Áp dụng cho các lần chạy tiếp theo; settings.py được giữ nguyên.",
    );
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
function addHoliday() {
  if (!calendar.value || !holidayDay.value || !holidayName.value.trim()) return;
  if (calendar.value.holidays.some((h) => h.day === holidayDay.value)) {
    notify("Ngày lễ đã có trong danh sách.", true);
    return;
  }
  calendar.value.holidays.push({
    day: holidayDay.value,
    name: holidayName.value.trim(),
  });
  calendar.value.holidays.sort((a, b) => a.day.localeCompare(b.day));
  holidayName.value = "";
}
function removeHoliday(day: string) {
  if (!calendar.value) return;
  calendar.value.holidays = calendar.value.holidays.filter(
    (h) => h.day !== day,
  );
  calendar.value.core_days = calendar.value.core_days.filter((d) => d !== day);
}
async function saveCalendar() {
  if (!calendar.value) return;
  busy.value = true;
  try {
    const editing = calendar.value;
    const saved = await api<{ generation?: number }>(
      `/years/${state.year}/calendar`,
      "PUT",
      {
        generation: editing.generation,
        holidays: calendar.value.holidays,
        core_days: calendar.value.core_days,
        rules: Object.fromEntries(
          [
            "max_consecutive_nights",
            "max_consecutive_shift_days",
            "min_rest_hours",
          ].map((k) => [k, calendar.value!.rules[k]]),
        ),
      },
    );
    if (editing !== calendar.value) return;
    if (saved.generation !== undefined) editing.generation = saved.generation;
    state.refresh++;
    notify("Đã lưu ngày lễ, ngày lõi và quy tắc.");
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="page">
    <div class="panel">
      <div class="panel-toolbar">
        <h2>Chức năng</h2>
        <select v-model="workflow" aria-label="Chọn cấu hình chức năng">
          <option v-for="(_, key) in configs" :key="key" :value="key">
            {{ workflowNames[key] }}
          </option></select
        ><button
          class="button primary push-right"
          :disabled="busy || !config?.order.length"
          @click="saveConfig"
        >
          <Save :size="16" />Lưu cấu hình
        </button>
      </div>
      <div v-if="config" class="settings-columns">
        <div>
          <div class="toolbar">
            <h3>Thứ tự mục tiêu</h3>
            <button class="button small push-right" @click="restoreOrder">
              Khôi phục thứ tự mặc định
            </button>
          </div>
          <p v-if="!config.order.length" class="form-hint">
            Hãy thêm ít nhất một mục tiêu để lưu.
          </p>
          <ol class="objective-list">
            <li v-for="(name, index) in config.order" :key="name">
              <span class="objective-index">{{ index + 1 }}</span>
              <div>
                <strong>{{
                  config.available.find((g) => g.id === name)?.name || name
                }}</strong
                ><span class="muted small-text">{{ name }}</span>
              </div>
              <div class="actions push-right">
                <button
                  class="icon-button"
                  :disabled="index === 0"
                  aria-label="Tăng ưu tiên"
                  @click="move(index, -1)"
                >
                  <ArrowUp :size="15" /></button
                ><button
                  class="icon-button"
                  :disabled="index === config.order.length - 1"
                  aria-label="Giảm ưu tiên"
                  @click="move(index, 1)"
                >
                  <ArrowDown :size="15" /></button
                ><button
                  class="icon-button"
                  aria-label="Bỏ mục tiêu"
                  @click="config.order.splice(index, 1)"
                >
                  <Trash2 :size="15" />
                </button>
              </div>
            </li>
          </ol>
          <div class="toolbar">
            <select v-model="goal" aria-label="Mục tiêu cần thêm">
              <option value="">Chọn mục tiêu có sẵn…</option>
              <option v-for="item in available" :key="item.id" :value="item.id">
                {{ item.name }}
              </option></select
            ><button class="button" :disabled="!goal" @click="addGoal">
              <CirclePlus :size="15" />Thêm
            </button>
          </div>
        </div>
        <div>
          <h3>Thông số chạy</h3>
          <div class="form-grid parameters-grid">
            <template v-for="(value, key) in config.parameters" :key="key">
              <label v-if="typeof value !== 'boolean'">
                {{ labels[key] || key }}
                <input
                  v-model.number="config.parameters[key]"
                  :disabled="
                    key === 'extra_changes' &&
                    !config.parameters.limit_extra_changes
                  "
                  type="number"
                  :min="config.limits[key]?.[0]"
                  :max="config.limits[key]?.[1]"
                  :step="
                    [
                      'workers',
                      'extra_changes',
                      'monthly_shift_relief',
                    ].includes(String(key))
                      ? 1
                      : 'any'
                  "
                />
              </label>
            </template>
          </div>
          <div class="parameter-checks">
            <template v-for="(value, key) in config.parameters" :key="key">
              <label v-if="typeof value === 'boolean'" class="checkbox-line">
                <input v-model="config.parameters[key]" type="checkbox" />
                <span>{{ labels[key] || key }}</span>
              </label>
            </template>
          </div>
        </div>
      </div>
    </div>
    <OperationalPolicy :managed="managed" />
    <div class="panel">
      <div class="panel-toolbar">
        <div>
          <h2>Ngày lễ & ngày lõi · {{ state.year }}</h2>
        </div>
        <button
          class="button primary push-right"
          :disabled="busy || !calendar"
          @click="saveCalendar"
        >
          <Save :size="16" />Lưu lễ & quy tắc
        </button>
      </div>
      <div class="settings-columns">
        <div>
          <form class="toolbar" @submit.prevent="addHoliday">
            <DateField
              v-model="holidayDay"
              :min="`${state.year}-01-01`"
              :max="`${state.year}-12-31`"
              aria-label="Ngày lễ"
              required
            /><input
              v-model="holidayName"
              placeholder="Tên / nhóm lễ"
              aria-label="Tên nhóm lễ"
              required
            /><button class="button"><CirclePlus :size="15" />Thêm</button>
          </form>
          <div class="table-scroll holiday-table">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Ngày</th>
                  <th>Nhóm lễ</th>
                  <th>Ngày lõi</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="holiday in calendar?.holidays" :key="holiday.day">
                  <td>{{ dayText(holiday.day) }}</td>
                  <td>
                    <input
                      v-model="holiday.name"
                      :aria-label="`Tên lễ ${dayText(holiday.day)}`"
                    />
                  </td>
                  <td>
                    <input
                      v-if="calendar"
                      v-model="calendar.core_days"
                      type="checkbox"
                      :value="holiday.day"
                      :aria-label="`Ngày lõi ${dayText(holiday.day)}`"
                    />
                  </td>
                  <td>
                    <button
                      class="icon-button"
                      :aria-label="`Bỏ ngày lễ ${dayText(holiday.day)}`"
                      @click="removeHoliday(holiday.day)"
                    >
                      <Trash2 :size="15" />
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <div v-if="calendar">
          <h3>Quy tắc chuỗi ca & nghỉ</h3>
          <label
            >Số đêm liên tiếp tối đa<input
              v-model.number="calendar.rules.max_consecutive_nights"
              type="number"
              min="1"
              max="31" /></label
          ><label
            >Số ngày đi ca liên tiếp tối đa<input
              v-model.number="calendar.rules.max_consecutive_shift_days"
              type="number"
              min="1"
              max="31" /></label
          ><label
            >Nghỉ tối thiểu giữa ca (giờ)<input
              v-model.number="calendar.rules.min_rest_hours"
              type="number"
              min="8"
              max="24"
          /></label>
        </div>
      </div>
    </div>
    <ShiftSettings v-if="admin && calendar" :key="state.year+'-'+calendar.generation"
      :year="state.year" :generation="calendar.generation" @managed="managed=$event"
      @saved="calendar.generation=$event; state.refresh++" />
    <AccountSettings v-if="admin" :key="state.year" />
    <MailSettings v-if="admin" />
    <div v-if="admin && sheets" class="inline-note">
      <a v-if="sheets.id" :href="'https://docs.google.com/spreadsheets/d/' + sheets.id"
        target="_blank" rel="noopener noreferrer">Google Sheets · {{ state.year }}</a>
      <span v-else>Google Sheets</span>
      <strong v-if="sheets.error" class="error-message"> · Lỗi đồng bộ{{ sheets.error.startsWith("Google ") ? " " + sheets.error : "" }}. Kiểm tra cấu hình và quyền truy cập.</strong>
      <span v-if="sheets.pending"> · {{ sheets.pending }} tháng chờ đồng bộ</span>
      <span v-if="sheets.last"> · Lần ghi thành công gần nhất {{ dateText(sheets.last) }}</span>
      <span v-else-if="!sheets.pending && !sheets.error"> · Chưa có lịch thực tế</span>
    </div>
  </section>
</template>
<style scoped>
.parameter-checks {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
  margin: 8px 0 12px;
}
.parameter-checks .checkbox-line {
  margin: 0;
  font-size: 0.85rem;
  cursor: pointer;
}
@media (max-width: 640px) {
  .parameter-checks {
    grid-template-columns: 1fr;
  }
}
</style>
