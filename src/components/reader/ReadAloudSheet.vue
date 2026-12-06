<template>
  <div class="sheet-backdrop" @click.self="$emit('close')">
    <!-- 1:1 复刻 dialog_read_aloud.xml + ReadAloudDialog.kt (5 行结构) -->
    <section class="aloud-sheet">
      <div class="sheet-inner">
        <!-- 第 1 行：播控行（上一章 | 上一句 · 播放/暂停 · 听书页♪ · 停止 · 下一句 | 下一章） -->
        <div class="ra-transport">
          <button class="ra-chap-btn" @click="$emit('prev-chapter')">上一章</button>

          <div class="ra-controls">
            <button class="ra-icon-btn" title="上一句" @click="$emit('prev-sentence')">
              <SkipBack :size="20" />
            </button>
            <button
              class="ra-icon-btn play"
              :title="!playing || paused ? '继续朗读' : '暂停朗读'"
              @click="$emit('toggle-play')"
            >
              <Play v-if="!playing || paused" :size="22" />
              <Loader2 v-else-if="loading" :size="22" class="spin" />
              <Pause v-else :size="22" />
            </button>
            <button class="ra-icon-btn" title="进入沉浸听书页" @click="$emit('open-immersive')">
              <Music :size="20" />
            </button>
            <button class="ra-icon-btn" title="停止朗读" @click="$emit('stop')">
              <Square :size="18" />
            </button>
            <button class="ra-icon-btn" title="下一句" @click="$emit('next-sentence')">
              <SkipForward :size="20" />
            </button>
          </div>

          <button class="ra-chap-btn" @click="$emit('next-chapter')">下一章</button>
        </div>

        <!-- 第 2 行：朗读进度行（段 N / 总段数 或 00:00 / 00:00） -->
        <div class="ra-row">
          <span class="ra-time">{{ progressStartLabel }}</span>
          <input
            type="range"
            class="ra-slider"
            :min="0"
            :max="Math.max(0, totalParagraphs - 1)"
            :value="Math.max(0, currentParagraph)"
            @change="onProgressChange"
          />
          <span class="ra-time">{{ progressEndLabel }}</span>
        </div>

        <!-- 第 3 行：定时停止行（0..180 分钟，点击右侧弹快捷预设） -->
        <div class="ra-row">
          <Clock :size="18" class="ra-row-icon" />
          <input
            type="range"
            class="ra-slider"
            min="0"
            max="180"
            step="5"
            :value="timerMinutes"
            @input="onTimerSlide"
          />
          <button class="ra-timer-btn" @click="timerPresetsOpen = !timerPresetsOpen">
            {{ remainingTimerSec > 0 ? formatClock(remainingTimerSec) : `${timerMinutes} 分钟` }}
          </button>
        </div>

        <div v-if="timerPresetsOpen" class="ra-presets">
          <button
            v-for="m in [0, 5, 10, 15, 30, 60, 90, 180]"
            :key="m"
            class="lc-chip"
            :class="{ active: timerMinutes === m }"
            @click="pickTimerPreset(m)"
          >
            {{ m === 0 ? '关闭' : `${m}分钟` }}
          </button>
        </div>

        <!-- 第 4 行：朗读语速（0.5..5.0 + 跟随系统开关 + 减/滑条/加） -->
        <div class="ra-speed-head">
          <div class="ra-speed-label">
            <span>朗读语速</span>
            <strong>{{ store.settings.ttsRate.toFixed(1) }}</strong>
          </div>
          <label class="ra-follow-sys">
            <span>跟随系统</span>
            <input
              type="checkbox"
              :checked="store.settings.ttsFollowSystemRate"
              @change="toggleFollowSys(($event.target as HTMLInputElement).checked)"
            />
          </label>
        </div>

        <div class="ra-row">
          <button class="ra-step-btn" title="语速减" @click="adjustRate(-0.1)">
            <Minus :size="16" />
          </button>
          <input
            type="range"
            class="ra-slider"
            min="0.5"
            max="5.0"
            step="0.1"
            :disabled="store.settings.ttsFollowSystemRate"
            :value="store.settings.ttsRate"
            @input="onRateSlide"
          />
          <button class="ra-step-btn" title="语速加" @click="adjustRate(0.1)">
            <Plus :size="16" />
          </button>
        </div>

        <!-- 第 5 行：底栏操作行（当前引擎 / AI 角色 / TTS缓存 / 后台 / 设置） -->
        <div class="ra-actions">
          <button class="ra-act-btn" @click="$emit('choose-engine')">
            <Volume2 :size="19" />
            <span>当前引擎</span>
            <span class="ra-act-sub">{{ engineLabel }}</span>
          </button>
          <button
            class="ra-act-btn"
            :class="{ active: store.settings.ttsMultiRoleEnabled }"
            @click="$emit('open-ai-role')"
          >
            <Users :size="19" />
            <span>AI 角色</span>
          </button>
          <button class="ra-act-btn" @click="$emit('cache-tts')">
            <Download :size="19" />
            <span>TTS缓存</span>
          </button>
          <button class="ra-act-btn" @click="$emit('to-backstage')">
            <EyeOff :size="19" />
            <span>后台</span>
          </button>
          <button class="ra-act-btn" @click="$emit('open-tts-setting')">
            <Settings :size="19" />
            <span>设置</span>
          </button>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Clock,
  Download,
  EyeOff,
  Loader2,
  Minus,
  Music,
  Pause,
  Play,
  Plus,
  Settings,
  SkipBack,
  SkipForward,
  Square,
  Users,
  Volume2,
} from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';

