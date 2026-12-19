<script setup lang="ts">
import { reactive, ref } from "vue";
import { Pencil, ShieldCheck } from "lucide-vue-next";
import { api } from "../api";
import { fail, notify, state } from "../state";
import type { PersonnelData } from "../types";
import { usePersonnel } from "../usePersonnel";
import Modal from "./Modal.vue";

const { data, load } = usePersonnel();
const busy = ref(false);
const dialog = ref(false);
const editingAccount = ref<{
  id: number;
  name: string;
  access_email: string;
  role: string;
  active: number;
} | null>(null);

const accountActive = ref(1);

function openAccount(user?: PersonnelData["accounts"][number]) {
  if (user && !user.access_email) {
    notify("Vui lòng tải lại danh sách tài khoản.", true);
    return;
  }

  editingAccount.value = user
    ? {
        id: user.id,
        name: user.name,
        access_email: user.access_email!,
        role: user.role,
        active: user.active,
      }
    : null;

  Object.assign(account, {
    name: user?.name ?? "",
    access_email: user?.access_email ?? "",
    role: user?.role ?? "viewer",
  });

  accountActive.value = user?.active ?? 1;
  dialog.value = true;
}
const account = reactive({
  access_email: "",
  name: "",
  role: "viewer",
});

async function saveAccount() {
  busy.value = true;

  try {
    if (editingAccount.value) {
      const { id, ...expected } = editingAccount.value;

      await api(`/accounts/${id}`, "PATCH", {
        name: account.name,
        access_email: account.access_email,
        active: accountActive.value,
        ...(account.role !== "employee" ? { role: account.role } : {}),
        expected,
      });

      notify("Đã cập nhật tài khoản.");
    } else {
      if (data.value?.year !== state.year) {
        throw new Error("Vui lòng tải lại danh sách nhân sự.");
      }

      await api("/accounts", "POST", {
        ...account,
        year: state.year,
      });

      notify("Đã tạo tài khoản.");
    }

    dialog.value = false;
    await load();
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div v-if="data" class="panel">
    <div class="panel-toolbar">
      <h2>Tài khoản độc lập</h2>
      <button class="button push-right" @click="openAccount()">
        <ShieldCheck :size="16" />Tạo tài khoản
      </button>
    </div>
    <div class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th>Họ tên</th>
            <th>Email Zero Trust</th>
            <th>Quyền ứng dụng</th>
            <th>Trạng thái</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="user in data.accounts.filter(a => a.employee_id == null)" :key="user.id">
            <td>{{ user.name }}</td>
            <td>{{ user.access_email || "—" }}</td>
            <td>
              {{
                {
                  admin: "Quản lý",
                  employee: "Nhân viên",
                  viewer: "Chỉ xem",
                }[user.role]
              }}
            </td>
            <td>
              {{ user.active ? "Hoạt động" : "Đã khóa" }}
            </td>
            <td>
              <button
                class="icon-button"
                :aria-label="`Sửa tài khoản ${user.name}`"
                @click="openAccount(user)"
              >
                <Pencil :size="15" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
  <Modal
    v-if="dialog"
    :title="editingAccount ? 'Cập nhật tài khoản' : 'Tạo tài khoản ứng dụng'"
    @close="dialog = false"
  >
    <form @submit.prevent="saveAccount">
      <div class="form-grid">
        <label>
          Họ tên
          <input v-model="account.name" required maxlength="120" />
        </label>

        <label>
          Quyền ứng dụng
          <select v-model="account.role" :disabled="!!editingAccount && (editingAccount.id === state.user?.id || editingAccount.role === 'employee')">
            <option v-if="editingAccount && account.role === 'employee'" value="employee">Nhân viên</option>
            <option value="viewer">Chỉ xem</option>
            <option value="admin">Quản lý</option>
          </select>
        </label>

        <label>
          Email đăng nhập Zero Trust
          <input
            v-model.trim="account.access_email"
            type="email"
            maxlength="254"
            :readonly="
              !!editingAccount && editingAccount.id === state.user?.id
            "
            required
          />
        </label>

        <label v-if="editingAccount">
          Trạng thái tài khoản
          <select
            v-model="accountActive"
            :disabled="editingAccount.id === state.user?.id"
          >
            <option :value="1">Hoạt động</option>
            <option :value="0">Đã khóa</option>
          </select>
        </label>
      </div>

      <p class="form-hint">
        Email đăng nhập Zero Trust độc lập với email nhận thông báo đổi ca
        trong hồ sơ nhân sự.
      </p>

      <div class="dialog-footer">
        <button type="button" class="button" @click="dialog = false">
          Hủy
        </button>

        <button class="button primary" :disabled="busy">
          {{ editingAccount ? "Lưu thay đổi" : "Tạo tài khoản" }}
        </button>
      </div>
    </form>
  </Modal>
</template>
