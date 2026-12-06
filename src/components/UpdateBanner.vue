<template>
  <div v-if="showBanner" class="update-banner lc-glass-pill">
    <div class="ub-info" title="点击查看更新详情" @click="store.subPage = 'updater'">
      <Download v-if="st.status === 'available' || st.status === 'downloading'" :size="15" />
      <CheckCircle2 v-else :size="15" />
      <span v-if="st.status === 'available'">
        发现阅读C 新版本 <strong>v{{ st.latestVersion }}</strong>
      </span>
      <span v-else-if="st.status === 'downloading'">
        正在下载 v{{ st.latestVersion }} · {{ st.percent ?? 0 }}%
        <small v-if="st.bytesPerSecond">({{ formatSpeed(st.bytesPerSecond) }})</small>
      </span>
      <span v-else-if="st.status === 'downloaded'">
        v{{ st.latestVersion }} 下载完成，重启即可更新
      </span>
    </div>

    <div v-if="st.status === 'downloading'" class="ub-bar">
      <div class="ub-fill" :style="{ width: `${st.percent ?? 0}%` }" />
    </div>

    <div class="ub-actions">
      <button v-if="st.status === 'available'" class="lc-btn primary sm" @click="download">
        立即下载
      </button>
      <button v-if="st.status === 'downloaded'" class="lc-btn primary sm" @click="install">
        立即重启安装
      </button>
      <button class="lc-btn ghost sm" @click="dismissed = true">稍后</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { CheckCircle2, Download } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';

const store = useAppStore();
const dismissed = ref(false);
const st = computed(() => store.updateState);

const showBanner = computed(
  () =>
    !dismissed.value &&
    store.subPage !== 'updater' &&
    (st.value.status === 'available' ||
      st.value.status === 'downloading' ||
      st.value.status === 'downloaded'),
);

function download() {
  window.legado.downloadUpdate();
}
function install() {
  window.legado.quitAndInstallUpdate();
}
function formatSpeed(bps: number) {
  if (bps > 1024 * 1024) return `${(bps / 1024 / 1024).toFixed(1)} MB/s`;
  return `${Math.round(bps / 1024)} KB/s`;
}
</script>

<style scoped>
.update-banner {
  position: fixed;
  top: calc(var(--lc-titlebar-h, 40px) + 12px);
  right: 18px;
  z-index: 70;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 14px;
  font-size: 12.5px;
}

.ub-info {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}

.ub-bar {
  width: 90px;
  height: 5px;
  border-radius: 99px;
  background: var(--lc-border);
  overflow: hidden;
}

.ub-fill {
  height: 100%;
  background: var(--lc-accent);
  transition: width 0.2s linear;
}

.ub-actions {
  display: flex;
  gap: 6px;
}
</style>
