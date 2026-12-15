<script setup lang="ts">
import { ref, onMounted } from "vue";
import { api } from "../../api";
import { notify, fail } from "../../state";
import type { Policy, OpRules } from "../../types";
const policy = ref<Policy>();
const channels = { proposed: "Lịch dự kiến", official: "Lịch chính thức" };
const different = ref(false);
let labels: Record<string, string>;
let defaults: OpRules;
const modes = { block: "Bắt buộc", warn: "Cảnh báo", off: "Tắt" };
const fields = {
  headcount: "Số người chính xác mỗi ca",
  leaders: "Phụ trách tối thiểu",
  partners: "Người gối ca tối thiểu",
};
const error = ref("");
onMounted(async () => {
  try {
    const data = await api<{
      policy: Policy;
      labels: Record<string, string>;
      defaults: OpRules;
    }>("/operations/policy?editor=true");
    labels = data.labels;
    defaults = data.defaults;
    const { proposed, official } = data.policy;
    different.value = Object.keys(fields).some(k => proposed[k] !== official[k]);
    policy.value = data.policy;
  } catch (e) {
    fail(e);
  }
});
async function save() {
  if (!policy.value) return;
  try {
    error.value = "";
    const { official, proposed } = policy.value;
    const shared = Object.fromEntries(
      Object.keys(fields).map(k => [k, typeof official[k] === "number" ? official[k] : null]),
    );
    policy.value = await api<Policy>("/operations/policy", "PUT", {
      ...policy.value,
      proposed: { ...proposed, ...shared },
      official: { ...official, ...shared },
    });
    different.value = false;
    notify("Đã lưu quy tắc vận hành.");
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function reset() {
  if (!policy.value) return;
  policy.value.proposed = { ...defaults };
  policy.value.official = { ...defaults };
  different.value = false;
  policy.value.confirm_swaps = false;
}
</script>
<template>
  <form v-if="policy" class="panel" @submit.prevent="save">
    <div class="panel-toolbar">
      <h2>Kiểm tra lịch vận hành</h2>
      <button type="button" class="button push-right" @click="reset">
        Khôi phục mặc định</button
      ><button class="button primary">Lưu quy tắc vận hành</button>
    </div>
    <div class="op-pad">
      <p class="muted">
        Hai lịch dùng chung định biên. Để trống số người hoặc phụ trách để dùng định biên từng ca.
      </p>
      <p v-if="different" class="inline-note">
        Định biên hai lịch đang khác nhau. Các số bên dưới lấy từ lịch chính thức.
        Khi lưu, các số này sẽ áp dụng cho cả hai lịch.
      </p>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Quy tắc kiểm tra</th>
              <th v-for="(title, key) in channels" :key="key">{{ title }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(name, id) in labels" :key="id">
              <td>{{ name }}</td>
              <td v-for="(title, key) in channels" :key="key">
                <select v-model="policy[key][id]" :aria-label="title + ' · ' + name">
                  <option v-for="(label, mode) in modes" :key="mode" :value="mode">{{ label }}</option>
                </select>
              </td>
            </tr>
            <tr v-for="(name, id) in fields" :key="id">
              <td><label :for="id">{{ name }}</label></td>
              <td colspan="2">
                <input :id="id" type="number" v-model.number="policy.official[id]"
                  :required="id === 'partners'" :min="id === 'leaders' ? 0 : 1"
                  max="100" placeholder="Theo từng ca" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <label class="checkbox-line"
        ><input type="checkbox" v-model="policy.confirm_swaps" />Yêu cầu xác
        nhận từ những người liên quan khi đổi ca</label
      >
      <p class="form-hint">
        Nếu bật, mỗi người được đổi cần tài khoản liên kết để xác nhận. Người đề
        nghị có thể hủy yêu cầu.
      </p>
      <p class="error-message" v-if="error">{{ error }}</p>
    </div>
  </form>
</template>
