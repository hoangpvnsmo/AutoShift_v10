<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api } from "../api";
import { fail, notify } from "../state";

type Shift = {
  hours: { start: string; end: string; start_day_offset: number; end_day_offset: number };
  min_staff: number | null;
  exact_staff: number | null | "";
  min_leaders: number | null;
  partners: number;
};
type Month = {
  month: string;
  configured: boolean;
  managed: boolean;
  pending: boolean;
  auto: number;
  quota: number | null | "";
  rows: Shift[];
};
type Data = {
  generation: number;
  planned: boolean;
  locked: string[];
  months: Month[];
  people: { id: string; name: string }[];
  history: Record<string, Record<string, string>> | null;
};
const props = defineProps<{ year: number; generation?: number }>();
const emit = defineEmits<{ saved: [generation: number]; managed: [value: boolean] }>();
const data = ref<Data>();
const rows = ref<Shift[]>([]);
const busy = ref(false),
  from = ref(1),
  to = ref(12);
const error = ref(""),
  replace = ref(false);
const labels = ["Đêm", "Ngày", "Chiều"];
const slot = ["start", "end"] as const;
const path = "/years/" + props.year + "/shifts";
const selected = computed(() => data.value?.months.slice(from.value - 1, to.value) ?? []);
const locked = computed(() => selected.value.some((m) => data.value?.locked.includes(m.month)));
const mixed = computed(() =>
  selected.value.some(
    (m) => m.configured && JSON.stringify(m.rows) !== JSON.stringify(selected.value[0]?.rows),
  ),
);
const pending = computed(() =>
  data.value?.months
    .filter((m) => m.pending)
    .map((m) => m.month.slice(-2))
    .join(", "),
);
const optional = (n: number | null | "") => (n === "" ? null : n);

