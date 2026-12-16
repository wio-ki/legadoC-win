<template>
  <!-- 全屏 / 沉浸隐藏顶栏时的上边缘 6px 悬停唤出热区（不占布局高度，零留白） -->
  <div
    v-if="store.titleBarAutoHide"
    class="tb-hover-sensor"
    @mouseenter="onSensorEnter"
  />

  <header
    class="titlebar lc-drag-region"
    :class="{
      'is-auto-hide': store.titleBarAutoHide,
      'is-revealed': !store.titleBarAutoHide || hoverRevealed,
    }"
    @mouseenter="onBarEnter"
    @mouseleave="onBarLeave"
  >
    <div class="tb-left">
      <img src="/icon.png" alt="阅读C" class="tb-logo" />
      <span class="tb-title">阅读C</span>
      <span class="tb-ver">v{{ store.appInfo.version }}</span>
      <button
        v-if="store.isFullscreen"
        class="tb-exit-fs lc-no-drag"
        title="退出全屏 (F11)"
        @click="toggleFullscreen"
      >
        <Shrink :size="12" />
        <span>退出全屏 (F11)</span>
      </button>
      <button
        v-if="store.updateState.status === 'available' || store.updateState.status === 'downloaded'"
        class="tb-update-pill lc-no-drag"
        @click="store.subPage = 'updater'"
      >
        <Sparkles :size="12" />
        <span>
          {{
            store.updateState.status === 'downloaded'
              ? `v${store.updateState.latestVersion} 已就绪 · 点击更新`
              : `新版本 v${store.updateState.latestVersion}`
          }}
        </span>
      </button>
    </div>

    <div class="tb-right lc-no-drag">
      <button
        class="lc-icon-btn"
        title="全局命令面板 (Ctrl+K)"
        @click="store.commandPaletteOpen = true"
      >
        <Command :size="15" />
      </button>

      <button
        class="lc-icon-btn"
        :class="{ 'is-active': store.miniMode }"
        title="摸鱼迷你置顶浮窗模式"
        @click="store.toggleMiniMode()"
      >
        <Minimize2 v-if="!store.miniMode" :size="15" />
        <Maximize2 v-else :size="15" />
      </button>

      <button
        class="lc-icon-btn"
        :title="store.effectiveTheme === 'dark' ? '切换日间模式' : '切换夜间模式'"
        @click="toggleTheme"
      >
        <Sun v-if="store.effectiveTheme === 'dark'" :size="16" />
        <Moon v-else :size="16" />
      </button>

      <button
        class="lc-icon-btn"
        :class="{ 'is-active': store.settings.navLayoutMode === 'sidebar' }"
        :title="store.settings.navLayoutMode === 'floating' ? '切换左侧玻璃侧边栏' : '切换悬浮液态玻璃底栏'"
        @click="toggleNavLayout"
      >
        <PanelLeft v-if="store.settings.navLayoutMode === 'floating'" :size="16" />
        <PanelBottom v-else :size="16" />
      </button>

      <button
        class="lc-icon-btn"
        :class="{ 'is-active': store.settings.alwaysOnTop }"
        title="窗口置顶"
        @click="togglePin"
      >
        <Pin :size="15" />
      </button>

      <button
        class="lc-icon-btn"
        :class="{ 'is-active': store.isFullscreen }"
        :title="store.isFullscreen ? '退出沉浸全屏 (F11)' : '沉浸全屏模式 (F11 · 自动隐藏顶栏)'"
        @click="toggleFullscreen"
      >
        <Shrink v-if="store.isFullscreen" :size="15" />
        <Expand v-else :size="15" />
      </button>

      <div class="tb-divider" />

      <button class="tb-win-btn" title="最小化" @click="minimize">
        <Minus :size="14" />
      </button>
      <button
        class="tb-win-btn"
        :title="store.isMaximized ? '还原' : '最大化'"
        @click="maximize"
      >
        <Copy v-if="store.isMaximized" :size="12" />
        <Square v-else :size="12" />
      </button>
      <button class="tb-win-btn close" title="关闭（托盘隐藏）" @click="closeWin">
        <X :size="15" />
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import {
  Command,
  Copy,
  Expand,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  PanelBottom,
  PanelLeft,
  Pin,
  Shrink,
  Sparkles,
  Square,
  Sun,
  X,
} from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';

