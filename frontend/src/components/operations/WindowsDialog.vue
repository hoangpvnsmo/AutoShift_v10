<script setup lang="ts">
import DateField from "../DateField.vue";
import { ref } from "vue";
import type { Index } from "../../types";
import { api } from "../../api";
import { state, notify } from "../../state";
import Modal from "../Modal.vue";

const props = defineProps<{ index: Index }>();
const emit = defineEmits(["close", "saved"]);

interface Row {
  month: string;
  opened: boolean;
  open_from: string;
  deadline: string;
  blocked: boolean;
}

function defaultWindow(month: string) {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5));
  return {
    open_from: `${year - 1}-12-01`,
    deadline:
      m === 1
        ? `${year - 1}-12-20`
        : `${year}-${String(m - 1).padStart(2, "0")}-20`,
  };
}

function item(month: string) {
  return props.index.months.find((m) => m.month === month);
}

const rows = ref<Row[]>(
  Array.from({ length: 12 }, (_, n) => {
    const month = `${state.year}-${String(n + 1).padStart(2, "0")}`;
    const existing = item(month);
    const blocked = !!(existing?.live || existing?.locked);
    const def = defaultWindow(month);
    const configured = Boolean(
      existing?.is_open || existing?.open_from || existing?.deadline,
    );
    return {
      month,
      blocked,
      opened: Boolean(existing?.is_open),
      open_from: configured ? (existing?.open_from ?? "") : def.open_from,
      deadline: configured ? (existing?.deadline ?? "") : def.deadline,
    };
  }),
);

const error = ref("");
const busy = ref(false);

function rowStatus(row: Row) {
  if (row.blocked) return { text: "Đã công bố", cls: "approved" };
  if (!row.opened) return { text: "Đóng", cls: "" };
  const today = props.index.today;
  if (row.open_from && today < row.open_from)
    return { text: "Chờ mở", cls: "queued" };
  if (row.deadline && today > row.deadline)
    return { text: "Hết hạn", cls: "" };
  return { text: "Đang mở", cls: "succeeded" };
}

function applyDefaults() {
  for (const row of rows.value) {
    if (row.blocked) continue;
    const def = defaultWindow(row.month);
    row.opened = true;
    row.open_from = def.open_from;
    row.deadline = def.deadline;
  }
  error.value = "";
}

async function save() {
  error.value = "";
  const editable = rows.value.filter((r) => !r.blocked);
  if (!editable.length) return emit("close");
  for (const row of editable) {
    if (row.open_from && row.deadline && row.open_from > row.deadline) {
      error.value = `Tháng ${row.month.slice(5)}/${row.month.slice(0, 4)}: Ngày mở phải trước hoặc bằng ngày đóng.`;
      return;
    }
  }
  busy.value = true;
  try {
    await api("/operations/windows", "PUT", {
      entries: editable.map((r) => ({
        month: r.month,
        opened: r.opened,
        open_from: r.open_from || null,
        deadline: r.deadline || null,
      })),
    });
    emit("saved");
    notify("Đã lưu thời hạn đăng ký.");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Modal :title="`Quản lý đăng ký · Năm ${state.year}`" wide @close="emit('close')">
    <form @submit.prevent="save">
      <div class="table-scroll windows-scroll">
        <table class="data-table windows-table">
          <thead>
            <tr>
              <th>Tháng</th>
              <th class="center">Mở</th>
              <th>Ngày mở</th>
              <th>Ngày đóng</th>
              <th>Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.month" :class="{ muted: row.blocked }">
              <td>
                <strong>Tháng {{ row.month.slice(5) }}/{{ row.month.slice(0, 4) }}</strong>
              </td>
              <td class="center">
                <input
                  type="checkbox"
                  v-model="row.opened"
                  :disabled="row.blocked || busy"
                  :aria-label="`Bật đăng ký tháng ${row.month.slice(5)}`"
                />
              </td>
              <td>
                <DateField
                  v-model="row.open_from"
                  :disabled="row.blocked || busy"
                />
              </td>
              <td>
                <DateField
                  v-model="row.deadline"
                  :disabled="row.blocked || busy"
                />
              </td>
              <td>
                <span class="badge" :class="rowStatus(row).cls">
                  {{ rowStatus(row).text }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="error" class="error-message">{{ error }}</div>
      <div class="dialog-footer">
        <button
          type="button"
          class="button"
          :disabled="busy"
          @click="applyDefaults"
        >
          Mặc định (01/12 – 20)
        </button>
        <div class="actions push-right">
          <button
            type="button"
            class="button"
            :disabled="busy"
            @click="emit('close')"
          >
            Hủy
          </button>
          <button type="submit" class="button primary" :disabled="busy">
            Lưu thay đổi
          </button>
        </div>
      </div>
    </form>
  </Modal>
</template>
<style scoped>
.windows-scroll {
  max-height: min(62dvh, 520px);
}
.windows-table td,
.windows-table th {
  padding: 6px 10px;
  vertical-align: middle;
}
.windows-table .center {
  text-align: center;
  width: 52px;
}
.windows-table :deep(.date-field) {
  min-width: 148px;
}
</style>
