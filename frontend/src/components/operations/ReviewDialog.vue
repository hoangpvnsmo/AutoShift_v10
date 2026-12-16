<script setup lang="ts">
import { computed, ref } from "vue";
import { AlertTriangle } from "lucide-vue-next";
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
const heading = computed(() => props.title.split(" · ")[0]);
const subtitle = computed(() => props.title.split(" · ").slice(1).join(" · "));
const monthLabel = computed(() => {
  const [y, m] = props.board.month.split("-");
  return `${m}/${y}`;
});
const visibleIssues = computed(() => props.preview.checks.issues.filter((x) => !x.approved && !x.existing));
const approvedCount = computed(() => props.preview.checks.issues.filter((x) => x.approved).length);
const blockers = computed(() => visibleIssues.value.filter((x) => x.level === "block"));
const blockerKeys = computed(() => blockers.value.map((x) => x.key).filter((k): k is string => !!k));
const allSelected = computed(
  () => blockerKeys.value.length > 0 && blockerKeys.value.every((k) => exceptions.value.includes(k)),
);
function toggleAll(event: Event) {
  const checked = (event.target as HTMLInputElement).checked;
  exceptions.value = checked ? [...blockerKeys.value] : [];
}
const warnings = computed(() => visibleIssues.value.some((x) => x.level === "warn"));
const incomplete = computed(
  () =>
    blockers.value.length > 0 &&
    (!admin.value ||
      !reason.value.trim() ||
      blockers.value.some((x) => !x.key || !exceptions.value.includes(x.key))),
);
const name = (id: number) => props.board.employees.find((p) => p.id === id)?.name || String(id);
const shortDay = (day: string) => day.slice(8, 10) + "/" + day.slice(5, 7);
</script>
<template>
  <Modal :title="heading" @close="emit('close')">
    <div class="review-dialog">
      <p v-if="subtitle" class="review-subtitle">{{ subtitle }}</p>
      <p class="review-meta">
        Tháng {{ monthLabel }} · {{ board.employees.length }} người · {{ preview.changes.length }} ô thay
        đổi
      </p>
      <ChangeList v-if="preview.changes.length" :board="board" :items="preview.changes" />
      <p v-if="preview.waiting?.length" class="review-meta">
        Cần xác nhận từ {{ preview.waiting.map(name).join(", ") }}.
      </p>
      <p v-if="!visibleIssues.length" class="inline-note">
        {{
          approvedCount
            ? `Không có vi phạm mới (giữ nguyên ${approvedCount} ngoại lệ đã duyệt).`
            : "Không có lỗi theo quy tắc vận hành hiện tại."
        }}
      </p>
      <div v-else class="review-section">
        <div class="review-section-title">
          <AlertTriangle :size="15" />
          <span>Danh sách ngoại lệ ({{ visibleIssues.length }})</span>
        </div>
        <div class="review-table-wrap">
          <table class="review-table">
            <thead>
              <tr>
                <th v-if="admin && blockers.length" class="review-col-check"></th>
                <th>Ngày</th>
                <th>Ca</th>
                <th>Nội dung ngoại lệ</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(x, i) in visibleIssues" :key="x.key || i">
                <td v-if="admin && blockers.length" class="review-col-check">
                  <input
                    v-if="x.key"
                    type="checkbox"
                    v-model="exceptions"
                    :value="x.key"
                    :aria-label="'Duyệt ngoại lệ ' + shortDay(x.day)"
                  />
                </td>
                <td class="review-col-day">{{ shortDay(x.day) }}</td>
                <td class="review-col-shift">{{ x.shift || "—" }}</td>
                <td :class="{ 'error-message': x.level === 'block' }">
                  {{ x.message }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="approvedCount" class="review-meta">
          Giữ nguyên {{ approvedCount }} ngoại lệ đã duyệt trước đó.
        </p>
        <label v-if="admin && blockers.length > 1" class="checkbox-line review-select-all">
          <input type="checkbox" :checked="allSelected" @change="toggleAll" />
          <span>Phê duyệt toàn bộ {{ blockers.length }} ngoại lệ</span>
        </label>
      </div>
      <label v-if="admin && blockers.length" class="review-reason">
        <span>Lý do phê duyệt</span>
        <textarea
          v-model.trim="reason"
          rows="1"
          maxlength="500"
          placeholder="Nhập lý do chung..."
          required
        />
      </label>
      <p v-else-if="blockers.length" class="error-message">Cần quản lý duyệt ngoại lệ.</p>
      <label v-if="warnings" class="checkbox-line review-warn-check">
        <input type="checkbox" v-model="accepted" />Đã xem và chấp nhận cảnh báo
      </label>
      <div v-if="error" class="error-message">{{ error }}</div>
      <div class="dialog-footer review-footer">
        <span v-if="admin && blockers.length" class="review-status">
          {{
            allSelected
              ? `Đã chọn toàn bộ ${blockers.length} ngoại lệ`
              : `Đã chọn ${exceptions.length}/${blockers.length} ngoại lệ`
          }}
        </span>
        <div class="review-actions">
          <button class="button" @click="emit('close')">Hủy</button>
          <button
            class="button primary"
            :disabled="busy || incomplete || (warnings && !accepted)"
            @click="emit('confirm', accepted, { exceptions, reason })"
          >
            Xác nhận
          </button>
        </div>
      </div>
    </div>
  </Modal>
</template>
<style scoped>
:global(dialog.dialog:has(.review-dialog)) {
  width: min(680px, calc(100vw - 32px));
}
.review-dialog {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.review-subtitle {
  color: var(--muted);
  font-size: 0.9rem;
  margin-top: -6px;
}
.review-meta {
  color: var(--muted);
  font-size: 0.9rem;
}
.review-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.review-section-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 600;
  color: #203e53;
}
.review-section-title svg {
  color: #b45309;
  flex-shrink: 0;
}
.review-table-wrap {
  max-height: 28vh;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 7px;
}
.review-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.88rem;
  text-align: left;
}
.review-table th {
  position: sticky;
  top: 0;
  padding: 8px 10px;
  font-size: 0.8rem;
  font-weight: 600;
  color: #648096;
  background: #edf3f8;
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
}
.review-table td {
  padding: 8px 10px;
  border-bottom: 1px solid #e3ebf2;
  vertical-align: middle;
}
.review-table tbody tr:last-child td {
  border-bottom: 0;
}
.review-table tbody tr:hover {
  background: #f6fafc;
}
.review-col-check {
  width: 32px;
  text-align: center;
}
.review-col-day,
.review-col-shift {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.review-col-day {
  width: 72px;
}
.review-col-shift {
  width: 56px;
}
.review-select-all {
  font-weight: 500;
  color: #203e53;
  padding: 2px 0;
  cursor: pointer;
}
.review-reason {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-weight: 600;
  font-size: 0.9rem;
}
.review-reason textarea {
  min-height: 38px;
  height: 38px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  resize: vertical;
  font-weight: 400;
}
.review-warn-check {
  cursor: pointer;
}
.review-footer {
  margin-top: 6px;
  padding-top: 14px;
  justify-content: space-between;
  align-items: center;
}
.review-status {
  color: var(--muted);
  font-size: 0.86rem;
}
.review-actions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}
</style>
