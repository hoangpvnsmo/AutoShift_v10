<script setup lang="ts">
import { dayText } from "../dates";
import PhotoEditor from "../components/PhotoEditor.vue";
import DateField from "../components/DateField.vue";
import { computed, reactive, ref } from "vue";
import {
  Clock3,
  Download,
  GripVertical,
  Pencil,
  Search,
  Star,
  Trash2,
  UserRoundPlus,
} from "lucide-vue-next";
import { api, saveExcel } from "../api";
import { admin, fail, notify, roleLabels, state } from "../state";
import type { Person, PersonnelData } from "../types";
import Modal from "../components/Modal.vue";
import MonthPicker from "../components/MonthPicker.vue";
import { usePersonnel } from "../usePersonnel";
const { data } = usePersonnel();
const search = ref("");
const filter = ref("all");
const dialog = ref(false);
const exportDialog = ref(false);
const exportFiltered = ref(true);
const busy = ref(false);
const editing = ref<Person>();
const reuseId = ref(0);
const directory = computed(() => data.value?.directory ?? []);
const photoEditor = ref<InstanceType<typeof PhotoEditor>>();
const enlarged = ref<Person>();
const photoIds = computed(() => new Set(directory.value.filter(p => p.has_photo).map(p => p.id)));
const photoVersions = reactive<Record<number, number>>({});
function photoUrl(id: number) {
  return photoIds.value.has(id) ? `/api/employees/${id}/photo?v=${photoVersions[id] ?? 0}` : undefined;
}
function initials(name: string) {
  return name.trim().split(/\s+/).slice(-2).map(word => word[0]).join("").toUpperCase();
}
const available = computed(() => directory.value.filter(p => !p.in_year));
const nextId = computed(() => (directory.value.at(-1)?.id ?? 0) + 1);
const existingLogin = computed(() => !editing.value && !!reuseId.value &&
  data.value?.accounts.some(a => a.employee_id === reuseId.value));

function chooseIdentity() {
  const selected = available.value.find(p => p.id === reuseId.value);
  form.employee_id = selected?.id ?? nextId.value;
  form.name = selected?.name ?? "";
  login.access_email = "";
  login.role = "employee";
}

