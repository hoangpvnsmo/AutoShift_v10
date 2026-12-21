<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount } from "vue";
import { Play, Send, RotateCcw } from "lucide-vue-next";
import { api, downloadExcel } from "../api";
import { state, fail, notify, refreshJobs, navigate, dateText } from "../state";
import type { Job, MonthView, Index } from "../types";
import ObjectiveReport from "../components/ObjectiveReport.vue";
import Modal from "../components/Modal.vue";
import MonthPicker from "../components/MonthPicker.vue";
import RepairRegistrations from "../components/operations/RepairRegistrations.vue";
const data = ref<MonthView>(),
  job = ref<Job>(),
  busy = ref(false),
  repairDialog = ref(false),
  coreRepair = ref(false);
const mode = ref<"planning" | "latest" | "repair">("planning"),
  confirm = ref<"preview" | "withdraw" | null>(null),
  error = ref("");
const running = computed(() =>
  state.jobs.some((j) => ["running", "queued"].includes(j.status)),
);
const results = computed(() =>
  state.jobs.filter(
    (j) => j.month === state.month && j.status === "succeeded" && j.result_id,
  ),
);
const panel = ref<"year" | "registration" | "repair">(state.resultJobId ? "repair" : "registration");
const locked = computed(() => data.value?.state.current || data.value?.state.first_published);
const displayed = computed(() => {
  const row = data.value;
  if (!row || panel.value === "repair") return row;
  if (panel.value === "year") return { ...row, registrations: [] };
  return { ...row, kind: "registration", schedule: row.before,
    statistics: job.value ? row.before_statistics ?? [] : row.statistics };
});

