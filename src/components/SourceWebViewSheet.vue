<template>
  <Teleport to="body">
    <div v-if="sheet" class="swv-mask" @click.self="close">
      <section class="swv-sheet lc-surface" :class="{ wide: isWide }" @click.stop>
        <!-- 独立顶栏（绝不遮挡网页右上角内容） -->
        <header class="swv-head">
          <div class="swv-head-left">
            <button class="lc-icon-btn sm-btn" title="后退" @click="goBack">
              <ArrowLeft :size="16" />
            </button>
            <button class="lc-icon-btn sm-btn" title="刷新" @click="reload">
              <RefreshCw :size="15" :class="{ spin: loading }" />
            </button>
            <div class="swv-title-wrap">
              <div class="swv-title">{{ displayTitle }}</div>
              <div v-if="displayHost" class="swv-host">{{ displayHost }}</div>
            </div>
          </div>

          <div class="swv-head-right">
            <button
              class="lc-icon-btn sm-btn"
              :title="isWide ? '标准宽度' : '宽屏展开'"
              @click="isWide = !isWide"
            >
              <Minimize2 v-if="isWide" :size="15" />
              <Maximize2 v-else :size="15" />
            </button>
            <button
              v-if="isHttpUrl"
              class="lc-icon-btn sm-btn"
              title="在独立窗口打开"
              @click="openInWindow"
            >
              <ExternalLink :size="15" />
            </button>
            <button class="lc-icon-btn sm-btn" title="关闭 (Esc)" @click="close">
              <X :size="17" />
            </button>
          </div>
        </header>

        <div class="swv-body">
          <div v-if="loading" class="swv-loading-bar" />
          <webview
            v-if="webviewSrc"
            ref="webviewRef"
            :key="webviewKey"
            :src="webviewSrc"
            partition="persist:legadoc-sources"
            allowpopups
            class="swv-webview"
          />
        </div>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ArrowLeft, ExternalLink, Maximize2, Minimize2, RefreshCw, X } from 'lucide-vue-next';
import type { SourceShowBrowserEvent } from '../../shared/ipcApi';

interface WebviewElement extends HTMLElement {
  src: string;
  canGoBack?: () => boolean;
  goBack?: () => void;
  reload?: () => void;
  getTitle?: () => string;
  getURL?: () => string;
  addEventListener: HTMLElement['addEventListener'];
  removeEventListener: HTMLElement['removeEventListener'];
}

const props = defineProps<{
  sheet: SourceShowBrowserEvent | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const webviewRef = ref<WebviewElement | null>(null);
const loading = ref(false);
const isWide = ref(false);
const pageTitle = ref('');
const webviewKey = ref(0);

const isHttpUrl = computed(() => Boolean(props.sheet?.url && /^https?:\/\//i.test(props.sheet.url.trim())));

const webviewSrc = computed(() => {
  if (!props.sheet) return '';
  const url = (props.sheet.url || '').trim();
  // Prefer live HTTP(S) URL so window.location.search, localStorage & relative APIs work 100% natively!
  if (/^https?:\/\//i.test(url)) return url;
  if (props.sheet.html) {
    const bytes = new TextEncoder().encode(props.sheet.html);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return `data:text/html;charset=utf-8;base64,${btoa(bin)}`;
  }
  if (/^data:text\/html;base64,/i.test(url)) {
    return url.replace(/^data:text\/html;base64,/i, 'data:text/html;charset=utf-8;base64,');
  }
  return url;
});

const displayTitle = computed(() => pageTitle.value || props.sheet?.title || '评论 / 详情');

const displayHost = computed(() => {
  const url = props.sheet?.url || '';
  if (!/^https?:\/\//i.test(url)) return '';
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
});

let detachListeners: (() => void) | null = null;

function bindWebviewEvents() {
  detachListeners?.();
  detachListeners = null;
  const el = webviewRef.value;
  if (!el) return;

  const onStart = () => {
    loading.value = true;
  };
  const onStop = () => {
    loading.value = false;
    try {
      const t = el.getTitle?.();
      if (t && !t.startsWith('http')) pageTitle.value = t;
    } catch {
      // ignore
    }
  };
  const onTitle = (ev: Event) => {
    const t = (ev as CustomEvent & { title?: string }).title;
    if (t && !t.startsWith('http')) pageTitle.value = t;
  };
  const onFail = () => {
    loading.value = false;
  };

  el.addEventListener('did-start-loading', onStart);
  el.addEventListener('did-stop-loading', onStop);
  el.addEventListener('page-title-updated', onTitle);
  el.addEventListener('did-fail-load', onFail);

  detachListeners = () => {
    el.removeEventListener('did-start-loading', onStart);
    el.removeEventListener('did-stop-loading', onStop);
    el.removeEventListener('page-title-updated', onTitle);
    el.removeEventListener('did-fail-load', onFail);
  };
}

watch(
  () => props.sheet,
  async (val) => {
    pageTitle.value = '';
    loading.value = Boolean(val);
    if (val) {
      webviewKey.value++;
      await nextTick();
      bindWebviewEvents();
    } else {
      detachListeners?.();
      detachListeners = null;
    }
  },
);

function goBack() {
  const el = webviewRef.value;
  if (el?.canGoBack?.()) el.goBack?.();
}

function reload() {
  webviewRef.value?.reload?.();
}

function openInWindow() {
  if (!props.sheet?.url) return;
  void window.legado.openSourceLoginBrowser(props.sheet.url, displayTitle.value);
}

function close() {
  emit('close');
}

function onKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && props.sheet) {
    ev.stopPropagation();
    close();
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown, true);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown, true);
  detachListeners?.();
});
</script>

<style scoped>
.swv-mask {
  position: fixed;
  inset: var(--lc-titlebar-h, 40px) 0 0 0;
  z-index: 110;
  background: rgba(10, 14, 24, 0.34);
  backdrop-filter: blur(2px);
  display: flex;
  justify-content: flex-end;
  padding: 10px;
}

.swv-sheet {
  width: min(520px, 92vw);
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: calc(16px * var(--lc-corner-scale));
  background: rgba(var(--lc-surface-rgb), 0.96);
  box-shadow: var(--lc-shadow-md);
  transition: width 0.2s ease;
}

.swv-sheet.wide {
  width: min(860px, 95vw);
}

.swv-head {
  height: 46px;
  padding: 0 10px;
  border-bottom: 1px solid var(--lc-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

.swv-head-left,
.swv-head-right {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.swv-head-left {
  flex: 1;
}

.swv-title-wrap {
  min-width: 0;
  margin-left: 4px;
}

.swv-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--lc-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.swv-host {
  font-size: 11px;
  color: var(--lc-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sm-btn {
  width: 30px;
  height: 30px;
}

.swv-body {
  position: relative;
  flex: 1;
  min-height: 0;
  background: var(--lc-bg);
}

.swv-loading-bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  z-index: 2;
  background: linear-gradient(90deg, transparent, var(--lc-accent), transparent);
  animation: swvSlide 1.1s linear infinite;
}

@keyframes swvSlide {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(100%);
  }
}

.spin {
  animation: swvSpin 0.9s linear infinite;
}

@keyframes swvSpin {
  to {
    transform: rotate(360deg);
  }
}

.swv-webview {
  width: 100%;
  height: 100%;
  border: none;
  display: flex;
}
</style>