let originalStaffing = "";
let editingGeneration: number | undefined;
let editingPeriod: Pick<PersonnelData, "year" | "month"> | undefined;
const form = reactive({
  employee_id: 1,
  email: "",
  job_title: "",
  notify_all_swaps: false,
  name: "",
  role: "SHIFT",
  leader: false,
  can_night: true,
  can_morning: true,
  can_afternoon: true,
  admin_support: false,
  admin_holiday_support: false,
  effective_from: `${state.month}-01`,
});
const people = computed(
  () =>
    data.value?.people
      .filter(
        (p) =>
          (filter.value === "all" || p.role === filter.value) &&
          `${p.id} ${p.name} ${p.job_title || ""} ${p.email || ""}`
            .toLocaleLowerCase("vi")
            .includes(search.value.toLocaleLowerCase("vi")),
      ) || [],
);
const sorting = ref<{year:number; expected:number[]; order:number[]}>();
const exportColumns = computed(() => {
  const cols: {
    key: string;
    label: string;
    value: (p: Person) => string | number;
  }[] = [
    { key: "id", label: "ID", value: (p) => p.id },
    { key: "name", label: "Họ và tên", value: (p) => p.name },
    { key: "job_title", label: "Chức danh", value: (p) => p.job_title || "" },
    { key: "role", label: "Hình thức đi ca", value: (p) => roleLabels[p.role] || p.role },
    { key: "leader", label: "Phụ trách", value: (p) => (["INACTIVE", "OTHER"].includes(p.role) ? "" : p.leader ? "Có" : "") },
    { key: "can_night", label: "Ca đêm", value: (p) => (["INACTIVE", "OTHER"].includes(p.role) ? "" : p.can_night ? "Có" : "") },
    { key: "can_morning", label: "Ca ngày", value: (p) => (["INACTIVE", "OTHER"].includes(p.role) ? "" : p.can_morning ? "Có" : "") },
    { key: "can_afternoon", label: "Ca chiều", value: (p) => (["INACTIVE", "OTHER"].includes(p.role) ? "" : p.can_afternoon ? "Có" : "") },
    { key: "admin_support", label: "Hỗ trợ thường", value: (p) => (["INACTIVE", "OTHER"].includes(p.role) ? "" : p.admin_support ? "Có" : "") },
    { key: "admin_holiday_support", label: "Hỗ trợ lễ", value: (p) => (["INACTIVE", "OTHER"].includes(p.role) ? "" : p.admin_holiday_support ? "Có" : "") },
    { key: "starts_on", label: "Hiệu lực từ", value: (p) => dayText(p.starts_on) },
  ];
  if (admin.value) {
    const accountOf = (p: Person) => data.value?.accounts.find((a) => a.employee_id === p.id);
    const appRoles: Record<string, string> = { admin: "Quản lý", employee: "Nhân viên", viewer: "Chỉ xem" };
    cols.push(
      { key: "email", label: "Email nhận thông báo", value: (p) => p.email || "" },
      { key: "notify_all_swaps", label: "Nhận tất cả đổi ca", value: (p) => (p.notify_all_swaps ? "Có" : "") },
      { key: "access_email", label: "Email Zero Trust", value: (p) => accountOf(p)?.access_email || "" },
      {
        key: "account_role",
        label: "Quyền tài khoản",
        value: (p) => {
          const a = accountOf(p);
          return a ? (appRoles[a.role] || a.role) + (a.active ? "" : " (Khóa)") : "";
        },
      },
    );
  }
  return cols;
});
const selectedCols = ref<string[]>([
  "id",
  "name",
  "job_title",
  "role",
  "leader",
  "can_night",
  "can_morning",
  "can_afternoon",
  "starts_on",
]);
function openExport() {
  const valid = new Set(exportColumns.value.map((c) => c.key));
  selectedCols.value = selectedCols.value.filter((k) => valid.has(k));
  if (!selectedCols.value.length) selectedCols.value = ["id", "name", "job_title", "role"];
  exportFiltered.value = true;
  exportDialog.value = true;
}
async function runExport() {
  const cols = exportColumns.value.filter((c) => selectedCols.value.includes(c.key));
  if (!cols.length) return;
  const list = exportFiltered.value ? people.value : data.value?.people || [];
  busy.value = true;
  try {
    const { writePersonnel } = await import("../excel");
    const bytes = await writePersonnel(
      `Danh sách nhân sự · Tháng ${state.month.slice(5)}/${state.year} · ${list.length} người`,
      cols.map((c) => c.label),
      list.map((p) => cols.map((c) => c.value(p))),
    );
    saveExcel(bytes, `AutoShift-Nhan-su-${state.month}.xlsx`);
    exportDialog.value = false;
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
const names = computed(() => new Map(directory.value.map(p => [p.id,p.name])));
const dragged = ref<number>();
function startSorting() {
  const current = data.value;
  if (current?.order) sorting.value = {
    year:current.year, expected:current.order, order:[...current.order],
  };
}
function move(from:number | undefined, to:number) {
  const order = sorting.value?.order;
  if (!order || busy.value || from == null || to < 0 || to >= order.length || from === to) return;
  order.splice(to,0,...order.splice(from,1));
}
async function saveOrder() {
  if (!sorting.value || busy.value) return;
  const {year,expected,order} = sorting.value;
  busy.value = true;
  try {
    await api("/years/"+year+"/personnel-order","PUT",{expected,order});
    sorting.value = undefined;
    state.refresh++;
    notify("Đã lưu thứ tự nhân sự năm "+year);
  } catch(e) {
    fail(e);
    state.refresh++;
    sorting.value = undefined;
  } finally {
    busy.value = false;
  }
}

function staffingPayload() {
  return {
    effective_from: form.effective_from,
    role: form.role,
    leader: form.leader,
    can_night: form.can_night,
    can_morning: form.can_morning,
    can_afternoon: form.can_afternoon,
    admin_support: form.admin_support,
    admin_holiday_support: form.admin_holiday_support,
  };
}
const login = reactive({ access_email: "", role: "employee", active: 1 });
const linked = ref<PersonnelData["accounts"][number]>();
const self = computed(() => !!linked.value && linked.value.id === state.user?.id);

function accountChange() {
  const old = linked.value;
  if (!old) return login.access_email ? { ...login } : undefined;
  const { id, name, access_email, role, active } = old;
  if (login.access_email === access_email && login.role === role && login.active === active &&
      form.name === editing.value?.name) return undefined;
  return { ...login, expected: { id, name, access_email, role, active } };
}

function edit(person?: Person) {
  linked.value = person ? data.value?.accounts.find(a => a.employee_id === person.id) : undefined;
  Object.assign(login, {
    access_email: linked.value?.access_email ?? "",
    role: linked.value?.role ?? "employee",
    active: linked.value?.active ?? 1,
  });
  editing.value = person;
  reuseId.value=0;
  Object.assign(form, {
    employee_id: person?.id || nextId.value,
    name: person?.name || "",
    email: person?.email || "",
    job_title: person?.job_title || "",
    notify_all_swaps: !!person?.notify_all_swaps,
    role: person?.role || "INACTIVE",
    leader: !!person?.leader,
    can_night: person && !person.standalone ? !!person.can_night : true,
    can_morning: person && !person.standalone ? !!person.can_morning : true,
    can_afternoon: person && !person.standalone ? !!person.can_afternoon : true,
    admin_support: !!person?.admin_support,
    admin_holiday_support: !!person?.admin_holiday_support,
    effective_from: `${state.month}-01`,
  });
  originalStaffing = JSON.stringify(staffingPayload());
  editingGeneration = data.value?.generation;
  editingPeriod = data.value ? { year: data.value.year, month: data.value.month } : undefined;
  dialog.value = true;
}
async function savePerson() {
  busy.value = true;
  try {
    if (!data.value || editingPeriod?.year !== state.year || editingPeriod.month !== state.month)
      throw new Error("Năm hoặc tháng đã thay đổi. Hãy mở lại hồ sơ.");
    const account = accountChange();
    const photo = photoEditor.value?.encodePhoto();
    if (editing.value) {
      const revision = editing.value.profile_revision;

      if (
        typeof revision !== "number" ||
        typeof editingGeneration !== "number"
      ) {
        throw new Error("Vui lòng tải lại hồ sơ nhân sự.");
      }

      const staffing = staffingPayload();

      const staffingChanged = JSON.stringify(staffing) !== originalStaffing;

      const saved = await api<{
        profile: boolean;
        schedule: "pending" | "applied" | "unchanged";
      }>(`/years/${state.year}/personnel/${editing.value.id}`, "PATCH", {
        generation: editingGeneration,
        photo,
        account,
        profile: {
          name: form.name,
          email: form.email,
          job_title: form.job_title,
          notify_all_swaps: form.notify_all_swaps,
          profile_revision: revision,
        },
        staffing: staffingChanged ? staffing : null,
      });

      if (photo) photoVersions[editing.value.id] = state.refresh + 1;
      dialog.value = false;
      state.refresh++;

      notify(
        saved.schedule === "pending"
          ? "Thay đổi quyền đi ca đang chờ Replan."
          : saved.schedule === "applied"
            ? "Đã cập nhật quyền đi ca."
            : saved.profile
              ? "Đã cập nhật hồ sơ. Không cần Replan."
              : photo !== undefined ? "Đã cập nhật ảnh đại diện."
              : account ? "Đã lưu tài khoản ứng dụng." : "Không có thay đổi.",
      );

      return;
    }

    if (
      !editing.value &&
      (data.value?.people.some((p) => p.id === form.employee_id) ||
        data.value?.pending.some(
          (p) => p.person.employee_id === form.employee_id,
        ))
    )
      throw new Error("ID đã tồn tại hoặc đang chờ Replan. Hãy chọn ID khác.");
    const saved = await api<{
      profile: boolean;
      schedule: "pending" | "applied" | "unchanged";
    }>(`/years/${state.year}/personnel`, "POST", { ...form, reuse: !!reuseId.value, account, photo });
    dialog.value = false;
    state.refresh++;
    notify(
      saved.schedule === "pending"
        ? (saved.profile && editing.value ? "Đã lưu hồ sơ. " : "") +
            "Thay đổi xếp lịch đang chờ Replan."
        : saved.schedule === "applied"
          ? "Đã cập nhật danh sách điều độ viên."
          : saved.profile
            ? "Đã cập nhật hồ sơ. Không cần Replan."
            : "Không có thay đổi.",
    );
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
async function remove(id: number) {
  try {
    await api(`/personnel-changes/${id}`, "DELETE");
    state.refresh++;
    notify("Đã hủy thay đổi chờ áp dụng.");
  } catch (e) {
    fail(e);
  }
}
</script>
<template>
  <section class="page">
    <div class="panel">
      <div class="panel-toolbar">
        <MonthPicker />
        <div class="search-field">
          <Search :size="16" /><input
            v-model="search"
            placeholder="Tên, ID, chức danh…"
            aria-label="Tìm nhân sự"
          />
        </div>
        <select v-model="filter" aria-label="Lọc hình thức đi ca">
          <option value="all">Tất cả hình thức</option>
          <option v-for="(label, role) in roleLabels" :key="role" :value="role">
            {{ label }}
          </option></select
        ><span class="muted push-right">{{ people.length }} người</span>
        <button class="button" :disabled="!data?.people.length" @click="openExport">
          <Download :size="15" />Xuất Excel
        </button>
        <div v-if="admin" class="actions">
          <button class="button" :disabled="(data?.order?.length ?? 0) < 2" @click="startSorting">
            <GripVertical :size="15" />Sắp xếp
          </button>
          <button class="button primary" @click="edit()">
            <UserRoundPlus :size="16" />Thêm nhân sự
          </button>
        </div>
      </div>
      <div class="table-scroll">
        <table class="data-table personnel-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Họ và tên</th>
              <th>Chức danh</th>
              <th>Hình thức đi ca</th>
              <th>Phụ trách</th>
              <th>Ca đêm</th>
              <th>Ca ngày</th>
              <th>Ca chiều</th>
              <th>Hỗ trợ thường</th>
              <th>Hỗ trợ lễ</th>
              <th>Hiệu lực từ</th>
              <th v-if="admin">Email nhận thông báo</th>
              <th v-if="admin" title="Nhận thông báo mọi lần đổi ca chính thức">
                Nhận tất cả
              </th>
              <th v-if="admin"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="person in people" :key="person.id">
              <td>{{ person.id }}</td>
              <td>
                <div class="person-name">
                  <button v-if="photoUrl(person.id)" class="avatar" :aria-label="'Xem ảnh ' + person.name"
                    @click="enlarged = person">
                    <img :src="photoUrl(person.id)" alt="" loading="lazy" />
                  </button>
                  <span v-else class="avatar" aria-hidden="true">{{ initials(person.name) }}</span>
                  <strong>{{ person.name }}</strong>
                </div>
              </td>
              <td>{{ person.job_title || "—" }}</td>
              <td>
                <span
                  class="badge"
                  :class="person.role === 'SHIFT' ? 'planned' : 'neutral'"
                  >{{ roleLabels[person.role] }}</span
                >
              </td>
              <td v-if="['INACTIVE', 'OTHER'].includes(person.role)" colspan="6" class="muted">
                —
              </td>
              <template v-else>
                <td>
                  <Star
                    v-if="person.leader"
                    :size="15"
                    class="leader-star"
                    fill="currentColor"
                  /><span v-else class="muted">—</span>
                </td>
                <td>
                  <span
                    :class="person.can_night ? 'permission-yes' : 'muted'"
                    >{{ person.can_night ? "Có" : "—" }}</span
                  >
                </td>
                <td>
                  <span
                    :class="person.can_morning ? 'permission-yes' : 'muted'"
                    >{{ person.can_morning ? "Có" : "—" }}</span
                  >
                </td>
                <td>
                  <span
                    :class="person.can_afternoon ? 'permission-yes' : 'muted'"
                    >{{ person.can_afternoon ? "Có" : "—" }}</span
                  >
                </td>
                <td>{{ person.admin_support ? "Có" : "—" }}</td>
                <td>{{ person.admin_holiday_support ? "Có" : "—" }}</td>
              </template>
              <td>{{ dayText(person.starts_on) || "—" }}</td>
              <td v-if="admin">{{ person.email || "—" }}</td>
              <td v-if="admin">{{ person.notify_all_swaps ? "Có" : "—" }}</td>
              <td v-if="admin">
                <button
                  class="icon-button"
                  :aria-label="`Sửa ${person.name}`"
                  @click="edit(person)"
                >
                  <Pencil :size="15" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <footer class="panel-footer">
        Chức danh và hình thức đi ca được quản lý độc lập. Người không tham gia
        đi ca vẫn có thể nhận thông báo.
      </footer>
    </div>
    <div v-if="data?.pending.length" class="panel">
      <div class="panel-toolbar">
        <Clock3 :size="17" />
        <h2>Thay đổi chờ lập lại kế hoạch</h2>
        <span class="badge draft">{{ data.pending.length }}</span>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Họ và tên</th>
              <th>Hình thức đi ca mới</th>
              <th>Ngày hiệu lực</th>
              <th>Trạng thái</th>
              <th v-if="admin"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="change in data.pending" :key="change.id">
              <td>
                {{ change.person.name }} · #{{ change.person.employee_id }}
              </td>
              <td>{{ roleLabels[change.person.role] }}</td>
              <td>{{ dayText(change.effective_from) }}</td>
              <td>Chờ Replan</td>
              <td v-if="admin">
                <button
                  class="button small danger subtle"
                  @click="remove(change.id)"
                >
                  Hủy thay đổi
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    <Modal v-if="enlarged" :title="enlarged.name" @close="enlarged = undefined">
      <img class="portrait" :src="photoUrl(enlarged.id)" :alt="enlarged.name" />
    </Modal>
    <Modal
      v-if="dialog"
      :title="`${editing ? 'Cập nhật' : 'Thêm'} nhân sự`"
      @close="!busy && (dialog = false)"
      ><form class="person-editor" @submit.prevent="savePerson">
        <strong>Thông tin cá nhân</strong>
        <PhotoEditor ref="photoEditor" :key="form.employee_id" :busy="busy" :src="photoUrl(form.employee_id)" />
        <div class="form-grid">
          <label v-if="!editing && available.length">Nhân sự
            <select v-model="reuseId" @change="chooseIdentity">
              <option :value="0">Người mới</option>
              <option v-for="p in available" :key="p.id" :value="p.id">{{p.name}} · #{{p.id}}</option>
            </select>
          </label>
          <label
            >ID nhân sự<input
              v-model.number="form.employee_id"
              readonly
              type="number"
              min="1"
              required /></label
          ><label
            >Họ và tên<input
              v-model="form.name" :readonly="!!reuseId"
              required
              maxlength="120" /></label
          ><label
            >Chức danh<input
              v-model.trim="form.job_title"
              maxlength="120"
              placeholder="Ví dụ Trưởng phòng" /></label
          ><label
            >Email nhận thông báo đổi ca<input
              v-model.trim="form.email"
              type="email"
              :required="form.notify_all_swaps"
              maxlength="254"
              :placeholder="
                form.notify_all_swaps ? 'Bắt buộc' : 'Không bắt buộc'
              "
          /></label>
        </div>
        <label class="checkbox-line"
          ><input type="checkbox" v-model="form.notify_all_swaps" />Nhận thông
          báo tất cả lần đổi ca chính thức</label
        >
        <p class="form-hint">
          ID và họ tên dùng chung mọi năm. Chức danh và email thông báo áp dụng cho năm {{ state.year }}. Chức danh không thay đổi quyền
          đăng nhập hay quyền phụ trách ca. Gửi email khi quản lý bật thông báo
          trong Cấu hình.
        </p>
        <strong>Tài khoản ứng dụng</strong>
        <p v-if="existingLogin" class="form-hint">Giữ nguyên tài khoản đã liên kết.</p>
        <div v-else class="form-grid">
          <label>Email đăng nhập Zero Trust
            <input v-model.trim="login.access_email" type="email" maxlength="254"
              :required="!!linked" :readonly="self" placeholder="Để trống nếu chưa cấp" />
          </label>
          <label>Quyền ứng dụng
            <select v-model="login.role" :disabled="self || !login.access_email">
              <option value="employee">Nhân viên</option>
              <option value="viewer">Chỉ xem</option>
              <option value="admin">Quản lý</option>
            </select>
          </label>
          <label v-if="linked">Trạng thái tài khoản
            <select v-model="login.active" :disabled="self">
              <option :value="1">Hoạt động</option>
              <option :value="0">Đã khóa</option>
            </select>
          </label>
        </div>
        <p class="form-hint">Tài khoản dùng chung cho mọi năm. Email đăng nhập độc lập với email nhận thông báo.</p>
        <strong>Thông tin xếp lịch</strong>
        <div class="form-grid">
          <label
            >Hình thức đi ca<select v-model="form.role">
              <option
                v-for="(label, role) in roleLabels"
                :key="role"
                :value="role"
              >
                {{ label }}
              </option>
            </select></label
          ><label
            v-if="form.role !== 'INACTIVE' || editing"
            >Hiệu lực từ<DateField
              v-model="form.effective_from"
              required
            /><span class="form-hint"
              >Từ ngày đầu tháng, chỉ áp dụng cho thông tin xếp lịch.</span
            ></label
          >
        </div>
        <div v-if="['SHIFT', 'ADMIN'].includes(form.role)" class="permission-grid">
          <label class="checkbox-line"
            ><input v-model="form.leader" type="checkbox" />Người phụ
            trách</label
          ><label class="checkbox-line"
            ><input v-model="form.can_night" type="checkbox" />Đi ca đêm</label
          ><label class="checkbox-line"
            ><input v-model="form.can_morning" type="checkbox" />Đi ca
            ngày</label
          ><label class="checkbox-line"
            ><input v-model="form.can_afternoon" type="checkbox" />Đi ca
            chiều</label
          ><label v-if="form.role === 'ADMIN'" class="checkbox-line"
            ><input v-model="form.admin_support" type="checkbox" />Hỗ trợ ngày
            thường</label
          ><label v-if="form.role === 'ADMIN'" class="checkbox-line"
            ><input v-model="form.admin_holiday_support" type="checkbox" />Hỗ
            trợ ngày lễ</label
          >
        </div>
        <div
          v-if="['INACTIVE', 'OTHER'].includes(form.role) && (!editing || editing.standalone)"
          class="inline-note"
        >
          Chỉ lưu hồ sơ nhân sự. Người này không tham gia lập lịch và không cần
          Replan.
        </div>
        <div v-else class="inline-note">
          Hồ sơ được lưu ngay. Khi đã có kế hoạch năm, thay đổi hình thức hoặc
          quyền đi ca sẽ chờ Replan.
        </div>

        <div class="dialog-footer">
          <button type="button" class="button" :disabled="busy" @click="dialog = false">
            Hủy</button
          ><button class="button primary" :disabled="busy">Lưu thay đổi</button>
        </div>
      </form></Modal
    >

    <Modal v-if="sorting" :title="'Sắp xếp nhân sự · '+sorting.year" @close="!busy && (sorting = undefined)">
      <p class="order-help">Kéo thả hoặc dùng mũi tên để đổi thứ tự cho cả năm. Lịch trực giữ nguyên.</p>
      <ol class="order-list">
        <li v-for="(id,i) in sorting.order" :key="id" :draggable="!busy"
          @dragstart="dragged=i; $event.dataTransfer?.setData('text/plain', String(id))"
          @dragend="dragged=undefined" @dragover.prevent @drop.prevent="move(dragged,i); dragged=undefined">
          <GripVertical :size="16" /><span>{{ names.get(id) }} · #{{id}}</span>
          <button class="icon-button" :aria-label="'Đưa lên '+names.get(id)" :disabled="busy || !i" @click="move(i,i-1)">↑</button>
          <button class="icon-button" :aria-label="'Đưa xuống '+names.get(id)" :disabled="busy || i===sorting.order.length-1" @click="move(i,i+1)">↓</button>
        </li>
      </ol>
      <div class="dialog-footer">
        <button class="button" :disabled="busy" @click="sorting=undefined">Hủy</button>
        <button class="button primary" :disabled="busy" @click="saveOrder">Lưu thứ tự</button>
      </div>
    </Modal>

    <Modal v-if="exportDialog" title="Xuất Excel nhân sự" @close="exportDialog = false">
      <div class="export-dialog">
        <div v-if="people.length !== data?.people.length" class="export-scope">
          <label class="checkbox-line">
            <input v-model="exportFiltered" type="radio" :value="true" />
            <span>Theo bộ lọc hiện tại ({{ people.length }} người)</span>
          </label>
          <label class="checkbox-line">
            <input v-model="exportFiltered" type="radio" :value="false" />
            <span>Toàn bộ danh sách ({{ data?.people.length }} người)</span>
          </label>
        </div>
        <div class="export-head">
          <span>Chọn cột cần xuất ({{ selectedCols.length }}/{{ exportColumns.length }})</span>
          <div class="export-quick">
            <button
              type="button"
              class="button small"
              @click="selectedCols = exportColumns.map((c) => c.key)"
            >
              Chọn hết
            </button>
            <button type="button" class="button small" @click="selectedCols = ['id', 'name']">
              Bỏ chọn
            </button>
          </div>
        </div>
        <div class="export-cols">
          <label v-for="col in exportColumns" :key="col.key" class="checkbox-line">
            <input v-model="selectedCols" type="checkbox" :value="col.key" />
            <span>{{ col.label }}</span>
          </label>
        </div>
        <div class="dialog-footer">
          <button type="button" class="button" @click="exportDialog = false">Hủy</button>
          <button
            type="button"
            class="button primary"
            :disabled="busy || !selectedCols.length || (exportFiltered ? !people.length : !data?.people.length)"
            @click="runExport"
          >
            <Download :size="15" />Xuất tệp
          </button>
        </div>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.person-name { display:flex; align-items:center; gap:9px; }
.avatar {
  display:grid; place-items:center; width:32px; height:32px; flex:none; border-radius:50%;
  overflow:hidden; padding:0; border:0; background:var(--primary-soft); color:var(--primary);
  font-size:12px; font-weight:600;
}
button.avatar { cursor:zoom-in; }
.avatar img { width:100%; height:100%; object-fit:cover; }
.portrait { display:block; width:min(100%,256px); margin:auto; border-radius:8px; }
.order-help,.order-list { padding: 0 16px; }
.order-list { max-height: 55vh; overflow: auto; }
.order-list li { display:flex; align-items:center; gap:8px; padding:5px; border-bottom:1px solid var(--line); cursor:grab; }
.order-list li:hover { background:var(--primary-soft); }
.order-list span { flex:1; }
.person-editor label {
  margin: 8px 0;
}
.person-editor input[readonly] {
  background: var(--primary-soft);
}
.export-dialog {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.export-scope {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 20px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line);
}
.export-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-weight: 600;
  font-size: 0.9rem;
}
.export-quick {
  display: flex;
  gap: 6px;
}
.export-cols {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
}
.export-dialog .checkbox-line {
  margin: 0;
  font-size: 0.9rem;
  cursor: pointer;
}
</style>
