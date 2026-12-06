<template>
  <!-- 1:1 复刻阅读C 沉浸听书页 & AudioPlayActivity（docs/14.png：同时支持文本 TTS 沉浸听书 & 书源原生有声书播放） -->
  <div class="immersive-audio">
    <div
      class="ia-bg"
      :style="coverUrl ? { backgroundImage: `url('${coverUrl}')` } : undefined"
    />
    <div class="ia-scrim" />

    <!-- 隐藏的双槽位书源有声音频标签（主槽播放当前集，副槽静默预缓冲下一集，连播无缝秒切） -->
    <template v-if="isSourceAudio">
      <audio
        ref="audioSlot0Ref"
        preload="auto"
        @loadedmetadata="onAudioSlotMeta(0)"
        @timeupdate="onAudioSlotTime(0)"
        @play="onAudioSlotPlay(0)"
        @pause="onAudioSlotPause(0)"
        @waiting="onAudioSlotWaiting(0)"
        @playing="onAudioSlotPlaying(0)"
        @canplay="onAudioSlotCanPlay(0)"
        @ended="onAudioSlotEnded(0)"
        @error="onAudioSlotError(0)"
      />
      <audio
        ref="audioSlot1Ref"
        preload="auto"
        @loadedmetadata="onAudioSlotMeta(1)"
        @timeupdate="onAudioSlotTime(1)"
        @play="onAudioSlotPlay(1)"
        @pause="onAudioSlotPause(1)"
        @waiting="onAudioSlotWaiting(1)"
        @playing="onAudioSlotPlaying(1)"
        @canplay="onAudioSlotCanPlay(1)"
        @ended="onAudioSlotEnded(1)"
        @error="onAudioSlotError(1)"
      />
    </template>

    <!-- 顶栏 -->
    <header class="ia-topbar">
      <button class="ia-icon-btn" title="返回" @click="$emit('close')">
        <ArrowLeft :size="20" />
      </button>
      <div class="ia-meta">
        <div class="ia-book-name">{{ book?.name }}</div>
        <div class="ia-ch-title">
          {{ chapterTitle }}
          <span v-if="!isSourceAudio && currentSpeaker"> · {{ currentSpeaker }}</span>
          <span v-else-if="isSourceAudio && (loading || audioBuffering)"> · {{ loading ? '解析音频中...' : '缓冲中...' }}</span>
        </div>
      </div>
      <button
        v-if="isSourceAudio"
        class="ia-icon-btn"
        title="刷新音频链接"
        @click="$emit('refresh-chapter')"
      >
        <RefreshCw :size="18" />
      </button>
      <button
        v-if="isSourceAudio"
        class="ia-icon-btn"
        title="书籍详情"
        @click="$emit('open-book-info')"
      >
        <Info :size="18" />
      </button>
      <button
        v-else
        class="ia-icon-btn"
        title="朗读设置"
        @click="$emit('open-aloud-sheet')"
      >
        <SlidersHorizontal :size="19" />
      </button>
    </header>

    <!-- 主区：旋转唱片封面 + 同步字幕/段评（纯有声无字幕时居中展示唱片） -->
    <div class="ia-body" :class="{ 'disc-only': isSourceAudio && !paragraphs.length }">
      <div class="ia-disc-col">
        <div class="ia-disc" :class="{ spinning: effectivePlaying && !effectivePaused }">
          <img v-if="coverUrl" :src="coverUrl" alt="" />
          <div v-else class="ia-disc-fallback">{{ book?.name?.slice(0, 2) || '听书' }}</div>
        </div>
        <div class="ia-badge-row">
          <span class="ia-pill">{{ isSourceAudio ? '书源原生有声' : engineLabel }}</span>
          <span class="ia-pill">{{ effectiveRate.toFixed(2).replace(/\.00$/, '.0') }}x</span>
          <span v-if="effectiveTimerSec > 0" class="ia-pill">
            定时 {{ formatClock(effectiveTimerSec) }}
          </span>
        </div>
        <div v-if="isSourceAudio && !paragraphs.length" class="ia-audio-sub">
          {{ book?.author || book?.originName || '' }}
        </div>
        <div v-if="isSourceAudio && effectiveAudioError" class="ia-audio-err">
          <span>{{ effectiveAudioError }}</span>
          <button class="ia-retry-btn" @click="$emit('refresh-chapter')">刷新音频链接</button>
        </div>
        <div v-if="isSourceAudio" class="ia-vol-row">
          <button class="ia-vol-btn" :title="audioMuted ? '取消静音' : '静音'" @click="toggleAudioMute">
            <VolumeX v-if="audioMuted || audioVolume === 0" :size="16" />
            <Volume2 v-else :size="16" />
          </button>
          <input
            type="range"
            class="ia-vol-slider"
            min="0"
            max="1"
            step="0.05"
            :value="audioMuted ? 0 : audioVolume"
            @input="onAudioVolumeInput"
          />
          <span class="ia-vol-pct">{{ audioMuted ? '0%' : `${Math.round(audioVolume * 100)}%` }}</span>
        </div>
      </div>

      <div v-if="!isSourceAudio || paragraphs.length" ref="lyricRef" class="ia-lyrics lc-scroll">
        <div
          v-for="p in paragraphs"
          :key="p.index"
          :data-p="p.index"
          class="ia-line"
          :class="{ active: !isSourceAudio && p.index === currentParagraph }"
          @click="!isSourceAudio && $emit('seek-paragraph', p.index)"
        >
          <span class="ia-line-text">{{ p.text }}</span>
          <button
            v-if="p.bubbles.length"
            class="ia-bubble"
            @click.stop="$emit('open-review', p)"
          >
            {{ p.bubbles[0]?.label || p.bubbles.reduce((s, b) => s + (b.count || 0), 0) || p.bubbles.length }}
          </button>
        </div>
        <div v-if="!paragraphs.length" class="ia-empty">暂无可朗读文本</div>
      </div>
    </div>

    <!-- 底部进度条（两侧含上一章 / 下一章，1:1 对齐 docs/14.png） + 7 键播控栏 -->
    <footer class="ia-footer">
      <div class="ia-progress-row">
        <button class="ia-mini-btn" title="上一章" @click="$emit('prev-chapter')">
          <SkipBack :size="16" />
        </button>

        <template v-if="isSourceAudio">
          <span class="ia-time">{{ formatClock(Math.floor(audioCurrentTime)) }}</span>
          <input
            type="range"
            min="0"
            :max="audioDuration || 100"
            step="0.5"
            :value="audioCurrentTime"
            @input="onAudioSeek"
          />
          <span class="ia-time">{{ formatClock(Math.floor(audioDuration)) }}</span>
        </template>

        <template v-else>
          <span class="ia-time">段 {{ Math.max(1, currentParagraph + 1) }}</span>
          <input
            type="range"
            min="0"
            :max="Math.max(0, paragraphs.length - 1)"
            :value="Math.max(0, currentParagraph)"
            @change="onSlide"
          />
          <span class="ia-time">段 {{ Math.max(1, paragraphs.length) }}</span>
        </template>

        <button class="ia-mini-btn" title="下一章" @click="$emit('next-chapter')">
          <SkipForward :size="16" />
        </button>
      </div>

      <div class="ia-controls">
        <button class="ia-ctrl-btn" title="定时关闭" @click="onTimerClick">
          <Clock :size="20" />
          <span>{{ effectiveTimerSec > 0 ? formatClock(effectiveTimerSec) : '定时' }}</span>
        </button>
        <button class="ia-ctrl-btn" title="切换语速/倍速" @click="onRateClick">
          <Gauge :size="20" />
          <span>{{ effectiveRate.toFixed(1) }}x</span>
        </button>
        <button
          class="ia-ctrl-btn"
          :title="isSourceAudio ? '后退 15 秒' : '上一句'"
          @click="isSourceAudio ? seekAudioDelta(-15) : $emit('prev-sentence')"
        >
          <RotateCcw v-if="isSourceAudio" :size="21" />
          <SkipBack v-else :size="22" />
        </button>
        <button class="ia-play-big" title="播放/暂停" @click="onPlayToggle">
          <Pause v-if="effectivePlaying && !effectivePaused" :size="28" />
          <Play v-else :size="28" />
        </button>
        <button
          class="ia-ctrl-btn"
          :title="isSourceAudio ? '快进 15 秒' : '下一句'"
          @click="isSourceAudio ? seekAudioDelta(15) : $emit('next-sentence')"
        >
          <RotateCw v-if="isSourceAudio" :size="21" />
          <SkipForward v-else :size="22" />
        </button>
        <button
          class="ia-ctrl-btn"
          :title="isSourceAudio ? '刷新音频' : '缓存音频'"
          @click="isSourceAudio ? $emit('refresh-chapter') : $emit('cache-tts')"
        >
          <RefreshCw v-if="isSourceAudio" :size="19" />
          <Download v-else :size="20" />
          <span>{{ isSourceAudio ? '刷新' : '缓存' }}</span>
        </button>
        <button class="ia-ctrl-btn" title="目录" @click="$emit('open-toc')">
          <List :size="20" />
          <span>目录</span>
        </button>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowLeft,
  Clock,
  Download,
  Gauge,
  Info,
  List,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { Book } from '../../../shared/types';
