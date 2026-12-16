<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import {
  Clock3,
  Pencil,
  Search,
  Star,
  Trash2,
  UserRoundPlus,
} from "lucide-vue-next";
import { api } from "../api";
import { admin, fail, notify, roleLabels, state } from "../state";
import type { Person, PersonnelData } from "../types";
import Modal from "../components/Modal.vue";
import MonthPicker from "../components/MonthPicker.vue";
import { usePersonnel } from "../usePersonnel";
const { data } = usePersonnel();
const search = ref("");
const filter = ref("all");
const dialog = ref(false);
const busy = ref(false);
const editing = ref<Person>();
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
      )
      .sort((a, b) => a.id - b.id) || [],
);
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
  const nextId =
    Math.max(
      0,
      ...(data.value?.people.map((p) => p.id) || []),
      ...(data.value?.pending.map((p) => p.person.employee_id) || []),
    ) + 1;
  Object.assign(form, {
    employee_id: person?.id || nextId,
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

      dialog.value = false;
      state.refresh++;

      notify(
        saved.schedule === "pending"
          ? "Thay đổi quyền đi ca đang chờ Replan."
          : saved.schedule === "applied"
            ? "Đã cập nhật quyền đi ca."
            : saved.profile
              ? "Đã cập nhật hồ sơ. Không cần Replan."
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
    }>(`/years/${state.year}/personnel`, "POST", { ...form, account });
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
        <div v-if="admin" class="actions">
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
                <strong>{{ person.name }}</strong>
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
              <td>{{ person.starts_on || "—" }}</td>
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
              <td>{{ change.effective_from }}</td>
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
    <Modal
      v-if="dialog"
      :title="`${editing ? 'Cập nhật' : 'Thêm'} nhân sự`"
      @close="dialog = false"
      ><form class="person-editor" @submit.prevent="savePerson">
        <strong>Thông tin cá nhân</strong>
        <div class="form-grid">
          <label
            >ID nhân sự<input
              v-model.number="form.employee_id"
              :readonly="!!editing"
              type="number"
              min="1"
              required /></label
          ><label
            >Họ và tên<input
              v-model="form.name"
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
          Hồ sơ áp dụng cho năm {{ state.year }}. Chức danh không thay đổi quyền
          đăng nhập hay quyền phụ trách ca. Gửi email khi quản lý bật thông báo
          trong Cấu hình.
        </p>
        <strong>Tài khoản ứng dụng</strong>
        <div class="form-grid">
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
            >Hiệu lực từ<input
              v-model="form.effective_from"
              type="date"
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
          <button type="button" class="button" @click="dialog = false">
            Hủy</button
          ><button class="button primary" :disabled="busy">Lưu thay đổi</button>
        </div>
      </form></Modal
    >

  </section>
</template>

<style scoped>
.person-editor label {
  margin: 8px 0;
}
.person-editor input[readonly] {
  background: var(--primary-soft);
}
</style>