const props = defineProps<{
  playing: boolean;
  paused: boolean;
  loading: boolean;
  currentParagraph: number;
  totalParagraphs: number;
  remainingTimerSec: number;
  activeEngineLabel?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'prev-chapter'): void;
  (e: 'next-chapter'): void;
  (e: 'prev-sentence'): void;
  (e: 'next-sentence'): void;
  (e: 'toggle-play'): void;
  (e: 'stop'): void;
  (e: 'seek-paragraph', index: number): void;
  (e: 'set-timer', minutes: number): void;
  (e: 'open-immersive'): void;
  (e: 'choose-engine'): void;
  (e: 'open-ai-role'): void;
  (e: 'cache-tts'): void;
  (e: 'to-backstage'): void;
  (e: 'open-tts-setting'): void;
}>();

const store = useAppStore();
const timerPresetsOpen = ref(false);

const timerMinutes = computed(() => store.settings.ttsTimerMinutes || 0);

const progressStartLabel = computed(() => `段 ${Math.max(1, props.currentParagraph + 1)}`);
const progressEndLabel = computed(() => `段 ${Math.max(1, props.totalParagraphs)}`);

const engineLabel = computed(() => {
  if (props.activeEngineLabel) return props.activeEngineLabel;
  const e = store.settings.ttsEngine;
  if (e === 'edge') return 'Edge 神经语音';
  if (e === 'script') {
    const sc = store.ttsScriptEngines.find((x) => x.id === store.settings.ttsScriptEngineId);
    return sc ? `V2 · ${sc.name}` : 'V2 脚本引擎';
  }
  if (e === 'http') return 'HTTP TTS';
  if (e === 'openai') return 'OpenAI TTS';
  if (e === 'source_audio') return '书源音频';
  return '系统 TTS';
});

function formatClock(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function onProgressChange(ev: Event) {
  const idx = Number((ev.target as HTMLInputElement).value);
  if (Number.isFinite(idx)) emit('seek-paragraph', idx);
}

function onTimerSlide(ev: Event) {
  const m = Number((ev.target as HTMLInputElement).value) || 0;
  void store.saveSettings({ ttsTimerMinutes: m });
  emit('set-timer', m);
}

function pickTimerPreset(m: number) {
  timerPresetsOpen.value = false;
  void store.saveSettings({ ttsTimerMinutes: m });
  emit('set-timer', m);
}

function toggleFollowSys(checked: boolean) {
  void store.saveSettings({
    ttsFollowSystemRate: checked,
    ...(checked ? { ttsRate: 1.0 } : {}),
  });
}

function onRateSlide(ev: Event) {
  const val = Math.round(Number((ev.target as HTMLInputElement).value) * 10) / 10;
  void store.saveSettings({ ttsRate: Math.max(0.5, Math.min(5.0, val)) });
}

function adjustRate(delta: number) {
  const next = Math.round((store.settings.ttsRate + delta) * 10) / 10;
  void store.saveSettings({
    ttsFollowSystemRate: false,
    ttsRate: Math.max(0.5, Math.min(5.0, next)),
  });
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
  background: rgba(0, 0, 0, 0.1);
}

.aloud-sheet {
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
  max-width: 740px;
  margin: 0 auto;
  padding: 14px 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ra-transport {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 0;
}

.ra-chap-btn {
  border: none;
  background: transparent;
  color: var(--lc-text);
  font-size: 13.5px;
  font-weight: 600;
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
}

.ra-chap-btn:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.ra-controls {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ra-icon-btn {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: none;
  background: transparent;
  color: var(--lc-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.ra-icon-btn:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.ra-icon-btn.play {
  width: 44px;
  height: 44px;
  background: var(--lc-accent);
  color: #fff;
}

.ra-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 2px 4px;
}

.ra-time {
  font-size: 12px;
  color: var(--lc-text-secondary);
  min-width: 48px;
  text-align: center;
}

.ra-slider {
  flex: 1;
  accent-color: var(--lc-accent);
  cursor: pointer;
}

.ra-row-icon {
  color: var(--lc-text-secondary);
  flex-shrink: 0;
}

.ra-timer-btn {
  border: none;
  background: transparent;
  color: var(--lc-text);
  font-size: 12.5px;
  font-weight: 600;
  min-width: 64px;
  text-align: right;
  cursor: pointer;
}

.ra-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px 0;
}

.ra-speed-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 4px 0;
  font-size: 13.5px;
}

.ra-speed-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ra-follow-sys {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
  cursor: pointer;
}

.ra-step-btn {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.72);
  color: var(--lc-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.ra-actions {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--lc-border);
}

.ra-act-btn {
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 8px 4px;
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-size: 12px;
  cursor: pointer;
}

.ra-act-btn:hover,
.ra-act-btn.active {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.ra-act-sub {
  font-size: 11px;
  color: var(--lc-text-secondary);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