import type { ParsedChapterParagraphDto } from '../../../shared/ipcApi';

const props = defineProps<{
  book: Book | null;
  chapterTitle: string;
  paragraphs: ParsedChapterParagraphDto[];
  playing: boolean;
  paused: boolean;
  currentParagraph: number;
  currentSpeaker: string;
  remainingTimerSec: number;
  activeEngineLabel?: string;
  sourceAudioUrl?: string;
  nextAudioUrl?: string;
  isSourceAudioBook?: boolean;
  loading?: boolean;
  loadError?: string;
  initialPosSec?: number;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'open-aloud-sheet'): void;
  (e: 'open-book-info'): void;
  (e: 'refresh-chapter'): void;
  (e: 'prev-chapter'): void;
  (e: 'next-chapter'): void;
  (e: 'seek-paragraph', index: number): void;
  (e: 'open-review', para: ParsedChapterParagraphDto): void;
  (e: 'toggle-play'): void;
  (e: 'prev-sentence'): void;
  (e: 'next-sentence'): void;
  (e: 'cycle-timer'): void;
  (e: 'cycle-rate'): void;
  (e: 'cache-tts'): void;
  (e: 'open-toc'): void;
  (e: 'source-audio-ended'): void;
  (e: 'source-audio-error'): void;
  (e: 'audio-progress', seconds: number): void;
  (e: 'ready-to-preload'): void;
}>();

