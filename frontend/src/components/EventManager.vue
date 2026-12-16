<script setup lang="ts">
import { computed, ref, reactive } from "vue";
import { api } from "../api";
import { codeText, notify, state } from "../state";
import {
  bounds,
  span,
  scopeLabel,
  suggestions,
  personLabel,
  dateLabel,
  type Tracking,
  type Activity,
} from "../work-events";
import Modal from "./Modal.vue";
const props = defineProps<{ data: Tracking }>();
const emit = defineEmits<{ close: []; updated: [data: Tracking] }>();
const selected = ref<string[]>([]),
  mode = ref(""),
  search = ref(""),
  year = ref(""),
  busy = ref(false),
  error = ref("");
const form = reactive({
  name: "",
  code: "CT",
  abroad: false as boolean | null,
  start: "",
  end: "",
  parts: [] as number[],
  date: "",
});
const participants = ref<Record<string, { start: string; end: string }>>({});
const names = computed(() => new Map(props.data.people.map((p) => [p.key, personLabel(p)])));
const sources = { manual: "Thủ công", official: "Lịch chính thức", mixed: "Kết hợp" };
const years = computed(() =>
  [
    ...new Set(
      props.data.events.flatMap((e) => e.members.flatMap((m) => [m.start.slice(0, 4), m.end.slice(0, 4)])),
    ),
  ]
    .sort()
    .reverse(),
);
const list = computed(() =>
  props.data.events.filter(
    (e) =>
      (!year.value ||
        e.members.some((m) => m.start.slice(0, 4) <= year.value && m.end.slice(0, 4) >= year.value)) &&
      e.name.toLowerCase().includes(search.value.toLowerCase()),
  ),
);
const pairs = computed(() => suggestions(list.value));
const chosen = computed(() => props.data.events.filter((e) => selected.value.includes(e.id)));
const current = computed(() => chosen.value[0]);
const repeated = computed(
  () =>
    current.value &&
    new Set(current.value.members.map((m) => m.person)).size !== current.value.members.length,
);
const manual = computed(
  () =>
    mode.value === "add" || (mode.value === "edit" && current.value?.source === "manual" && !repeated.value),
);
const titles: Record<string, string> = {
  add: "Thêm sự kiện",
  edit: "Sửa sự kiện",
  split: "Tách sự kiện",
  merge: "Gộp sự kiện",
  delete: "Xóa sự kiện",
  undo: "Hoàn tác thay đổi gần nhất",
};
function open(action: string, event?: Activity) {
  error.value = "";
  if (event) selected.value = [event.id];
  if (action === "add" || action === "undo") selected.value = [];
  const e = current.value;
  const [start, end] = e
    ? [e.start || bounds(e)[0], e.end || bounds(e)[1]]
    : [state.today || state.year + "-01-01", state.today || state.year + "-01-01"];
  Object.assign(form, {
    name: e?.name || "",
    code: e?.code || "CT",
    abroad: e ? e.abroad : false,
    start,
    end,
    parts: [],
    date: "",
  });
  participants.value = {};
  if (e)
    for (const m of e.members)
      participants.value[m.person] = {
        start: m.start === start ? "" : m.start,
        end: m.end === end ? "" : m.end,
      };
  mode.value = action;
}
function toggle(k: string) {
  if (participants.value[k]) delete participants.value[k];
  else participants.value[k] = { start: "", end: "" };
}
async function save() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await api("/work-events", "POST", {
      revision: props.data.revision,
      action: mode.value,
      ids: selected.value,
      ...form,
      members: !manual.value
        ? undefined
        : Object.entries(participants.value).map(([person, v]) => ({ person, ...v })),
    });
    mode.value = "";
    selected.value = [];
    year.value = search.value = "";
    emit("updated", await api<Tracking>("/work-events"));
    notify("Đã cập nhật thống kê CT – ĐT.");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
