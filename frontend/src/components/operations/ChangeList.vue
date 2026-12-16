<script setup lang="ts">
import { codeText } from "../../state";
import type { Board, Change } from "../../types";
const scope = (code:string, value?:boolean|null)=>["CT","DT"].includes(code)
  ? " · " + (value==null?"Chưa phân loại":value?"Nước ngoài":"Trong nước") : "";
defineProps<{ board: Board; items: Change[] }>();
</script>
<template>
  <div class="op-changes">
    <div v-for="x in items" :key="x.day + ':' + x.employee_id">
      <span
        >{{ x.day.split("-").reverse().join("/") }} ·
        {{
          board.employees.find((p) => p.id === x.employee_id)?.name ||
          x.employee_id
        }}</span
      ><b
        >{{ codeText(x.old) || "OFF"
        }}{{ x.old_note ? " · " + x.old_note : "" }}{{ scope(x.old,x.old_abroad) }} →
        {{ codeText(x.code) || "OFF" }}{{ x.note ? " · " + x.note : "" }}{{ scope(x.code,x.abroad) }}</b
      >
    </div>
  </div>
</template>