const AUDIO_VOL_KEY = 'legadoc_audio_volume';
const AUDIO_MUTED_KEY = 'legadoc_audio_muted';
function readSavedAudioVolume(): number {
  try {
    const raw = localStorage.getItem(AUDIO_VOL_KEY);
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0 && n <= 1) return n;
    }
  } catch {
    // ignore
  }
  return 0.45;
}
function readSavedAudioMuted(): boolean {
  try {
    return localStorage.getItem(AUDIO_MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

const store = useAppStore();
const lyricRef = ref<HTMLElement | null>(null);
const audioSlot0Ref = ref<HTMLAudioElement | null>(null);
const audioSlot1Ref = ref<HTMLAudioElement | null>(null);
const activeAudioSlot = ref<0 | 1>(0);
const standbyAudioSlot = computed<0 | 1>(() => (activeAudioSlot.value === 0 ? 1 : 0));
const audioRef = computed<HTMLAudioElement | null>(() =>
  activeAudioSlot.value === 0 ? audioSlot0Ref.value : audioSlot1Ref.value,
);
const audioSlotUrls: [string, string] = ['', ''];
const activeAudioReady = ref(false);
let audioPreloadRequestedForUrl = '';

function getAudioSlotEl(slot: 0 | 1): HTMLAudioElement | null {
  return slot === 0 ? audioSlot0Ref.value : audioSlot1Ref.value;
}

const audioPlaying = ref(false);
const audioBuffering = ref(false);
const audioCurrentTime = ref(0);
const audioDuration = ref(0);
const audioRate = ref(1.0);
const audioVolume = ref(readSavedAudioVolume());
const audioMuted = ref(readSavedAudioMuted());
const audioLocalError = ref('');
const audioTimerSec = ref(0);
let audioTimerHandle: ReturnType<typeof setInterval> | null = null;
let lastSavedAudioSec = 0;

const isSourceAudio = computed(() => Boolean(props.isSourceAudioBook || props.sourceAudioUrl));
const effectiveAudioError = computed(() => props.loadError || audioLocalError.value);
const effectivePlaying = computed(() => (isSourceAudio.value ? audioPlaying.value : props.playing));
const effectivePaused = computed(() => (isSourceAudio.value ? !audioPlaying.value : props.paused));
const effectiveRate = computed(() => (isSourceAudio.value ? audioRate.value : store.settings.ttsRate));
const effectiveTimerSec = computed(() => (isSourceAudio.value ? audioTimerSec.value : props.remainingTimerSec));

const coverUrl = computed(() => {
  const raw = props.book?.customCoverUrl || props.book?.coverUrl || '';
  const idx = raw.indexOf(',{');
  return idx > 0 ? raw.slice(0, idx).trim() : raw;
});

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
  return '系统语音';
});

function formatClock(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function applyAudioPrefs(el: HTMLAudioElement) {
  el.volume = audioVolume.value;
  el.muted = audioMuted.value;
  el.playbackRate = audioRate.value;
}

function clearAudioSlot(slot: 0 | 1) {
  audioSlotUrls[slot] = '';
  const el = getAudioSlotEl(slot);
  if (el) {
    el.pause();
    el.removeAttribute('src');
    el.load();
  }
}

function markAudioReadyForPreload(url?: string) {
  if (!url || url !== props.sourceAudioUrl) return;
  activeAudioReady.value = true;
  if (audioPreloadRequestedForUrl !== url) {
    audioPreloadRequestedForUrl = url;
    emit('ready-to-preload');
  }
  syncStandbyAudioPreload();
}

function syncStandbyAudioPreload() {
  const sb = standbyAudioSlot.value;
  const nextUrl = (props.nextAudioUrl || '').trim();
  if (!nextUrl || nextUrl === props.sourceAudioUrl) {
    if (audioSlotUrls[sb]) clearAudioSlot(sb);
    return;
  }
  if (audioSlotUrls[sb] === nextUrl) return;
  const el = getAudioSlotEl(sb);
  if (!el) return;
  clearAudioSlot(sb);
  audioSlotUrls[sb] = nextUrl;
  el.muted = true;
  el.volume = 0;
  el.preload = 'auto';
  el.src = nextUrl;
  el.load();
}

function attachAudioUrl(url?: string) {
  audioLocalError.value = '';
  audioCurrentTime.value = 0;
  audioDuration.value = 0;
  lastSavedAudioSec = 0;
  activeAudioReady.value = false;

  if (!url) {
    clearAudioSlot(0);
    clearAudioSlot(1);
    audioPlaying.value = false;
    audioBuffering.value = false;
    return;
  }

  // 命中副槽位预缓冲的下一集：0ms 无缝切槽播放！
  const sb = standbyAudioSlot.value;
  const sbEl = getAudioSlotEl(sb);
  if (audioSlotUrls[sb] === url && sbEl && !sbEl.error) {
    const oldSlot = activeAudioSlot.value;
    clearAudioSlot(oldSlot);
    activeAudioSlot.value = sb;

    applyAudioPrefs(sbEl);
    audioDuration.value = Number.isFinite(sbEl.duration) ? sbEl.duration : 0;
    if (props.initialPosSec && props.initialPosSec > 3 && audioDuration.value > 0 && props.initialPosSec < audioDuration.value - 5) {
      sbEl.currentTime = props.initialPosSec;
    } else if (sbEl.currentTime > 0.5) {
      sbEl.currentTime = 0;
    }
    audioCurrentTime.value = sbEl.currentTime || 0;
    audioBuffering.value = sbEl.readyState < 3;
    sbEl.play().catch(() => undefined);
    if (sbEl.readyState >= 3) {
      markAudioReadyForPreload(url);
    }
    return;
  }

  // 常规加载 / 跳集：立刻中止旧副槽位预缓冲，把带宽全留给当前集
  clearAudioSlot(sb);
  const el = getAudioSlotEl(activeAudioSlot.value);
  if (!el) return;
  audioSlotUrls[activeAudioSlot.value] = url;
  audioBuffering.value = true;
  applyAudioPrefs(el);
  el.src = url;
  el.load();
  el.play().catch(() => undefined);
}

function onAudioSlotMeta(slot: 0 | 1) {
  const el = getAudioSlotEl(slot);
  if (!el) return;
  if (slot !== activeAudioSlot.value) {
    el.muted = true;
    el.volume = 0;
    el.pause();
    return;
  }
  audioLocalError.value = '';
  audioDuration.value = Number.isFinite(el.duration) ? el.duration : 0;
  applyAudioPrefs(el);
  if (props.initialPosSec && props.initialPosSec > 3 && props.initialPosSec < audioDuration.value - 5) {
    el.currentTime = props.initialPosSec;
  }
  el.play().catch(() => undefined);
}

function onAudioSlotTime(slot: 0 | 1) {
  if (slot !== activeAudioSlot.value) return;
  const el = getAudioSlotEl(slot);
  if (!el) return;
  audioCurrentTime.value = el.currentTime || 0;
  if (Math.abs(audioCurrentTime.value - lastSavedAudioSec) >= 5) {
    lastSavedAudioSec = audioCurrentTime.value;
    emit('audio-progress', Math.floor(audioCurrentTime.value));
  }
}

function onAudioSlotPlay(slot: 0 | 1) {
  if (slot !== activeAudioSlot.value) return;
  audioPlaying.value = true;
}

function onAudioSlotPause(slot: 0 | 1) {
  if (slot !== activeAudioSlot.value) return;
  audioPlaying.value = false;
}

function onAudioSlotWaiting(slot: 0 | 1) {
  if (slot !== activeAudioSlot.value) return;
  audioBuffering.value = true;
}

function onAudioSlotPlaying(slot: 0 | 1) {
  if (slot !== activeAudioSlot.value) return;
  audioBuffering.value = false;
  markAudioReadyForPreload(props.sourceAudioUrl);
}

function onAudioSlotCanPlay(slot: 0 | 1) {
  if (slot !== activeAudioSlot.value) return;
  audioBuffering.value = false;
  markAudioReadyForPreload(props.sourceAudioUrl);
}

function onAudioSlotEnded(slot: 0 | 1) {
  if (slot !== activeAudioSlot.value) return;
  emit('source-audio-ended');
}

function onAudioSlotError(slot: 0 | 1) {
  if (slot !== activeAudioSlot.value) {
    clearAudioSlot(slot);
    return;
  }
  audioPlaying.value = false;
  audioBuffering.value = false;
  const code = getAudioSlotEl(slot)?.error?.code;
  audioLocalError.value = code
    ? `音频加载失败（错误码 ${code}），可尝试刷新音频链接`
    : '音频加载失败，可尝试刷新音频链接';
  emit('source-audio-error');
}

function toggleAudioMute() {
  audioMuted.value = !audioMuted.value;
  try {
    localStorage.setItem(AUDIO_MUTED_KEY, audioMuted.value ? '1' : '0');
  } catch {
    // ignore
  }
  if (audioRef.value) audioRef.value.muted = audioMuted.value;
}

function onAudioVolumeInput(ev: Event) {
  const val = Number((ev.target as HTMLInputElement).value);
  if (!Number.isFinite(val)) return;
  audioVolume.value = Math.max(0, Math.min(1, val));
  audioMuted.value = audioVolume.value === 0;
  try {
    localStorage.setItem(AUDIO_VOL_KEY, String(audioVolume.value));
    localStorage.setItem(AUDIO_MUTED_KEY, audioMuted.value ? '1' : '0');
  } catch {
    // ignore
  }
  if (audioRef.value) {
    audioRef.value.volume = audioVolume.value;
    audioRef.value.muted = audioMuted.value;
  }
}

function onAudioSeek(ev: Event) {
  const val = Number((ev.target as HTMLInputElement).value);
  if (audioRef.value && Number.isFinite(val)) {
    audioRef.value.currentTime = val;
    audioCurrentTime.value = val;
  }
}

function seekAudioDelta(delta: number) {
  const el = audioRef.value;
  if (!el) return;
  el.currentTime = Math.max(0, Math.min(audioDuration.value || el.currentTime + delta, el.currentTime + delta));
}

function onPlayToggle() {
  if (isSourceAudio.value) {
    const el = audioRef.value;
    if (!el) return;
    if (el.paused) el.play().catch(() => undefined);
    else el.pause();
  } else {
    emit('toggle-play');
  }
}

function onRateClick() {
  if (isSourceAudio.value) {
    const rates = [0.75, 1.0, 1.25, 1.5, 2.0, 2.5];
    const idx = rates.findIndex((r) => r > audioRate.value + 0.01);
    audioRate.value = idx >= 0 ? rates[idx] : rates[0];
    if (audioRef.value) audioRef.value.playbackRate = audioRate.value;
    store.toast(`有声倍速：${audioRate.value}x`);
  } else {
    emit('cycle-rate');
  }
}

function onTimerClick() {
  if (isSourceAudio.value) {
    const presets = [0, 15, 30, 60, 90];
    const curMin = Math.ceil(audioTimerSec.value / 60);
    const idx = presets.findIndex((m) => m > curMin);
    const nextMin = idx >= 0 ? presets[idx] : 0;
    audioTimerSec.value = nextMin * 60;
    if (audioTimerHandle) {
      clearInterval(audioTimerHandle);
      audioTimerHandle = null;
    }
    if (nextMin > 0) {
      audioTimerHandle = setInterval(() => {
        audioTimerSec.value = Math.max(0, audioTimerSec.value - 1);
        if (audioTimerSec.value === 0) {
          audioRef.value?.pause();
          if (audioTimerHandle) clearInterval(audioTimerHandle);
          audioTimerHandle = null;
          store.toast('定时已到，已自动暂停播放');
        }
      }, 1000);
      store.toast(`已设定时 ${nextMin} 分钟后停止`);
    } else {
      store.toast('已关闭定时停止');
    }
  } else {
    emit('cycle-timer');
  }
}

function onSlide(ev: Event) {
  const idx = Number((ev.target as HTMLInputElement).value);
  if (Number.isFinite(idx)) emit('seek-paragraph', idx);
}

// 单一组合 watcher 确保主槽切集（含 0ms 副槽无缝晋升）始终先于副槽预缓更新，杜绝竞态误清
watch(
  [() => props.sourceAudioUrl, () => props.nextAudioUrl],
  ([url], prev) => {
    const prevUrl = prev?.[0];
    void nextTick(() => {
      if (url !== prevUrl) {
        attachAudioUrl(url);
      }
      syncStandbyAudioPreload();
    });
  },
  { immediate: true },
);

onMounted(() => {
  if (props.sourceAudioUrl) {
    attachAudioUrl(props.sourceAudioUrl);
  }
});

watch(
  () => props.currentParagraph,
  (idx) => {
    const el = lyricRef.value?.querySelector(`[data-p="${idx}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },
);

onBeforeUnmount(() => {
  if (audioTimerHandle) clearInterval(audioTimerHandle);
  clearAudioSlot(0);
  clearAudioSlot(1);
});
</script>

<style scoped>
.immersive-audio {
  position: fixed;
  inset: var(--lc-titlebar-h, 40px) 0 0 0;
  z-index: 75;
  display: flex;
  flex-direction: column;
  color: #ffffff;
  background: #14171f;
  overflow: hidden;
}

.ia-bg {
  position: absolute;
  inset: -40px;
  background-size: cover;
  background-position: center;
  filter: blur(44px) saturate(1.4);
  transform: scale(1.12);
  opacity: 0.45;
  pointer-events: none;
}

.ia-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(12, 14, 20, 0.55) 0%, rgba(12, 14, 20, 0.86) 100%);
  pointer-events: none;
}

.ia-topbar,
.ia-body,
.ia-footer {
  position: relative;
  z-index: 2;
}

.ia-topbar {
  height: 58px;
  padding: 0 18px;
  display: flex;
  align-items: center;
  gap: 10px;
}

.ia-icon-btn {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: none;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.ia-icon-btn:hover {
  background: rgba(255, 255, 255, 0.22);
}

.ia-meta {
  flex: 1;
  min-width: 0;
}

.ia-book-name {
  font-size: 16px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ia-ch-title {
  font-size: 12.5px;
  color: rgba(255, 255, 255, 0.72);
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ia-body {
  flex: 1;
  min-height: 0;
  max-width: 1120px;
  width: 100%;
  margin: 0 auto;
  padding: 16px 28px;
  display: grid;
  grid-template-columns: 280px 1fr;
  gap: 36px;
  align-items: center;
}

.ia-body.disc-only {
  grid-template-columns: 1fr;
  justify-items: center;
}

@media (max-width: 780px) {
  .ia-body {
    grid-template-columns: 1fr;
    gap: 16px;
  }
}

.ia-disc-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 18px;
}

.ia-disc {
  width: 230px;
  height: 230px;
  border-radius: 50%;
  overflow: hidden;
  border: 6px solid rgba(255, 255, 255, 0.16);
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
  background: rgba(255, 255, 255, 0.08);
  display: flex;
  align-items: center;
  justify-content: center;
}

.ia-disc.spinning {
  animation: discSpin 24s linear infinite;
}

.ia-disc img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ia-disc-fallback {
  font-size: 32px;
  font-weight: 800;
  color: rgba(255, 255, 255, 0.78);
}

.ia-badge-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

.ia-pill {
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  background: rgba(255, 255, 255, 0.12);
}

.ia-audio-sub {
  font-size: 13px;
  color: rgba(255, 255, 255, 0.65);
}

.ia-lyrics {
  height: 100%;
  max-height: 62vh;
  padding: 18px 8px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ia-line {
  font-size: 16px;
  line-height: 1.7;
  color: rgba(255, 255, 255, 0.56);
  cursor: pointer;
  transition: color 0.18s ease, transform 0.18s ease;
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.ia-line:hover {
  color: rgba(255, 255, 255, 0.85);
}

.ia-line.active {
  color: #ffffff;
  font-size: 18px;
  font-weight: 700;
}

.ia-bubble {
  border: 1px solid rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
  border-radius: 999px;
  padding: 1px 7px;
  font-size: 11px;
  cursor: pointer;
  flex-shrink: 0;
}

.ia-empty {
  text-align: center;
  color: rgba(255, 255, 255, 0.5);
  padding: 40px 0;
}

.ia-footer {
  max-width: 780px;
  width: 100%;
  margin: 0 auto;
  padding: 10px 20px 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ia-progress-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.78);
}

.ia-time {
  min-width: 44px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.ia-progress-row input {
  flex: 1;
  accent-color: var(--lc-accent);
  cursor: pointer;
}

.ia-mini-btn {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: none;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.ia-mini-btn:hover {
  background: rgba(255, 255, 255, 0.22);
}

.ia-controls {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  align-items: center;
  justify-items: center;
  gap: 6px;
}

.ia-ctrl-btn {
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.88);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  cursor: pointer;
  padding: 6px;
  border-radius: 10px;
}

.ia-ctrl-btn:hover {
  background: rgba(255, 255, 255, 0.12);
}

.ia-play-big {
  width: 58px;
  height: 58px;
  border-radius: 50%;
  border: none;
  background: #ffffff;
  color: #14171f;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
}

.ia-play-big:hover {
  transform: scale(1.04);
}

@keyframes discSpin {
  to {
    transform: rotate(360deg);
  }
}

.ia-audio-err {
  margin-top: 8px;
  padding: 8px 14px;
  border-radius: 12px;
  background: rgba(239, 68, 68, 0.22);
  border: 1px solid rgba(248, 113, 113, 0.45);
  color: #fee2e2;
  font-size: 12.5px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.ia-retry-btn {
  border: 1px solid rgba(255, 255, 255, 0.35);
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 12px;
  cursor: pointer;
}

.ia-retry-btn:hover {
  background: rgba(255, 255, 255, 0.25);
}

.ia-vol-row {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
}

.ia-vol-btn {
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.86);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 2px;
}

.ia-vol-slider {
  width: 96px;
  accent-color: var(--lc-accent);
  cursor: pointer;
}

.ia-vol-pct {
  min-width: 34px;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.72);
  font-variant-numeric: tabular-nums;
}
</style>
