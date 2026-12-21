<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api } from "../api";
import { fail, notify, codeText } from "../state";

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

const showHistory = ref(false);
const historyCodes = ["1", "2", "3", "OFF", "T", "CT", "DT", "LD", "BKD"];
const normalize = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();
const shiftCode = (s: string) => normalize(s).replaceAll("Đ", "D") || "OFF";

// Focus the cell on the first click so the native dropdown doesn't swallow Ctrl+V.
function focusCell(event: MouseEvent) {
  const select = event.currentTarget as HTMLSelectElement;
  if (event.button === 0 && document.activeElement !== select && event.offsetX < select.clientWidth - 22) {
    event.preventDefault();
    select.focus();
  }
}

function pasteHistory(event: ClipboardEvent, startRow: number, startDay: string) {
  const d = data.value;
  const text = event.clipboardData?.getData("text/plain");
  if (!d?.history || !text || busy.value) return;
  error.value = "";
  const dates = Object.keys(d.history);
  const start = dates.indexOf(startDay);
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  if (lines.length > d.people.length || text.length > 100000) {
    error.value = "Vùng dán quá lớn. Chỉ sao chép các dòng nhân sự, không lấy tiêu đề.";
    return;
  }
  const cells = lines.map((line) => line.split("\t"));
  const width = cells[0].length;
  const named =
    width > 1 && cells.some((row) => !historyCodes.includes(shiftCode(row[0])) && /\p{L}/u.test(row[0]));
  const count = width - Number(named);
  if (
    cells.some((row) => row.length !== width) ||
    start < 0 ||
    start + count > dates.length ||
    (!named && startRow + cells.length > d.people.length)
  ) {
    error.value = "Vùng dán lệch cột hoặc vượt bảng. Kiểm tra ô bắt đầu và số ngày.";
    return;
  }

  const used = new Set<string>();
  const next = { ...d.history };
  for (const date of dates.slice(start, start + count)) next[date] = { ...next[date] };
  for (const [i, row] of cells.entries()) {
    let person = d.people[startRow + i];
    if (named) {
      const name = normalize(row[0]);
      const matches = d.people.filter((p) => normalize(p.name) === name);
      if (!name || matches.length !== 1 || used.has(matches[0].id)) {
        error.value = "Dòng " + (i + 1) + " thiếu tên, trùng tên hoặc không khớp nhân sự. Chưa dán dữ liệu.";
        return;
      }
      person = matches[0];
      used.add(person.id);
    }
    for (let j = 0; j < count; j++) {
      const code = shiftCode(row[j + Number(named)]);
      if (!historyCodes.includes(code)) {
        error.value =
          "Mã ca không hợp lệ ở dòng " + (i + 1) + ", cột " + (j + 1 + Number(named)) + ". Chưa dán dữ liệu.";
        return;
      }
      next[dates[start + j]][person.id] = code;
    }
  }
  d.history = next;
  notify(
    "Đã dán " +
      cells.length +
      " dòng × " +
      count +
      " ngày " +
      (named ? "theo họ tên." : "theo thứ tự bảng.") +
      " Kiểm tra trước khi lưu.",
  );
}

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
    error.value = "";
    showHistory.value =
      !!result.history && Object.values(result.history).some((day) => Object.values(day).includes(""));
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
      <details v-if="data.history && data.people.length" :open="showHistory">
        <summary>
          Lịch cuối năm {{ year - 1 }} · {{ Object.keys(data.history).length }} ngày trước 01/01
        </summary>
        <p class="form-hint">
          Cần nhập đủ trước khi chạy Annual. Dùng giờ ca tháng 1 cho các ngày này. Nhập đúng ca từng người để
          kiểm tra nghỉ và gối ca. OFF là nghỉ.
        </p>
        <p class="form-hint">
          Dán từ Excel bằng Ctrl + V tại ô đầu tiên, không lấy tiêu đề. Có cột họ tên thì ghép theo tên, nếu
          không sẽ theo thứ tự bảng. Ô trống trong vùng dán là OFF. Bấm mũi tên để chọn từng ca.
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
              <tr v-for="(p, index) in data.people" :key="p.id">
                <td>{{ p.name }}</td>
                <td v-for="(day, d) in data.history" :key="d">
                  <select
                    @mousedown="focusCell"
                    @paste.prevent="pasteHistory($event, index, String(d))"
                    v-model="day[p.id]"
                    :aria-label="p.name + ' ' + d"
                  >
                    <option value="">—</option>
                    <option v-for="code in historyCodes" :key="code" :value="code">
                      {{ codeText(code) || "OFF" }}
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
td select:focus {
  outline: 2px solid #165db6;
  outline-offset: 1px;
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
