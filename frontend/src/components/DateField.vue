<script setup lang="ts">
import { ref, watch } from "vue";
import { CalendarDays } from "lucide-vue-next";
import { dayText, isoDay } from "../dates";
defineOptions({ inheritAttrs: false });
const props = defineProps<{ min?: string; max?: string }>();
const model = defineModel<string>();
const draft = ref(dayText(model.value));
const field = ref<HTMLInputElement>();
watch(model, day => {
  if (day || !field.value?.validity.customError) {
    draft.value = dayText(day);
    field.value?.setCustomValidity("");
  }
});
watch(() => [props.min, props.max], () => update(draft.value));
function update(text: string) {
  draft.value = text;
  const day = isoDay(text);
  const invalid = Boolean(text.trim()) && (!day || (props.min && day < props.min) || (props.max && day > props.max));
  field.value?.setCustomValidity(invalid ? "Nhập ngày hợp lệ trong phạm vi cho phép (dd/mm/yyyy)." : "");
  model.value = invalid ? "" : day;
}
</script>
<template>
  <span class="date-field">
    <input ref="field" v-bind="$attrs" :value="draft" maxlength="10" placeholder="dd/mm/yyyy"
      @input="update(($event.target as HTMLInputElement).value)" />
    <CalendarDays :size="15" aria-hidden="true" />
    <input type="date" class="picker" :min="min" :max="max" :value="model"
      aria-label="Chọn ngày" @click="($event.target as HTMLInputElement).showPicker?.()"
      @input.stop="update(dayText(($event.target as HTMLInputElement).value))" />
  </span>
</template>
<style scoped>
.date-field { position:relative; display:inline-flex; min-width:0; max-width:100%; }
.date-field input:first-child { width:100%; min-width:0; padding-right:30px; }
.date-field svg,.date-field .picker { position:absolute; right:8px; top:50%; transform:translateY(-50%); }
.date-field .picker { opacity:0; width:24px; min-width:0; padding:0; right:3px; cursor:pointer; }
.date-field:focus-within svg { color:var(--primary); }
</style>
