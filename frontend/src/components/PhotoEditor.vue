<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef } from "vue";
import { UserRound } from "lucide-vue-next";

defineProps<{ src?: string; busy: boolean }>();
const input = ref<HTMLInputElement>();
const canvas = ref<HTMLCanvasElement>();
const image = shallowRef<ImageBitmap>();
const loading = ref(false), removed = ref(false), error = ref("");
const zoom = ref(1);
let x = 0, y = 0, disposed = false;

function draw() {
  const img = image.value, el = canvas.value;
  if (!img || !el) return;
  const scale = 256 * zoom.value / Math.min(img.width, img.height);
  const w = img.width * scale, h = img.height * scale;
  x = Math.min((w - 256) / 2, Math.max((256 - w) / 2, x));
  y = Math.min((h - 256) / 2, Math.max((256 - h) / 2, y));
  const ctx = el.getContext("2d", { alpha: false })!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 256, 256);
  ctx.drawImage(img, (256 - w) / 2 + x, (256 - h) / 2 + y, w, h);
}

let lastX = 0, lastY = 0;
function start(e: PointerEvent) {
  canvas.value!.setPointerCapture(e.pointerId);
  lastX = e.clientX;
  lastY = e.clientY;
}
function drag(e: PointerEvent) {
  const el = canvas.value!;
  if (!el.hasPointerCapture(e.pointerId)) return;
  x += (e.clientX - lastX) * 256 / el.clientWidth;
  y += (e.clientY - lastY) * 256 / el.clientHeight;
  lastX = e.clientX;
  lastY = e.clientY;
  draw();
}

async function choose() {
  const file = input.value?.files?.[0];
  if (!file) return;
  input.value!.value = "";
  error.value = "";
  if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
    error.value = "Chọn ảnh JPG, PNG hoặc WebP tối đa 10 MB.";
    return;
  }
  loading.value = true;
  try {
    const next = await createImageBitmap(file);
    if (disposed) return next.close();
    image.value?.close();
    image.value = next;
    removed.value = false;
    zoom.value = 1;
    x = y = 0;
    draw();
  } catch {
    error.value = "Không đọc được ảnh. Vui lòng chọn tệp khác.";
  } finally {
    loading.value = false;
  }
}

function reset(remove = false) {
  image.value?.close();
  image.value = undefined;
  error.value = "";
  removed.value = remove;
}
onBeforeUnmount(() => { disposed = true; image.value?.close(); });

function encodePhoto() {
  if (loading.value) throw new Error("Đang đọc ảnh. Vui lòng đợi.");
  if (!image.value) return removed.value ? null : undefined;
  const data = canvas.value!.toDataURL("image/webp", 0.84);
  if (!data.startsWith("data:image/webp;base64,")) throw new Error("Trình duyệt chưa hỗ trợ tạo ảnh WebP.");
  return data.split(",")[1];
}
defineExpose({ encodePhoto });
</script>
<template>
  <div class="photo-editor">
    <canvas v-show="image" ref="canvas" width="256" height="256"
      aria-label="Kéo để căn ảnh" @pointerdown="start" @pointermove="drag" />
    <img v-if="!image && src && !removed" :src="src" alt="Ảnh hiện tại" />
    <span v-else-if="!image" class="placeholder"><UserRound :size="26" /></span>
    <div>
      <input hidden ref="input" type="file" accept="image/jpeg,image/png,image/webp" @change="choose" />
      <div class="actions">
        <button type="button" class="button" :disabled="busy || loading" @click="input?.click()">
          {{ loading ? "Đang đọc…" : image || (src && !removed) ? "Thay ảnh" : "Chọn ảnh" }}
        </button>
        <button v-if="image || removed" type="button" class="button" :disabled="busy || loading"
          @click="reset()">Hoàn tác</button>
        <button v-else-if="src" type="button" class="button danger" :disabled="busy || loading"
          @click="reset(true)">Xóa ảnh</button>
      </div>
      <input v-if="image" aria-label="Phóng to ảnh" type="range" min="1" max="3" step="0.05"
        v-model.number="zoom" @input="draw" />
      <p class="form-hint" :class="{ 'error-message': error }" aria-live="polite">
        {{ error || (removed ? "Ảnh sẽ được xóa ở mọi năm khi lưu." : image ? "Kéo ảnh để căn chỉnh." : "Ảnh đại diện dùng chung cho mọi năm.") }}
      </p>
    </div>
  </div>
</template>
<style scoped>
.photo-editor { display:flex; align-items:center; gap:14px; margin:12px 0; }
.photo-editor img,.placeholder,canvas { width:64px; height:64px; border-radius:50%; flex:none; }
.placeholder { display:grid; place-items:center; background:var(--primary-soft); color:var(--primary); }
canvas { width:clamp(90px, 24vw, 144px); height:auto; cursor:grab; touch-action:none; }
canvas:active { cursor:grabbing; }
.actions { flex-wrap:wrap; gap:6px; }
input[type=range] { width:100%; max-width:180px; margin-top:8px; padding:0; }
.form-hint { margin:5px 0 0; }
</style>
