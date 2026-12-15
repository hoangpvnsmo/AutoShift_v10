<script setup lang="ts">
import { computed, ref } from "vue";
import { admin } from "../../state";
import type { Approval, Board, Preview } from "../../types";
import Modal from "../Modal.vue";
import ChangeList from "./ChangeList.vue";
const props = defineProps<{
  board: Board;
  preview: Preview;
  title: string;
  error: string;
  busy: boolean;
}>();
const emit = defineEmits<{ close: []; confirm: [accept: boolean, approval: Approval] }>();
const accepted = ref(false);
const exceptions = ref<string[]>([]);
const reason = ref("");
const blockers = computed(() =>
  props.preview.checks.issues.filter((x) => x.level === "block" && !x.approved),
);
const warnings = computed(() => props.preview.checks.issues.some((x) => x.level === "warn"));
const incomplete = computed(
  () =>
    blockers.value.length > 0 &&
    (!admin.value ||
      !reason.value.trim() ||
      blockers.value.some((x) => !x.key || !exceptions.value.includes(x.key))),
);
const name = (id: number) => props.board.employees.find((p) => p.id === id)?.name || String(id);
</script>
<template>
  <Modal :title="title" wide @close="emit('close')">
    <p>
      Tháng {{ board.month }} · {{ board.employees.length }} người · {{ preview.changes.length }} ô thay đổi
    </p>
    <ChangeList :board="board" :items="preview.changes" />
    <p v-if="preview.waiting?.length">Cần xác nhận từ {{ preview.waiting.map(name).join(", ") }}.</p>
    <p v-if="!preview.checks.issues.length" class="inline-note">
      Không có lỗi theo quy tắc vận hành hiện tại.
    </p>
    <div v-else class="op-issues">
      <p v-for="x in preview.checks.issues" :class="{ 'error-message': x.level === 'block' }">
        <label v-if="admin && x.key && !x.approved">
          <input type="checkbox" v-model="exceptions" :value="x.key" /> Duyệt ngoại lệ ·
        </label>
        <strong v-if="x.approved">Ngoại lệ đã duyệt · </strong>
        {{ x.day }} {{ x.shift ? "· Ca " + x.shift : "" }} · {{ x.message }}
      </p>
    </div>
    <label v-if="admin && blockers.length"
      >Lý do duyệt các ngoại lệ đã chọn
      <textarea v-model.trim="reason" maxlength="500" required />
    </label>
    <p v-else-if="blockers.length" class="error-message">Cần quản lý duyệt ngoại lệ.</p>
    <label v-if="warnings" class="checkbox-line"
      ><input type="checkbox" v-model="accepted" />Đã xem và chấp nhận cảnh báo</label
    >
    <div v-if="error" class="error-message">{{ error }}</div>
    <div class="dialog-footer">
      <button class="button" @click="emit('close')">Hủy</button
      ><button
        class="button primary"
        :disabled="busy || incomplete || (warnings && !accepted)"
        @click="emit('confirm', accepted, { exceptions, reason })"
      >
        Xác nhận
      </button>
    </div>
  </Modal>
</template>
