<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { X } from "lucide-vue-next";
const props = defineProps<{ title: string; wide?: boolean; anchor?: DOMRect }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
let previous: HTMLElement | null = null;
onMounted(() => {
  previous = document.activeElement as HTMLElement;
  const el = dialog.value!;
  el.showModal();
  const cell = props.anchor;
  if (cell) {
    const left = Math.min(cell.left, window.innerWidth - el.offsetWidth - 8);
    const below = cell.bottom + 6;
    const top = below + el.offsetHeight <= window.innerHeight - 8
      ? below : cell.top - el.offsetHeight - 6;
    el.style.left = Math.max(8, left) + "px";
    el.style.top = Math.max(8, top) + "px";
  }
});
onBeforeUnmount(() => {
  dialog.value?.close();
  previous?.focus();
});
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      :class="['dialog', { wide, anchored: anchor }]"
      @cancel.prevent="emit('close')"
      @click="
        (event) => {
          if (event.target === dialog) emit('close');
        }
      "
      aria-labelledby="dialog-title"
    >
      <header class="dialog-header">
        <h2 id="dialog-title">{{ title }}</h2>
        <button class="icon-button" aria-label="Đóng" @click="emit('close')">
          <X :size="20" />
        </button>
      </header>
      <div class="dialog-body"><slot /></div>
    </dialog>
  </Teleport>
</template>
<style scoped>
.dialog.anchored { margin: 0; width: min(330px, calc(100vw - 16px)); }
.anchored .dialog-header, .anchored .dialog-body { padding: 10px 14px; }
.anchored .dialog-header h2 { font-size: 1rem; }
.anchored::backdrop { background: #0e293925; backdrop-filter: none; }
</style>