const store = useAppStore();
const hoverRevealed = ref(false);
let hideTimer: ReturnType<typeof setTimeout> | null = null;

function clearHideTimer() {
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
}

function onSensorEnter() {
  clearHideTimer();
  hoverRevealed.value = true;
}

function onBarEnter() {
  clearHideTimer();
  if (store.titleBarAutoHide) hoverRevealed.value = true;
}

function onBarLeave() {
  if (!store.titleBarAutoHide) return;
  clearHideTimer();
  hideTimer = setTimeout(() => {
    hoverRevealed.value = false;
  }, 240);
}

function onGlobalMouseMove(ev: MouseEvent) {
  if (!store.titleBarAutoHide || !hoverRevealed.value) return;
  if (ev.clientY <= 48) {
    clearHideTimer();
  } else if (!hideTimer) {
    hideTimer = setTimeout(() => {
      hoverRevealed.value = false;
      hideTimer = null;
    }, 240);
  }
}

watch(
  () => store.titleBarAutoHide,
  (hidden) => {
    clearHideTimer();
    if (hidden) {
      hoverRevealed.value = false;
      window.addEventListener('mousemove', onGlobalMouseMove, { passive: true });
    } else {
      window.removeEventListener('mousemove', onGlobalMouseMove);
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  clearHideTimer();
  window.removeEventListener('mousemove', onGlobalMouseMove);
});

function toggleFullscreen() {
  void store.toggleFullscreen();
}

function toggleTheme() {
  const next = store.effectiveTheme === 'dark' ? 'light' : 'dark';
  store.saveSettings({ themeMode: next });
}

function toggleNavLayout() {
  const next = store.settings.navLayoutMode === 'floating' ? 'sidebar' : 'floating';
  store.saveSettings({ navLayoutMode: next });
}

function togglePin() {
  const next = !store.settings.alwaysOnTop;
  window.legado.setAlwaysOnTop(next);
  store.saveSettings({ alwaysOnTop: next });
}

function minimize() {
  window.legado.windowMinimize();
}
function maximize() {
  window.legado.windowMaximize();
}
function closeWin() {
  window.legado.windowClose();
}
</script>

<style scoped>
.tb-hover-sensor {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: 7px;
  z-index: 95;
  background: transparent;
}

.titlebar {
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px 0 14px;
  background: rgba(var(--lc-surface-rgb), calc(var(--lc-surface-alpha) * 0.85));
  backdrop-filter: blur(var(--lc-glass-blur));
  border-bottom: 1px solid var(--lc-border);
  flex-shrink: 0;
  z-index: 40;
}

.titlebar.is-auto-hide {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 96;
  background: rgba(var(--lc-surface-rgb), 0.92);
  box-shadow: var(--lc-shadow-sm);
  transform: translateY(-100%);
  opacity: 0;
  pointer-events: none;
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease;
}

.titlebar.is-auto-hide.is-revealed {
  transform: translateY(0);
  opacity: 1;
  pointer-events: auto;
}

.tb-exit-fs {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid color-mix(in srgb, var(--lc-accent) 40%, transparent);
  border-radius: 999px;
  padding: 2px 9px;
  font-size: 11.5px;
  font-weight: 600;
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
  cursor: pointer;
}

.tb-exit-fs:hover {
  background: var(--lc-accent);
  color: #ffffff;
}

.tb-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tb-logo {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  object-fit: cover;
}

.tb-title {
  font-size: 13.5px;
  font-weight: 700;
  letter-spacing: 0.4px;
}

.tb-ver {
  font-size: 11px;
  color: var(--lc-text-muted);
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
  font-weight: 600;
}

.tb-update-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 11.5px;
  font-weight: 600;
  background: linear-gradient(135deg, #0a84ff, #5ac8fa);
  color: #fff;
  cursor: pointer;
}

.tb-right {
  display: flex;
  align-items: center;
  gap: 2px;
}

.is-active {
  color: var(--lc-accent);
  background: var(--lc-accent-soft);
}

.tb-divider {
  width: 1px;
  height: 16px;
  background: var(--lc-border);
  margin: 0 6px;
}

.tb-win-btn {
  width: 34px;
  height: 30px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--lc-text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}

.tb-win-btn:hover {
  background: rgba(128, 128, 128, 0.16);
  color: var(--lc-text);
}

.tb-win-btn.close:hover {
  background: #e53935;
  color: #ffffff;
}
</style>
