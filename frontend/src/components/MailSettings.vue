<script setup lang="ts">
import { ref, onMounted } from "vue";
import { api } from "../api";
import { fail, notify } from "../state";
type Settings = {
  sender: string;
  link: string;
  name: string;
  enabled: boolean;
  configured: boolean;
};
const saved = ref<Settings>();
const form = ref<Settings>();
const origin = window.location.origin;
const busy = ref(false);
async function update(save = false) {
  busy.value = true;
  try {
    const data = await api<Settings>(
      "/mail",
      save ? "PUT" : "GET",
      save
        ? {
            link: form.value?.link,
            name: form.value?.name,
            enabled: form.value?.enabled,
          }
        : undefined,
    );
    saved.value = data;
    form.value = { ...data };
    if (save) notify("Đã lưu cấu hình email.");
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
async function test() {
  busy.value = true;
  try {
    await api("/mail/test", "POST");
    notify("Đã gửi thư thử đến " + saved.value?.sender);
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
onMounted(() => update());
</script>
<template>
  <form v-if="form && saved" class="panel" @submit.prevent="update(true)">
    <div class="panel-toolbar">
      <h2>Thông báo email</h2>
      <label class="checkbox-line"
        ><input
          type="checkbox"
          v-model="form.enabled"
          :disabled="!saved.configured && !form.enabled"
        />Gửi khi đổi ca trên lịch chính thức</label
      >
    </div>
    <div class="mail-body">
      <div class="form-grid">
        <label
          >Gmail gửi<input :value="saved.sender || 'Chưa cấu hình'" readonly
        /></label>
        <label
          >Tên hiển thị<input v-model.trim="form.name" maxlength="80" required
        /></label>
        <label class="checkbox-line"
          ><input
            type="checkbox"
            :checked="!!form.link"
            @change="form.link = form.link ? '' : origin"
          />Kèm đường dẫn lịch chính thức</label
        >
      </div>
      <p class="form-hint">
        {{
          saved.configured
            ? "Đã có cấu hình Gmail trên Worker. Dùng Gửi thử để kiểm tra."
            : "Chưa cấu hình Gmail OAuth trên Worker."
        }}
      </p>
      <p class="form-hint">
        Người có ca thay đổi và người được chọn trong Nhân sự sẽ nhận thư. Khi
        tắt, thư đang chờ sẽ tạm dừng. Các thay đổi mới trong thời gian tắt sẽ
        không được gửi.
      </p>
      <div class="actions">
        <button
          type="button"
          class="button"
          :disabled="busy || !saved.configured || saved.name !== form.name"
          @click="test"
        >
          Gửi thử đến Gmail gửi
        </button>
        <button class="button primary" :disabled="busy">
          Lưu cấu hình email
        </button>
      </div>
    </div>
  </form>
</template>
<style scoped>
.mail-body {
  padding: 16px;
  display: grid;
  gap: 12px;
}
</style>
