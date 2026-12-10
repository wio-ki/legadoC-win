<template>
  <div class="app-shell">
    <!-- 阅读C 官方壁纸背景层 -->
    <div
      v-if="store.wallpaperUrl && store.subPage !== 'reader'"
      class="wallpaper-layer"
      :style="{ backgroundImage: `url('${store.wallpaperUrl}')` }"
    />

    <TitleBar />

    <div class="app-body" :class="{ 'has-sidebar': showNav && store.settings.navLayoutMode === 'sidebar' }">
      <GlassNavShell v-if="showNav" />

      <main class="main-stage">
        <template v-if="!store.ready">
          <div class="lc-empty" style="height: 100%">
            <img src="/icon.png" alt="阅读C" style="width: 64px; height: 64px; border-radius: 16px" />
            <div>正在初始化 阅读C 桌面端...</div>
          </div>
        </template>

        <!-- 子页面（阅读器 / 书籍详情 / 搜索 / 书源 / 订阅 / AI / 设置中心） -->
        <ReaderView v-else-if="store.subPage === 'reader'" />
        <BookInfoView v-else-if="store.subPage === 'book_info'" />
        <SearchView v-else-if="store.subPage === 'search'" />
        <SourcesView v-else-if="store.subPage === 'sources'" />
        <RssView
          v-else-if="store.subPage === 'rss' || store.subPage === 'rss_sources'"
          :mode="store.subPage === 'rss_sources' ? 'manage' : 'read'"
        />
        <AiCenterView v-else-if="store.subPage === 'ai_center'" />
        <SettingsHubView v-else-if="store.subPage" />

        <!-- 4 大主标签页 -->
        <ShelfView v-else-if="store.activeTab === 'bookshelf'" />
        <DiscoverView v-else-if="store.activeTab === 'discovery'" />
        <ReadRecordView v-else-if="store.activeTab === 'read_record'" />
        <MyView v-else />
      </main>
    </div>

    <UpdateBanner />
    <CommandPalette />
    <SourceWebViewSheet :sheet="activeSourceSheet" @close="activeSourceSheet = null" />

    <!-- 全局玻璃 Toast 通知（支持自动换行、限宽、去重与手动关闭） -->
    <div class="toast-stack" role="region" aria-label="通知" aria-live="polite">
      <div
        v-for="t in store.toasts"
        :key="t.id"
        class="toast-pill lc-glass-pill"
        :class="t.kind"
        @mouseenter="store.pauseToastTimer(t.id)"
        @mouseleave="store.resumeToastTimer(t.id)"
        @focusin="store.pauseToastTimer(t.id)"
        @focusout="store.resumeToastTimer(t.id)"
      >
        <span class="toast-text">{{ t.text }}</span>
        <button
          type="button"
          class="toast-close"
          aria-label="关闭通知"
          @click="store.dismissToast(t.id)"
        >
          ×
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useAppStore } from '@/stores/appStore';
import type { SourceShowBrowserEvent } from '../shared/ipcApi';
import TitleBar from '@/components/TitleBar.vue';
import GlassNavShell from '@/components/GlassNavShell.vue';
import UpdateBanner from '@/components/UpdateBanner.vue';
import CommandPalette from '@/components/CommandPalette.vue';
import SourceWebViewSheet from '@/components/SourceWebViewSheet.vue';
import ShelfView from '@/views/ShelfView.vue';
import DiscoverView from '@/views/DiscoverView.vue';
import RssView from '@/views/RssView.vue';
import ReadRecordView from '@/views/ReadRecordView.vue';
import MyView from '@/views/MyView.vue';
import SearchView from '@/views/SearchView.vue';
import BookInfoView from '@/views/BookInfoView.vue';
import SourcesView from '@/views/SourcesView.vue';
import AiCenterView from '@/views/AiCenterView.vue';
import SettingsHubView from '@/views/SettingsHubView.vue';
import ReaderView from '@/views/ReaderView.vue';

const store = useAppStore();
const showNav = computed(() => store.ready && !store.subPage && !store.shelfMultiSelect);
const activeSourceSheet = ref<SourceShowBrowserEvent | null>(null);

function onGlobalKeyDown(ev: KeyboardEvent) {
  if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'k' || ev.key === 'K')) {
    ev.preventDefault();
    store.commandPaletteOpen = !store.commandPaletteOpen;
  } else if (ev.key === 'F11') {
    ev.preventDefault();
    void store.toggleFullscreen();
  }
}

let offSourceToast: (() => void) | null = null;
let offSourceBrowser: (() => void) | null = null;

onMounted(() => {
  store.bootstrap();
  window.addEventListener('keydown', onGlobalKeyDown);
  offSourceToast = window.legado.onSourceToast((ev) => {
    store.toast(ev.message, 'info', ev.long ? 4200 : 2600);
  });
  offSourceBrowser = window.legado.onSourceShowBrowser((ev) => {
    activeSourceSheet.value = ev;
  });
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeyDown);
  offSourceToast?.();
  offSourceBrowser?.();
});
</script>

<style scoped>
.app-shell {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.wallpaper-layer {
  position: fixed;
  inset: 0;
  background-size: cover;
  background-position: center;
  opacity: 0.42;
  pointer-events: none;
  z-index: 0;
}

.app-body {
  position: relative;
  z-index: 1;
  flex: 1;
  min-height: 0;
  display: flex;
}

.main-stage {
  flex: 1;
  min-width: 0;
  min-height: 0;
  position: relative;
}

.toast-stack {
  position: fixed;
  top: calc(var(--lc-titlebar-h, 40px) + 12px);
  left: 50%;
  transform: translateX(-50%);
  width: min(560px, calc(100vw - 32px));
  z-index: 120;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}

.toast-pill {
  pointer-events: auto;
  display: inline-flex;
  align-items: flex-start;
  gap: 10px;
  max-width: 100%;
  padding: 9px 12px 9px 16px;
  border-radius: 16px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.45;
  text-align: left;
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.toast-text {
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.toast-close {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  margin-top: -1px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  opacity: 0.6;
  font-size: 15px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.toast-close:hover,
.toast-close:focus-visible {
  opacity: 1;
  background: rgba(128, 128, 128, 0.16);
}

.toast-pill.success {
  color: var(--lc-success);
}

.toast-pill.error {
  color: var(--lc-danger);
}

@media (prefers-reduced-motion: reduce) {
  .toast-pill {
    transition: none;
  }
}
</style>