function close() {
  if (busy.value) return;
  if (mode.value) {
    mode.value = "";
    error.value = "";
  } else emit("close");
}
</script>
<template>
  <Modal :title="titles[mode] || 'Quản lý sự kiện'" wide @close="close">
    <template v-if="!mode">
      <div class="panel-toolbar">
        <button class="button primary" @click="open('add')">+ Thêm sự kiện</button>
        <select v-model="year" aria-label="Năm sự kiện" @change="selected = []">
          <option value="">Tất cả năm</option>
          <option v-for="y in years">{{ y }}</option>
        </select>
        <input v-model="search" placeholder="Tìm sự kiện" @input="selected = []" />
        <button class="button push-right" :disabled="!data.canUndo || busy" @click="open('undo')">
          Hoàn tác
        </button>
        <button class="button primary" :disabled="selected.length < 2 || busy" @click="open('merge')">
          Gộp sự kiện ({{ selected.length }})
        </button>
      </div>
      <div v-if="pairs.length" class="inline-note">
        {{ pairs.length }} cặp có thể cùng sự kiện.
        <button
          class="button small"
          v-for="(pair, i) in pairs.slice(0, 5)"
          @click="selected = pair.map((e) => e.id)"
          :title="pair.map((e) => e.name).join(' / ')"
        >
          Chọn cặp {{ i + 1 }}
        </button>
      </div>
      <div class="table-scroll records">
        <table class="data-table">
          <thead>
            <tr>
              <th>Chọn</th>
              <th>Thời gian</th>
              <th>Nội dung</th>
              <th>Phạm vi</th>
              <th>Nguồn</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="e in list" :key="e.id">
              <td><input type="checkbox" v-model="selected" :value="e.id" :aria-label="e.name" /></td>
              <td>{{ span(e) }}</td>
              <td class="description">
                {{ codeText(e.code) }} · {{ e.name }}
                <details>
                  <summary>{{ new Set(e.members.map((m) => m.person)).size }} người</summary>
                  <div v-for="m in e.members">
                    {{ names.get(m.person) || m.person }} · {{ dateLabel(m.start) }} – {{ dateLabel(m.end) }}
                  </div>
                </details>
              </td>
              <td>{{ scopeLabel(e.abroad) }}</td>
              <td>{{ sources[e.source] }}</td>
              <td>
                <button class="button small" @click="open('edit', e)">Sửa</button>
                <button
                  class="button small"
                  v-if="e.members.length > 1 || bounds(e)[0] !== bounds(e)[1]"
                  @click="open('split', e)"
                >
                  Tách
                </button>
                <button class="button small danger" v-if="e.source === 'manual'" @click="open('delete', e)">
                  Xóa
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="!list.length" class="empty-inline">Chưa có sự kiện.</div>
    </template>
    <form v-else class="activity-form" @submit.prevent="save">
      <p v-if="mode === 'undo'">
        Hoàn tác thao tác quản lý sự kiện gần nhất của toàn hệ thống? Lịch ca được giữ nguyên.
      </p>
      <p v-if="mode === 'delete'">Xóa sự kiện thủ công “{{ current.name }}”?</p>
      <template v-if="['add', 'edit', 'merge'].includes(mode)">
        <label>Tên sự kiện<input required v-model.trim="form.name" maxlength="300" /></label>
        <div v-if="mode === 'merge'" class="inline-note">
          <div v-for="e in chosen">
            {{ span(e) }} · {{ codeText(e.code) }} · {{ scopeLabel(e.abroad) }} · {{ e.name }}
          </div>
        </div>
        <div v-else class="form-grid">
          <label
            >Loại hoạt động<select v-model="form.code">
              <option value="CT">Công tác</option>
              <option value="DT">Đào tạo</option>
            </select></label
          >
          <label class="checkbox-line"
            ><input type="checkbox" v-model="form.abroad" />Nước ngoài
            <small v-if="form.abroad === null">(Chưa phân loại)</small></label
          >
        </div>
        <template v-if="manual">
          <div class="form-grid">
            <label>Từ ngày<input required type="date" v-model="form.start" /></label>
            <label>Đến ngày<input required type="date" :min="form.start" v-model="form.end" /></label>
          </div>
          <p class="form-hint">Chọn thành viên. Để trống ngày riêng để dùng thời gian của sự kiện.</p>
          <div class="members">
            <div class="member" v-for="p in data.people" :key="p.key">
              <label class="checkbox-line"
                ><input type="checkbox" :checked="!!participants[p.key]" @change="toggle(p.key)" />{{
                  personLabel(p)
                }}
                {{ p.title }}</label
              >
              <template v-if="participants[p.key]">
                <input
                  type="date"
                  :aria-label="'Từ ngày ' + p.name"
                  :min="form.start"
                  :max="form.end"
                  v-model="participants[p.key].start"
                />
                <input
                  type="date"
                  :aria-label="'Đến ngày ' + p.name"
                  :min="participants[p.key].start || form.start"
                  :max="form.end"
                  v-model="participants[p.key].end"
                />
              </template>
            </div>
          </div>
        </template>
        <p v-else-if="mode === 'edit'" class="form-hint">
          Chỉ sửa tên, loại và phạm vi thống kê. Tách sự kiện nếu cần xử lý riêng từng khoảng ngày.
        </p>
      </template>
      <template v-if="mode === 'split'">
        <p>{{ current.name }} · {{ span(current) }}</p>
        <label
          >Ngày đầu đợt thứ hai<input
            type="date"
            v-model="form.date"
            :min="form.start"
            :max="form.end"
            @input="form.parts = []"
        /></label>
        <p class="form-hint">Hoặc chọn các thành viên cần tách riêng.</p>
        <div class="members">
          <label class="checkbox-line" v-for="(m, i) in current.members"
            ><input type="checkbox" :value="i" v-model="form.parts" @change="form.date = ''" />{{
              names.get(m.person)
            }}
            · {{ dateLabel(m.start) }} – {{ dateLabel(m.end) }}</label
          >
        </div>
      </template>
      <div class="dialog-footer">
        <button type="button" class="button" @click="close">Hủy</button>
        <button class="button primary" :disabled="busy">
          {{ manual || mode === "edit" ? "Lưu sự kiện" : titles[mode] }}
        </button>
      </div>
    </form>
    <div v-if="error" class="error-message">{{ error }}</div>
  </Modal>
</template>
<style scoped>
.records {
  max-height: 55vh;
}
.records .description {
  white-space: normal;
  min-width: 180px;
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
  color: var(--primary);
  margin-top: 5px;
}
.activity-form {
  max-width: 740px;
  margin: auto;
  display: grid;
  gap: 14px;
}
:global(dialog.wide:has(.activity-form)) {
  width: min(820px, calc(100vw - 28px));
}
.activity-form label,
.activity-form p,
.activity-form .dialog-footer {
  margin: 0;
}
.activity-form .checkbox-line input {
  width: 15px;
}
.activity-form .form-grid .checkbox-line {
  align-self: end;
  min-height: 36px;
}
.members .checkbox-line {
  min-height: 26px;
}
@media (max-width: 600px) {
  .activity-form .form-grid {
    grid-template-columns: 1fr;
    gap: 8px;
  }
  .member input[type="date"] {
    width: 45%;
  }
}
.members {
  max-height: 31vh;
  overflow: auto;
}
.member {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  border-bottom: 1px solid var(--line);
  padding: 7px;
}
.member label {
  flex: 1;
  min-width: 190px;
}
button + button {
  margin-left: 5px;
}
</style>