let seq = 0;
const syncFailed = ref(false);
async function load(background = false, selected?: number) {
  const n = ++seq;
  const params = new URLSearchParams({ view: panel.value === "year" ? "year" : mode.value });
  // Keep an open comparison intact even when a colleague edits a registration.
  const requested = selected ?? (background ? job.value?.id : state.resultJobId);
  if (requested && mode.value !== "latest")
    params.set("job_id", String(requested));
  try {
    const row = await api<MonthView>("/months/" + state.month + "?" + params);
    if (n !== seq) return;
    const detail = row.repair_job_id
      ? await api<Job>("/jobs/" + row.repair_job_id)
      : undefined;
    if (n !== seq || row.month !== state.month) return;
    if (background && (confirm.value || repairDialog.value)) {
      confirm.value = null;
      repairDialog.value = false;
      notify(
        "Dữ liệu tháng vừa thay đổi. Kiểm tra lại trước khi tiếp tục.",
        true,
      );
    }
    if (!background && !selected && mode.value === "planning" && panel.value !== "year")
      panel.value = detail ? "repair" : "registration";
    data.value = row;
    job.value = detail;
    syncFailed.value = false;
  } catch (e) {
    if (n !== seq) return;
    if (background) syncFailed.value = true;
    else {
      data.value = undefined;
      fail(e);
    }
  }
}
function showPanel(next: typeof panel.value) {
  const reload = panel.value === "year" || next === "year";
  panel.value = next;
  if (next === "repair" && !job.value) chooseView("repair");
  else if (reload) {
    data.value = undefined;
    void load(false, job.value?.id);
  }
}
function chooseView(next: "latest" | "repair") {
  panel.value = next === "latest" ? "registration" : "repair";
  state.resultJobId = null;
  mode.value = next;
}
watch(
  () => state.month,
  () => {
    panel.value = "registration";
    mode.value = "planning";
  },
);
watch(
  () => state.resultJobId,
  (id) => {
    if (id) {
      if (!data.value) panel.value = "repair";
      mode.value = "repair";
    }
  },
);
watch(
  () => [state.month, state.refresh, state.resultJobId, mode.value],
  () => {
    confirm.value = null;
    repairDialog.value = false;
    data.value = undefined;
    job.value = undefined;
    load();
  },
  { immediate: true },
);
let polling = false;
let timer: number | undefined;
async function poll() {
  if (document.hidden || polling || busy.value || !data.value) return;
  polling = true;
  const n = seq;
  try {
    const index = await api<Index>("/operations/index");
    if (n !== seq || busy.value || !data.value) return;
    const revision =
      index.months.find((row) => row.month === state.month)?.revision ?? 0;
    if (revision !== data.value.state.operation_revision) await load(true);
    else syncFailed.value = false;
  } catch {
    if (n === seq) syncFailed.value = true;
  } finally {
    polling = false;
  }
}
const onVisible = () => {
  if (!document.hidden) void poll();
};
onMounted(() => {
  timer = window.setInterval(poll, 5000);
  document.addEventListener?.("visibilitychange", onVisible);
});
onBeforeUnmount(() => {
  seq++;
  window.clearInterval(timer);
  document.removeEventListener?.("visibilitychange", onVisible);
});
async function act() {
  if (!confirm.value || !data.value) return;
  const action = confirm.value;
  busy.value = true;
  error.value = "";
  try {
    await api("/months/" + state.month + "/action", "POST", {
      action,
      expected_job_id: job.value?.id || null,
      revision: data.value.state.operation_revision,
    });
    notify(
      action === "preview"
        ? "Đã chuyển lịch tối ưu sang Lịch công bố."
        : "Đã thu hồi và khôi phục nguồn tính toán.",
    );
    chooseView("latest");
    state.refresh++;
    if (action === "preview") navigate("publication");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function startRepair() {
  busy.value = true;
  try {
    const result = await api<{ id: number }>("/jobs", "POST", {
      workflow: coreRepair.value ? "tet_repair" : "repair",
      year: state.year,
      month: state.month,
    });
    state.resultJobId = null;
    mode.value = "planning";
    await refreshJobs();
    // The worker can finish before JobMonitor first sees it running.
    if (state.jobs.some((j) => j.id === result.id && j.status === "succeeded"))
      state.refresh++;
    repairDialog.value = false;
    notify(`Đã nhận tác vụ Repair #${result.id}. Theo dõi ở thanh phía trên.`);
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="page">
    <div class="panel schedule-panel">
      <div class="panel-toolbar">
        <h2>Kế hoạch tháng</h2>
        <MonthPicker all-years />
        <button
          class="button push-right"
          @click="
            coreRepair = true;
            repairDialog = true;
          "
          :disabled="
            busy ||
            syncFailed ||
            running ||
            !data?.version_id ||
            !!locked
          "
        >
          Repair Tết
        </button>
        <button
          class="button primary"
          @click="
            coreRepair = false;
            repairDialog = true;
          "
          :disabled="
            busy ||
            syncFailed ||
            running ||
            !data?.version_id ||
            !!locked
          "
        >
          <Play :size="15" />Chạy repair
        </button>
      </div>
      <template v-if="data && displayed">
        <div class="panel-toolbar">
          <button :class="['button', { primary: panel === 'year' }]" @click="showPanel('year')">Kế hoạch năm gốc</button>
          <button :class="['button', { primary: panel === 'registration' }]" @click="showPanel('registration')">Lịch đăng ký</button>
          <button :class="['button', { primary: panel === 'repair' }]" :disabled="!data.state.draft_job_id && !job"
            @click="showPanel('repair')">Lịch tối ưu</button>
          <button v-if="job && panel === 'registration'" class="button" @click="chooseView('latest')">Đăng ký hiện tại</button>
          <select
            v-if="job && results.length"
            aria-label="Chọn phương án Repair"
            :value="job?.id"
            @change="
              state.resultJobId = Number(
                ($event.target as HTMLSelectElement).value,
              )
            "
          >
            <option v-for="j in results" :value="j.id">
              #{{ j.id }} · {{ dateText(j.created_at) }}
            </option>
          </select>
          <button
            class="button"
            :disabled="!data.version_id"
            @click="downloadExcel(displayed).catch(fail)"
          >
            Xuất Excel
          </button>
          <span
            v-if="panel !== 'year' && (job || data.registrations.length)"
            class="muted repair-key"
          >
            {{
              panel === "repair"
                ? "Trên · trước Repair / Dưới · sau Repair"
                : "Trên · lịch nguồn / Dưới · đăng ký"
            }}
          </span>
          <template v-if="!locked">
            <button
              v-if="data.state.can_withdraw"
              class="button danger push-right"
              @click="
                error = '';
                confirm = 'withdraw';
              "
            >
              <RotateCcw :size="15" />Bỏ chọn lịch tối ưu
            </button>
            <button
              v-if="panel === 'repair' && job && !job.applied"
              :disabled="data.registrations_changed || syncFailed"
              class="button primary"
              @click="
                error = '';
                confirm = 'preview';
              "
            >
              <Send :size="15" />Chọn lịch tối ưu
            </button>
          </template>
        </div>
        <div v-if="locked" class="inline-note">
          Tháng đã công bố. Thu hồi tại Lịch công bố nếu cần lập lại.
        </div>
        <div v-else-if="data.state.published_id" class="inline-note">
          Đã chọn Repair
          {{
            data.state.source_job
              ? "#" + data.state.source_job
              : "trước nâng cấp"
          }}
          làm nguồn tính toán.
        </div>
        <div v-if="syncFailed" class="inline-note warning-note" role="status">
          Chưa đồng bộ được đăng ký. Hệ thống sẽ tự thử lại.
        </div>
        <div
          v-if="data.registrations_changed && !data.state.current"
          class="inline-note warning-note"
          role="status"
        >
          Đăng ký đã thay đổi. Chạy lại Repair trước khi chọn lịch tối ưu.
          <button v-if="job" class="button" @click="chooseView('latest')">
            Xem đăng ký mới
          </button>
        </div>
        <ObjectiveReport v-if="panel === 'repair' && job?.report" :report="job.report" />
        <div v-if="data.statistics_warning" class="inline-note warning-note">
          {{ data.statistics_warning }}
        </div>
        <RepairRegistrations :data="displayed" :result="panel === 'repair'" />
      </template>
    </div>
    <Modal
      v-if="confirm"
      :title="confirm === 'preview' ? 'Chọn lịch tối ưu' : 'Bỏ chọn lịch tối ưu'"
      @close="confirm = null"
    >
      <p v-if="confirm === 'preview'">
        Dùng phương án #{{ job?.id }} làm nguồn tính toán, đóng đăng ký và
        mở bản lãnh đạo ở Lịch công bố?
      </p>
      <p v-else>
        Khôi phục lịch tính toán trước lần chọn lịch tối ưu. Các thay đổi dự kiến và
        file lãnh đạo vẫn còn trong lịch sử.
      </p>
      <p class="error-message" v-if="error">{{ error }}</p>
      <div class="dialog-footer">
        <button class="button" @click="confirm = null">Hủy</button
        ><button class="button primary" :disabled="busy" @click="act">
          Xác nhận
        </button>
      </div></Modal
    >
    <Modal
      v-if="repairDialog"
      title="Chạy repair tháng"
      @close="repairDialog = false"
    >
      <p>
        Repair <strong>{{ state.month }}</strong> với
        <strong>{{ data?.registrations.length || 0 }} đăng ký</strong>. Lịch
        công bố hiện tại được giữ trong lúc chạy.
      </p>
      <label class="checkbox-line"
        ><input v-model="coreRepair" type="checkbox" />Cân ngày lõi lễ đã khai
        báo</label
      >
      <p class="form-hint">
        Thông số chạy và thứ tự mục tiêu lấy từ tab Cấu hình. Thời gian đã qua
        và các ô khóa được backend bảo vệ.
      </p>
      <div class="dialog-footer">
        <button class="button" @click="repairDialog = false">Để sau</button
        ><button class="button primary" :disabled="busy" @click="startRepair">
          <Play :size="15" />Bắt đầu repair
        </button>
      </div>
    </Modal>
  </section>
</template>
<style scoped>
.repair-key {
  font-size: 0.85rem;
}
</style>
