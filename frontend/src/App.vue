<script setup lang="ts">
import AppBrand from "./components/AppBrand.vue";
import {
  computed,
  defineAsyncComponent,
  onMounted,
  ref,
  watch,
} from "vue";
import {
  BookOpen,
  ChartColumn,
  ClipboardCheck,
  CalendarDays,
  CalendarClock,
  Send,
  UserRound,
  CalendarRange,
  CheckCircle2,
  ClipboardList,
  Clock3,
  History,
  LoaderCircle,
  LogOut,
  Menu,
  Maximize2,
  Minimize2,
  Settings2,
  Users,
  X,
} from "lucide-vue-next";
import { useSidebar } from "./useSidebar";
import { ApiError } from "./api";
import {
  admin,
  canView,
  loadBootstrap,
  navigate,
  state,
  toast,
} from "./state";
import type { Page } from "./types";
import JobMonitor from "./components/JobMonitor.vue";
const views = {
  schedule: defineAsyncComponent(
    () => import("./views/OfficialScheduleView.vue"),
  ),
  publication: defineAsyncComponent(() => import("./components/operations/CalendarBoard.vue")),
  proposed: defineAsyncComponent(
    () => import("./views/ProposedScheduleView.vue"),
  ),
  guide: defineAsyncComponent(() => import("./views/GuideView.vue")),
  account: defineAsyncComponent(() => import("./views/AccountView.vue")),
  monthly: defineAsyncComponent(() => import("./views/MonthlyView.vue")),
  annual: defineAsyncComponent(() => import("./views/AnnualView.vue")),
  personnel: defineAsyncComponent(() => import("./views/PersonnelView.vue")),
  settings: defineAsyncComponent(() => import("./views/SettingsView.vue")),
  overtime: defineAsyncComponent(() => import("./views/OvertimeView.vue")),
  attendance: defineAsyncComponent(() => import("./views/AttendanceView.vue")),
  reports: defineAsyncComponent(() => import("./views/ReportsView.vue")),
  history: defineAsyncComponent(() => import("./views/HistoryView.vue")),
};
const navigation = [
  {
    id: "annual" as Page,
    label: "Kế hoạch năm",
    icon: CalendarRange,
  },
  {
    id: "monthly" as Page,
    label: "Kế hoạch tháng",
    icon: ClipboardList,
  },
  { id: "proposed" as Page, label: "Lịch đăng ký", icon: CalendarClock },
  { id: "publication" as Page, label: "Lịch công bố", icon: Send },
  { id: "schedule" as Page, label: "Lịch thực tế", icon: CalendarDays },
  { id: "personnel" as Page, label: "Nhân sự", icon: Users },
  {
    id: "settings" as Page,
    label: "Cấu hình",
    icon: Settings2,
  },
  { id: "overtime" as Page, label: "Thêm giờ", icon: Clock3 },
  { id: "attendance" as Page, label: "Chấm công", icon: ClipboardCheck },
  { id: "reports" as Page, label: "Thống kê", icon: ChartColumn },
  {
    id: "history" as Page,
    label: "Lịch sử",
    icon: History,
  },
  { id: "account" as Page, label: "Thông tin cá nhân", icon: UserRound },
  { id: "guide" as Page, label: "Hướng dẫn sử dụng", icon: BookOpen },
];
const booting = ref(true);
const networkError = ref("");
const {
  mobile,
  expanded,
  drawerOpen,
  menuLabel,
  toggleButton,
  closeButton,
  toggleMenu,
  closeDrawer,
} = useSidebar();
const tableOnly = ref(false);
watch([mobile, () => state.page, () => state.month], () => {
  tableOnly.value = false;
});
const showJobMonitor = computed(
  () => admin.value && (state.page === "monthly" || state.page === "annual"),
);
async function boot() {
  booting.value = true;
  networkError.value = "";
  try {
    await loadBootstrap();
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 401)) {
      networkError.value =
        e instanceof Error ? e.message : "Không kết nối được backend.";
    }
  } finally {
    booting.value = false;
  }
}
onMounted(boot);
function logout() {
  closeDrawer();
  if (
    !window.confirm(
      "Đăng xuất Cloudflare Access có thể kết thúc phiên đăng nhập ở các ứng dụng khác cùng nhóm. Bạn có muốn tiếp tục?",
    )
  ) {
    return;
  }
  window.location.assign("/cdn-cgi/access/logout");
}
function go(page: Page) {
  navigate(page);
  closeDrawer();
}
</script>
<template>
  <div v-if="booting" class="startup-screen">
    <LoaderCircle :size="28" class="spin" /><span>Đang kết nối AutoShift…</span>
  </div>
  <div v-else-if="!state.user" class="startup-screen">
    <div class="auth-form">
      <h2>AutoShift Cloud</h2>
      <p>
        {{ networkError || "Không thể xác thực tài khoản AutoShift." }}
      </p>
      <button class="button primary" @click="boot">Kết nối lại</button>
    </div>
  </div>
  <div
    v-else
    class="app-shell"
    :class="{ 'menu-hidden': !expanded }"
    @keydown.esc="closeDrawer"
  >
    <button
      v-if="drawerOpen"
      tabindex="-1"
      class="sidebar-backdrop"
      aria-label="Đóng menu"
      @click="closeDrawer"
    ></button>
    <aside
      id="main-sidebar"
      class="sidebar"
      :inert="!expanded"
      :aria-hidden="!expanded"
    >
      <button
        v-if="drawerOpen"
        class="icon-button drawer-close"
        ref="closeButton"
        aria-label="Đóng điều hướng"
        @click="closeDrawer"
      >
        <X :size="18" />
      </button>
      <a class="brand" href="#schedule" @click.prevent="go('schedule')"
        ><AppBrand
      /></a>
      <nav aria-label="Điều hướng chính">
        <template v-for="item in navigation" :key="item.id"
          ><button
            v-if="canView(item.id)"
            :class="['nav-item', { active: state.page === item.id }]"
            :aria-current="state.page === item.id ? 'page' : undefined"
            @click="go(item.id)"
          >
            <component :is="item.icon" :size="18" /><span>{{
              item.label
            }}</span>
          </button></template
        >
      </nav>
      <div class="sidebar-bottom">
        <div class="connection-status">
          <span></span
          >{{ state.connected ? "Đã kết nối máy chủ" : "Đang kết nối lại…" }}
        </div>
        <div class="sidebar-account">
          <div class="avatar">
            {{ state.user.name.slice(0, 1).toUpperCase() }}
          </div>
          <div>
            <strong>{{ state.user.name }}</strong
            ><span>{{
              { admin: "Quản lý", employee: "Nhân viên", viewer: "Chỉ xem" }[
                state.user.role
              ]
            }}</span>
          </div>
          <button
            class="icon-button"
            aria-label="Đăng xuất"
            title="Đăng xuất"
            @click="logout"
          >
            <LogOut :size="17" />
          </button>
        </div>
      </div>
    </aside>
    <div
      class="workspace"
      :class="{ 'table-only': tableOnly }"
      :inert="drawerOpen"
      @keydown.esc="tableOnly = false"
    >
      <header class="workspace-header">
        <button
          v-if="!tableOnly"
          ref="toggleButton"
          class="icon-button menu-toggle"
          aria-controls="main-sidebar"
          :aria-expanded="expanded"
          :aria-label="menuLabel"
          :title="menuLabel"
          @click="toggleMenu"
        >
          <Menu :size="21" />
        </button>
        <JobMonitor v-if="admin" :visible="showJobMonitor" />
        <span v-if="!showJobMonitor || tableOnly" class="workspace-title"
          ><template v-if="!tableOnly">NSMO <span>·</span> </template>
          {{ navigation.find((item) => item.id === state.page)?.label }}
          <template v-if="tableOnly">
            · Tháng {{ state.month.slice(5) }}/{{ state.year }}</template
          >
        </span>
        <button
          v-if="mobile"
          class="icon-button expand-table"
          :aria-label="tableOnly ? 'Thu nhỏ bảng lịch' : 'Mở rộng bảng lịch'"
          :aria-pressed="tableOnly"
          @click="tableOnly = !tableOnly"
        >
          <Minimize2 v-if="tableOnly" :size="19" /><Maximize2
            v-else
            :size="19"
          />
          <span v-if="tableOnly">Thu nhỏ</span>
        </button>
      </header>
      <div class="workspace-content">
        <component :is="views[state.page]" v-if="canView(state.page)" />
        <div v-else class="empty-state">Chức năng dành cho người quản lý.</div>
      </div>
    </div>
  </div>
  <div
    v-if="toast.message"
    :class="['toast', { error: toast.error }]"
    :role="toast.error ? 'alert' : 'status'"
  >
    <CheckCircle2 v-if="!toast.error" :size="19" /><span>{{
      toast.message
    }}</span
    ><button
      class="icon-button"
      aria-label="Đóng thông báo"
      @click="toast.message = ''"
    >
      <X :size="17" />
    </button>
  </div>
</template>
