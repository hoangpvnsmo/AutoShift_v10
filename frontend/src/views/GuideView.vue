<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ChevronDown, Crown, Star, ZoomIn } from "lucide-vue-next";

const colors: Record<string, string> = {
  "Xanh lá": "#d9ead3", "Vàng": "#fff2cc", "Tím nhạt": "#eee4ff",
  "Xanh nhạt": "var(--weekend-bg)", "Hồng nhạt": "#fdebec",
};

// Render the guide's headings, numbered steps and bold labels as plain Vue text.
function sections(markdown: string) {
  return markdown.trim().split(/^## +/m).slice(1).map(block => {
    const [title, ...lines] = block.trim().split(/\r?\n/);
    const content: { label: string; text: string; table?: string[][] }[] = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      if (line.startsWith("|")) {
        const cells = line.split("|").slice(1, -1).map(cell => cell.trim());
        if (cells.every(cell => /^-+$/.test(cell))) continue;
        const table = content.at(-1)?.table;
        if (table) table.push(cells);
        else content.push({ label: "", text: "", table: [cells] });
        continue;
      }
      const label = line.match(/^\*\*(.+?)\*\*\s*/);
      content.push({ label: label?.[1] ?? "", text: line.slice(label?.[0].length ?? 0) });
    }
    return { title, lines: content };
  });
}

const topics = ref<ReturnType<typeof sections>>([]);
const failed = ref(false);
onMounted(async () => {
  try {
    const response = await fetch("/huong-dan/huong-dan.md");
    if (response.ok) topics.value = sections(await response.text());
    failed.value = !topics.value.length;
  } catch {
    failed.value = true;
  }
});
</script>

<template>
  <section class="page guide">
    <div class="panel">
      <div class="panel-toolbar">
        <h2>Quy trình lập và công bố lịch</h2>
        <a href="/huong-dan/quy-trinh.png" target="_blank" rel="noopener" class="button push-right">
          <ZoomIn :size="15" /> Phóng to
        </a>
      </div>
      <div class="diagram">
        <a href="/huong-dan/quy-trinh.png" target="_blank" rel="noopener">
          <img src="/huong-dan/quy-trinh.png" alt="Từ kế hoạch năm đến đăng ký, tối ưu, lãnh đạo chỉnh sửa, công bố lần 1, đổi ca, công bố lần 2, lịch chính thức và lịch thực tế" />
        </a>
      </div>
      <div class="panel-footer">
        Xem ca trực hằng ngày tại <strong>Lịch thực tế</strong>. Các thao tác hiển thị tùy theo quyền tài khoản.
      </div>
    </div>
    <div class="panel">
      <div v-if="failed" class="empty-state">Không tải được hướng dẫn. Vui lòng tải lại trang.</div>
      <div v-else-if="!topics.length" class="loading-bar"></div>
      <details v-for="(topic, i) in topics" :key="topic.title">
        <summary>
          <span>{{ String(i+1).padStart(2, "0") }}</span>{{ topic.title }}
          <ChevronDown class="push-right" :size="16" />
        </summary>
        <div class="instructions">
          <template v-for="(line, n) in topic.lines" :key="n">
            <table v-if="line.table">
              <thead><tr><th v-for="cell in line.table[0]" :key="cell" scope="col">{{ cell }}</th></tr></thead>
              <tbody>
                <tr v-for="(row, r) in line.table.slice(1)" :key="r">
                  <td v-for="(cell, c) in row" :key="c">{{ cell }}</td>
                </tr>
              </tbody>
            </table>
            <p v-else>
              <i v-if="colors[line.label]" :style="{background: colors[line.label]}" aria-hidden="true"></i>
              <Crown v-if="line.label === '👑'" class="manager-crown" :size="15" fill="currentColor" aria-label="Vương miện" />
              <Star v-else-if="line.label === '★'" class="leader-star" :size="15" fill="currentColor" aria-label="Ngôi sao" />
              <strong v-else-if="line.label">{{ line.label.replace(/:$/, "") }}:</strong>{{ (line.label && line.label !== "👑" && line.label !== "★" ? " " : "") + line.text }}
            </p>
          </template>
        </div>
      </details>
    </div>
  </section>
</template>

<style scoped>
.diagram { overflow-x: auto; }
.diagram img { display: block; width: 100%; min-width: 1100px; cursor: zoom-in; }
.guide .panel-footer { color: #395369; }
details + details { border-top: 1px solid var(--line); }
summary {
  display: flex; align-items: center; gap: 12px; padding: 12px 16px;
  cursor: pointer; font-weight: 600; list-style: none;
}
summary::-webkit-details-marker { display: none; }
summary span { color: var(--primary); font-size: .86rem; }
summary:hover, details[open] summary { background: var(--primary-soft); color: var(--primary); }
details[open] summary svg { transform: rotate(180deg); }
.instructions { padding: 6px 16px 10px; line-height: 1.6; }
.instructions p { margin: 8px 0; }
.instructions svg { vertical-align: middle; margin-right: 8px; }
.instructions table { width: 100%; max-width: 680px; margin: 10px 0; border-collapse: collapse; }
.instructions th, .instructions td {
  padding: 6px 10px; border: 1px solid var(--line); text-align: left; white-space: normal;
}
.instructions th { background: var(--primary-soft); }
.instructions i {
  display: inline-block; width: 20px; height: 14px; margin-right: 8px;
  vertical-align: middle; border: 1px solid #0001; border-radius: 3px;
}
</style>
