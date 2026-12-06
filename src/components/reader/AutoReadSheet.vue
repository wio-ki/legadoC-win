<template>
  <div class="sheet-backdrop" @click.self="$emit('close')">
    <!-- 1:1 复刻 dialog_auto_read.xml + AutoReadDialog.kt -->
    <section class="auto-sheet">
      <div class="sheet-inner">
        <!-- 模式单选：连续滚动 / 定时翻页 -->
        <div class="ar-mode-group" role="radiogroup" aria-label="自动翻页模式">
          <label class="ar-radio">
            <input
              type="radio"
              name="autoReadMode"
              value="scroll"
              :checked="store.settings.autoReadMode !== 'timed'"
              @change="setMode('scroll')"
            />
            <span>连续滚动</span>
          </label>
          <label class="ar-radio">
            <input
              type="radio"
              name="autoReadMode"
              value="timed"
              :checked="store.settings.autoReadMode === 'timed'"
              @change="setMode('timed')"
            />
            <span>定时翻页</span>
          </label>
        </div>

        <!-- 速度区：自动翻页速度 / 翻页间隔 + %ds + 1..120 SeekBar -->
        <div class="ar-speed-head">
          <span class="ar-speed-title">
            {{ store.settings.autoReadMode === 'timed' ? '翻页间隔' : '自动翻页速度' }}
          </span>
          <span class="ar-speed-val">{{ speedVal }}s</span>
        </div>
        <div class="ar-slider-wrap">
          <input
            type="range"
            min="1"
            max="120"
            :value="speedVal"
            @input="onSpeedInput"
          />
        </div>

        <!-- 底栏 4 按钮：目录 / 主菜单 / 停止 / 设置 -->
        <div class="ar-actions">
          <button class="ar-act-btn" @click="$emit('open-toc')">
            <List :size="20" />
            <span>目录</span>
          </button>
          <button class="ar-act-btn" @click="$emit('open-main-menu')">
            <Menu :size="20" />
            <span>主菜单</span>
          </button>
          <button class="ar-act-btn stop" @click="$emit('stop')">
            <Square :size="19" />
            <span>停止</span>
          </button>
          <button class="ar-act-btn" @click="$emit('open-anim-setting')">
            <Settings :size="20" />
            <span>设置</span>
          </button>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { List, Menu, Settings, Square } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';

defineEmits<{
  (e: 'close'): void;
  (e: 'open-toc'): void;
  (e: 'open-main-menu'): void;
  (e: 'stop'): void;
  (e: 'open-anim-setting'): void;
}>();

const store = useAppStore();

const speedVal = computed(() =>
  Math.max(1, Math.min(120, Math.round(store.settings.autoReadSpeed || 10))),
);

function setMode(mode: 'scroll' | 'timed') {
  void store.saveSettings({ autoReadMode: mode });
}

function onSpeedInput(ev: Event) {
  const val = Math.max(1, Math.min(120, Number((ev.target as HTMLInputElement).value) || 10));
  void store.saveSettings({ autoReadSpeed: val });
}
</script>

<style scoped>
.sheet-backdrop {
  position: fixed;
  inset: var(--lc-titlebar-h, 40px) 0 0 0;
  z-index: 65;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background: transparent;
}

.auto-sheet {
  background: rgba(var(--lc-surface-rgb), var(--rd-panel-alpha, 0.94));
  backdrop-filter: blur(22px) saturate(1.45);
  -webkit-backdrop-filter: blur(22px) saturate(1.45);
  border-top: 1px solid var(--lc-border);
  border-top-left-radius: 18px;
  border-top-right-radius: 18px;
  box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.16);
  color: var(--lc-text);
}

.sheet-inner {
  max-width: 720px;
  margin: 0 auto;
  padding: 14px 20px 16px;
}

.ar-mode-group {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  padding: 4px 6px 8px;
}

.ar-radio {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
}

.ar-speed-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 6px 4px;
  font-size: 14px;
}

.ar-speed-val {
  font-weight: 700;
  color: var(--lc-accent);
}

.ar-slider-wrap {
  padding: 4px 10px 12px;
}

.ar-slider-wrap input {
  width: 100%;
  accent-color: var(--lc-accent);
  cursor: pointer;
}

.ar-actions {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  padding-top: 4px;
}

.ar-act-btn {
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 8px 4px;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.ar-act-btn:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.ar-act-btn.stop:hover {
  color: var(--lc-danger);
}
</style>
