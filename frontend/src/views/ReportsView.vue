<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { RefreshCw } from "lucide-vue-next";
import { api } from "../api";
import { codeText, fail, roleLabels, selectYear, state } from "../state";
import WorkTracking from "../components/WorkTracking.vue";
import StatisticsTable from "../components/StatisticsTable.vue";
import { dayText, periodText, workPeriods } from "../dates";
import type { Report } from "../types";

const period = ref<keyof typeof workPeriods>("past");
const allMonths = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
const tabs = { work: "Tổng hợp công", tracking: "Theo dõi CT – ĐT", details: "Chi tiết CT-ĐT" };
const tab = ref<keyof typeof tabs>("work"),
  month = ref(""),
  employee = ref(""),
  group = ref(""),
  code = ref("");
const report = ref<Report>(),
  loading = ref(false);
const path = computed(() => {
  const params = new URLSearchParams();
  if (employee.value) params.set("employee", employee.value);
  if (tab.value !== "tracking" && month.value) params.set("month", month.value);
  if (tab.value === "details") {
    if (group.value) params.set("group", group.value);
    if (code.value) params.set("code", code.value);
  }
  return `/years/${state.year}/reports?${params}`;
});
let request = 0;
async function load() {
  const id = ++request;
  loading.value = true;
  try {
    const data = await api<Report>(path.value);
    if (id !== request) return;
    if (!report.value) period.value = data.today <= data.year + "-01-01" ? "future" : "past";
    report.value = data;
    if (tab.value === "details" && month.value && !data.months.includes(`${state.year}-${month.value}`))
      month.value = "";
  } catch (e) {
    if (id === request) {
      report.value = undefined;
      fail(e);
    }
  } finally {
    if (id === request) loading.value = false;
  }
}
function reset() {
  month.value = employee.value = group.value = code.value = "";
}
watch(tab, (next) => {
  if (next === "details" && month.value && !report.value?.months.includes(`${state.year}-${month.value}`))
    month.value = "";
});
watch(
  () => state.year,
  () => {
    reset();
    report.value = undefined;
  },
);
watch(path, load, { immediate: true });
const published = computed(() => report.value?.months.map((m) => m.slice(5)).join(", "));
</script>
<template>
  <section class="page reports">
    <div class="panel">
      <div class="panel-toolbar">
        <h2>Thống kê</h2>
        <div v-if="tab === 'tracking'" id="tracking-actions" class="actions push-right"></div>
        <template v-else>
          <select
            :value="state.year"
            aria-label="Năm thống kê"
            @change="selectYear(Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="y in state.years" :key="y.year" :value="y.year">Năm {{ y.year }}</option>
          </select>
          <button class="button push-right" :disabled="loading" @click="load">
            <RefreshCw :size="15" />Làm mới
          </button>
        </template>
      </div>
      <nav class="tab-bar" aria-label="Bảng thống kê">
        <button
          v-for="(label, i) in tabs"
          :key="i"
          :class="{ active: tab === i }"
          :aria-current="tab === i ? 'page' : undefined"
          @click="tab = i"
        >
          {{ label }}
        </button>
      </nav>
      <WorkTracking v-if="tab === 'tracking'" />
      <template v-else>
        <div class="panel-toolbar">
          <select v-model="employee" aria-label="Lọc điều độ viên">
            <option value="">Tất cả điều độ viên</option>
            <option v-for="p in report?.people" :key="p.id" :value="String(p.id)">
              {{ p.id }} · {{ p.name }}
            </option>
          </select>
          <template v-if="tab === 'work'">
            <select
              v-model="month"
              aria-label="Tháng thống kê"
              @change="month && (period = 'annual')"
            >
              <option value="">Cả năm</option>
              <option v-for="m in allMonths" :key="m" :value="m">Tháng {{ m }}</option>
            </select>
            <div class="periods" role="group" aria-label="Kỳ thống kê">
              <button v-for="(label, key) in workPeriods" :key="key" class="button"
                :class="{ primary: period === key }" :aria-pressed="period === key"
                @click="period = key">{{ key === "annual" && month ? "Tổng tháng" : label }}</button>
            </div>
          </template>
          <template v-if="tab === 'details'">
            <select v-model="month" aria-label="Tháng chính thức">
              <option value="">Cả năm</option>
              <option v-for="m in report?.months" :key="m" :value="m.slice(5)">Tháng {{ m.slice(5) }}</option>
            </select>
            <select v-model="group" aria-label="Nhóm đi ca">
              <option value="">Tất cả nhóm</option>
              <option value="SHIFT">{{ roleLabels.SHIFT }}</option>
              <option value="ADMIN">{{ roleLabels.ADMIN }}</option>
              <option value="OTHER">{{ roleLabels.OTHER }}</option>
            </select>
            <select v-model="code" aria-label="Loại đăng ký">
              <option value="">Tất cả loại</option>
              <option v-for="c in ['CT', 'DT']" :key="c" :value="c">
                {{ codeText(c) }}
              </option>
            </select>
          </template>
          <button v-if="employee || month || (tab === 'details' && (group || code))" class="button small" @click="reset">
            Xóa lọc
          </button>
        </div>
        <div v-if="loading" class="loading-bar" role="status" aria-label="Đang tải"></div>
        <template v-else-if="report">
          <template v-if="tab === 'work'">
            <div class="inline-note">{{ periodText(report, period) }}</div>
            <StatisticsTable :rows="report[period]" by-period />
            <div class="panel-footer">
              <div>
                <strong>Công thực tế:</strong> Tổng công từ lịch (ca 1, 2, 3, T, LĐ, CT, ĐT, L, P).
              </div>
              <div>
                <strong>Công thực tế + OT:</strong> Công thực tế + thêm giờ trong ca + thêm giờ ngoài ca (8 giờ = 1 công).
              </div>
              <div>
                <strong>Công chuẩn:</strong> Định mức công hành chính (số ngày trong kỳ − T7, CN − ngày lễ).
              </div>
              <div>
                <strong>Chênh lệch:</strong> (Công thực tế + OT) − Công chuẩn.
              </div>
            </div>
          </template>
          <div v-else-if="!published" class="empty-state">Năm {{ state.year }} chưa có lịch thực tế.</div>
          <template v-else>
            <div class="inline-note">
              Lịch thực tế · Đã công bố
              {{ report.months.length }}/12 tháng ({{ published }}). Số ngày có thể khác bảng công năm.
            </div>
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Họ và tên</th>
                    <th>Loại</th>
                    <th>Từ ngày</th>
                    <th>Đến ngày</th>
                    <th>Số ngày</th>
                    <th>Nội dung</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in report.details" :key="r.employee_id + '-' + r.start">
                    <td>{{ r.name }}</td>
                    <td>{{ codeText(r.code) }}</td>
                    <td>{{ dayText(r.start) }}</td>
                    <td>{{ dayText(r.end) }}</td>
                    <td>{{ r.days }}</td>
                    <td class="description-cell">
                      {{ r.note || "Chưa cập nhật" }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="!report.details.length" class="empty-inline">Không có CT hoặc ĐT phù hợp.</div>
            <div class="panel-footer">
              Ưu tiên nội dung quản lý nhập khi sửa ô, sau đó lấy từ đăng ký cùng người, ngày và loại.
            </div>
          </template>
        </template>
      </template>
    </div>
  </section>
</template>
<style scoped>
.periods { display: flex; }
.periods button { border-radius: 0; }
.periods button:first-child { border-radius: 4px 0 0 4px; }
.periods button:last-child { border-radius: 0 4px 4px 0; }
.periods button + button { margin-left: -1px; }
.description-cell {
  overflow-wrap: anywhere;
}
@media (max-width: 760px) {
  .tab-bar {
    gap: 10px;
    padding: 0 8px;
    justify-content: space-between;
  }
  .tab-bar button {
    white-space: normal;
    font-size: 12px;
  }
  .reports :deep(.statistics-table :is(td, th):first-child) {
    min-width: 115px;
    max-width: 135px;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .reports :deep(.data-table :is(th, td)) {
    padding: 9px 7px;
  }
}
</style>
