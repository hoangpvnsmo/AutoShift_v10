import { ref, watch } from "vue";
import { api } from "./api";
import { fail, state } from "./state";
import type { PersonnelData } from "./types";

export function usePersonnel() {
  const data = ref<PersonnelData | null>(null);
  let loadVersion = 0;
  async function load() {
    const version = ++loadVersion;
    const { year, month } = state;
    if (data.value?.year !== year || data.value.month !== month) {
      data.value = null;
    }
    try {
      const result = await api<PersonnelData>(
        `/years/${year}/personnel?month=${month}`,
      );
      if (version === loadVersion) data.value = result;
    } catch (e) {
      if (version === loadVersion) fail(e);
    }
  }
  watch(() => [state.year, state.month, state.refresh], load, {
    immediate: true,
  });
  return { data, load };
}
