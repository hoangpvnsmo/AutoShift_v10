<script setup lang="ts">
import { numberText } from "../state";
import type { Statistics } from "../types";
defineProps<{ rows: Statistics[]; compact?: boolean; byPeriod?: boolean }>();
function difference(p: Statistics) {
  return p.quota_complete === false || p.standard_work == null ? null : +(p.q - p.standard_work).toFixed(3);
}
</script>
<template>
  <div class="table-scroll" :class="{ periodic: byPeriod }">
    <table class="data-table statistics-table">
      <thead>
        <tr>
          <th>Họ và tên</th>
          <th>Công thực tế</th>
          <th>Đêm</th>
          <th>Ngày</th>
          <th>Chiều</th>
          <th>T</th>
          <th>Công lễ</th>
          <th>CT</th>
          <th>ĐT</th>
          <th title="Nghỉ phép">P</th>
          <th>BKD</th>
          <th v-if="byPeriod">Đổi ca</th>
          <th>OT ca <small>(giờ)</small></th>
          <th>OT ngoài giờ <small>(giờ)</small></th>
          <th>Công thực tế + OT</th>
          <th v-if="!compact">Công chuẩn</th>
          <th v-if="!compact">{{ byPeriod ? "Chênh lệch" : "Lệch chuẩn" }}</th>
          <th v-if="!compact && !byPeriod">Lịch đã qua</th>
          <th v-if="!compact && !byPeriod">Dự kiến còn lại</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="person in rows" :key="person.employee_id">
          <td>{{ person.name }}</td>
          <td>
            <strong>{{ person.basic_work }}</strong>
          </td>
          <td>{{ person.counts["1"] || 0 }}</td>
          <td>{{ person.counts["2"] || 0 }}</td>
          <td>{{ person.counts["3"] || 0 }}</td>
          <td>{{ person.counts.T || 0 }}</td>
          <td class="holiday-number">{{ person.holiday_work }}</td>
          <td>{{ person.counts.CT || 0 }}</td>
          <td>{{ person.counts.DT || 0 }}</td>
          <td>{{ person.counts.P || 0 }}</td>
          <td>{{ person.counts.BKD || 0 }}</td>
          <td v-if="byPeriod">{{ person.swap_count || 0 }}</td>
          <td>{{ numberText(person.shift_ot_minutes / 60) }}</td>
          <td>{{ numberText(person.task_ot_minutes / 60) }}</td>
          <td>
            <strong>{{ numberText(person.q, 3) }}</strong>
          </td>
          <td v-if="!compact">
            {{
              person.quota_complete === false
                ? "—"
                : numberText(person.standard_work)
            }}
          </td>
          <td v-if="!compact" :class="byPeriod && (difference(person) ?? 0) > 0 ? 'surplus'
            : byPeriod && (difference(person) ?? 0) < 0 ? 'deficit' : ''">
            {{ difference(person) == null ? "—" : numberText(difference(person), 3) }}
          </td>
          <td v-if="!compact && !byPeriod">{{ person.past_work }}</td>
          <td v-if="!compact && !byPeriod">{{ person.future_work }}</td>
        </tr>
      </tbody>
    </table>
    <div v-if="!rows.length" class="empty-inline">
      Chưa có lịch để tổng hợp công.
    </div>
  </div>
</template>
<style scoped>
.periodic { max-height: max(240px, calc(100dvh - 315px)); }
.periodic th { position: sticky; top: 0; z-index: 3; }
.periodic th:first-child { z-index: 4; }
.surplus { color: #147246; }
.surplus::before { content: "+"; }
.deficit { color: #b42318; }
</style>