function pick() {
  if (!data.value) return;
  rows.value = JSON.parse(JSON.stringify(data.value.months[from.value - 1]!.rows));
  if (to.value < from.value) to.value = from.value;
  replace.value = false;
}
async function load() {
  try {
    const result = await api<Data>(path);
    if (result.generation !== props.generation)
      throw new Error("Dữ liệu đã đổi. Tải lại trang trước khi cấu hình.");
    data.value = result;
    const first = result.months.findIndex((m) => m.pending || !m.configured);
    from.value = first < 0 ? 1 : first + 1;
    to.value = result.months.every((m) => !m.configured) ? 12 : from.value;
    emit(
      "managed",
      result.months.every((m) => !m.configured || m.managed),
    );
    pick();
  } catch (e) {
    fail(e);
  }
}
onMounted(load);
async function save(cancel = false) {
  const d = data.value;
  if (!d || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const history =
      d.history && Object.values(d.history).some((r) => Object.values(r).some(Boolean)) ? d.history : null;
    const result = await api<{ generation: number; planned: boolean }>(path, "PUT", {
      generation: d.generation,
      from: from.value,
      to: to.value,
      cancel,
      replace: replace.value,
      rows: rows.value.map((r) => ({ ...r, exact_staff: optional(r.exact_staff) })),
      quotas: selected.value.map((m) => optional(m.quota)),
      history,
    });
    notify(
      cancel
        ? "Đã hủy cấu hình chờ."
        : result.planned
          ? "Đã lưu thay đổi chờ Replan."
          : "Đã lưu cấu hình ca trực.",
    );
    emit("saved", result.generation);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <form v-if="data" class="panel shifts" @submit.prevent="save()">
    <div class="panel-toolbar">
      <h2>Cấu hình ca trực · {{ year }}</h2>
      <label
        >Từ tháng
        <select v-model.number="from" @change="pick">
          <option v-for="i in 12" :key="i" :value="i">{{ i }}</option>
        </select></label
      >
      <label
        >Đến tháng
        <select v-model.number="to" @change="replace = false">
          <option v-for="i in 12" :key="i" :value="i" :disabled="i < from">{{ i }}</option>
        </select></label
      >
      <button type="button" class="button push-right" @click="load" :disabled="busy">
        Khôi phục bản đã lưu
      </button>
      <button
        v-if="selected.some((m) => m.pending)"
        class="button"
        type="button"
        :disabled="busy"
        @click="save(true)"
      >
        Hủy thay đổi chờ
      </button>
      <button class="button primary" :disabled="busy || locked || (mixed && !replace)">
        {{ data.planned ? "Lưu chờ Replan" : "Lưu cấu hình ca" }}
      </button>
    </div>
    <div class="body">
      <p v-if="data.months.some((m) => !m.configured)" class="form-hint">
        Lưu lễ và quy tắc chuỗi ca trước. Chưa cấu hình tháng
        {{
          data.months
            .filter((m) => !m.configured)
            .map((m) => m.month.slice(-2))
            .join(", ")
        }}.
      </p>
      <p v-if="pending" class="inline-note">
        Chờ Replan tháng {{ pending }}. Chọn ngày đầu tháng thay đổi sớm nhất và để trống số người mỗi ca
        trong Replan.
      </p>
      <p v-if="locked" class="inline-note">Khoảng chọn có tháng đã công bố. Chỉ được xem.</p>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Ca</th>
              <th>Bắt đầu</th>
              <th>Kết thúc</th>
              <th>Tối thiểu</th>
              <th>Chính xác</th>
              <th>Phụ trách tối thiểu</th>
              <th>Gối ca tối thiểu</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) in rows" :key="i">
              <td>{{ i + 1 }} · {{ labels[i] }}</td>
              <td v-for="k in slot" :key="k">
                <div class="time">
                  <input
                    type="time"
                    required
                    v-model="r.hours[k]"
                    :aria-label="(k === 'start' ? 'Bắt đầu' : 'Kết thúc') + ' ca ' + (i + 1)"
                  />
                  <select v-model.number="r.hours[`${k}_day_offset`]" aria-label="Ngày so với ngày ghi lịch">
                    <option :value="-1">Hôm trước</option>
                    <option :value="0">Cùng ngày</option>
                    <option :value="1">Hôm sau</option>
                  </select>
                </div>
              </td>
              <td>
                <input
                  type="number"
                  required
                  min="1"
                  max="100"
                  v-model.number="r.min_staff"
                  aria-label="Tối thiểu"
                />
              </td>
              <td>
                <input
                  type="number"
                  :min="r.min_staff || 1"
                  max="100"
                  v-model.number="r.exact_staff"
                  placeholder="—"
                  aria-label="Chính xác"
                />
              </td>
              <td>
                <input
                  type="number"
                  required
                  min="0"
                  max="100"
                  v-model.number="r.min_leaders"
                  aria-label="Phụ trách"
                />
              </td>
              <td>
                <input
                  type="number"
                  required
                  min="1"
                  max="100"
                  v-model.number="r.partners"
                  aria-label="Gối ca"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="form-hint">
        Ngày tính theo ô lịch. Bỏ trống số chính xác để kiểm tra theo mức tối thiểu. Gối ca ở đây dùng cho
        kiểm tra lịch và Excel. Solver giữ quy tắc ít nhất một người.
      </p>
      <label v-if="mixed || selected.some((m) => m.configured)" class="checkbox-line"
        ><input type="checkbox" v-model="replace" />Thay cả định biên riêng từng ngày trong khoảng chọn{{
          mixed ? " có nhiều cấu hình khác nhau" : ""
        }}</label
      >
      <h3>Công chuẩn · để trống để tự tính theo ngày làm việc và lễ đã lưu</h3>
      <div class="quotas">
        <label v-for="(m, i) in data.months" :key="m.month"
          >T{{ i + 1 }}{{ m.pending ? " *" : "" }}
          <input
            type="number"
            min="0"
            max="31"
            :disabled="i + 1 < from || i + 1 > to || locked"
            :placeholder="String(m.auto)"
            v-model.number="m.quota"
          />
        </label>
      </div>
      <details
        v-if="data.history && data.people.length"
        :open="Object.values(data.history).some((day) => Object.values(day).includes(''))"
      >
        <summary>
          Lịch cuối năm {{ year - 1 }} · {{ Object.keys(data.history).length }} ngày trước 01/01
        </summary>
        <p class="form-hint">
          Cần nhập đủ trước khi chạy Annual. Dùng giờ ca tháng 1 cho các ngày này. Nhập đúng ca từng người để
          kiểm tra nghỉ và gối ca. OFF là nghỉ.
        </p>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>Họ tên</th>
                <th v-for="(_, d) in data.history" :key="d">{{ String(d).slice(8) }}/12</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in data.people" :key="p.id">
                <td>{{ p.name }}</td>
                <td v-for="(day, d) in data.history" :key="d">
                  <select v-model="day[p.id]" :aria-label="p.name + ' ' + d">
                    <option value="">—</option>
                    <option v-for="code in ['1', '2', '3', 'OFF', 'T', 'CT', 'DT', 'BKD']" :key="code">
                      {{ code }}
                    </option>
                  </select>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
      <p v-if="error" class="error-message" role="alert">{{ error }}</p>
    </div>
  </form>
</template>
<style scoped>
.body {
  display: grid;
  gap: 10px;
  padding: 12px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.time,
.panel-toolbar label,
.quotas {
  display: flex;
  align-items: center;
  gap: 6px;
}
.quotas {
  flex-wrap: wrap;
}
.quotas label {
  display: grid;
  gap: 4px;
  text-align: center;
}
input[type="number"] {
  width: 66px;
}
input[type="time"] {
  width: 116px;
}
summary {
  cursor: pointer;
  font-weight: 600;
}
p,
h3 {
  margin: 0;
}
.table-scroll {
  overflow: auto;
  max-height: 410px;
}
</style>
