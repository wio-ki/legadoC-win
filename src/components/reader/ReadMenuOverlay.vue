<template>
  <div class="read-menu-overlay" @click.self="$emit('close')">
    <!-- 顶部半透明液态玻璃工具栏（1:1 复刻 view_read_menu.xml + book_read_toolbar.xml） -->
    <header class="rm-topbar lc-glass-sheet-top">
      <div class="rm-top-main">
        <button class="rm-icon-btn" title="返回" @click="$emit('exit')">
          <ArrowLeft :size="20" />
        </button>

        <button class="rm-title-btn" title="查看书籍详情" @click="$emit('open-book-info')">
          <span class="rm-book-title">{{ book?.name || '阅读C' }}</span>
        </button>

        <div class="rm-top-actions">
          <template v-if="!isLocalBook">
            <button
              class="rm-icon-btn"
              title="换源"
              @click="$emit('change-source')"
            >
              <ArrowLeftRight :size="18" />
            </button>
            <button
              class="rm-icon-btn"
              title="刷新本章"
              @click="$emit('refresh-chapter')"
            >
              <RefreshCw :size="18" />
            </button>
            <button
              class="rm-icon-btn"
              title="离线缓存"
              @click="$emit('cache-chapters')"
            >
              <Download :size="18" />
            </button>
          </template>

          <button
            class="rm-icon-btn"
            :title="store.isFullscreen ? '退出沉浸全屏 (F11)' : '沉浸全屏阅读 (F11)'"
            @click="store.toggleFullscreen()"
          >
            <Shrink v-if="store.isFullscreen" :size="18" />
            <Expand v-else :size="18" />
          </button>

          <button
            class="rm-icon-btn"
            title="更多菜单"
            @click.stop="moreMenuOpen = !moreMenuOpen"
          >
            <MoreVertical :size="19" />
          </button>
        </div>
      </div>

      <!-- 顶栏附加区域（title_bar_addition：当前章节名 + 书源操作按钮） -->
      <div v-if="store.settings.showReadTitleAddition" class="rm-top-addition">
        <div class="rm-ch-info" :title="chapterTitle">
          <div class="rm-ch-name">{{ chapterTitle || '加载中...' }}</div>
          <div v-if="!isLocalBook && book?.originName" class="rm-ch-sub">
            {{ book.originName }} ·
            <template v-if="totalChapters > 0">
              第 {{ Math.min(chapterIndex + 1, totalChapters) }} / {{ totalChapters }} 章
            </template>
            <template v-else>目录加载中...</template>
          </div>
        </div>

        <div v-if="!isLocalBook" class="rm-source-actions">
          <button
            class="rm-source-pill"
            @click.stop="sourceMenuOpen = !sourceMenuOpen"
          >
            {{ book?.originName || '书源' }}
          </button>
        </div>
      </div>

      <!-- 书源快捷弹窗（登录 / 编辑书源 / 禁用书源） -->
      <div v-if="sourceMenuOpen" class="rm-popup-menu lc-glass-popup" style="right: 16px; top: 96px">
        <button class="rm-menu-item" @click="pickSourceAction('login')">
          <span>登录书源</span>
        </button>
        <button class="rm-menu-item" @click="pickSourceAction('edit')">
          <span>编辑书源</span>
        </button>
        <button class="rm-menu-item" @click="pickSourceAction('disable')">
          <span>禁用此书源</span>
        </button>
      </div>

      <!-- 右上角「更多菜单」（1:1 复刻 book_read.xml） -->
      <div v-if="moreMenuOpen" class="rm-popup-menu lc-glass-popup lc-scroll">
        <button class="rm-menu-item" @click="pickMore('add_bookmark')">
          <span>添加书签</span>
        </button>
        <button class="rm-menu-item" @click="pickMore('edit_content')">
          <span>编辑内容</span>
        </button>
        <button class="rm-menu-item" @click="pickMore('page_anim')">
          <span>翻页动画（本书）</span>
        </button>
        <div class="rm-menu-sep" />
        <button class="rm-menu-item" @click="pickMore('pull_cloud')">
          <span>拉取云端进度</span>
        </button>
        <button class="rm-menu-item" @click="pickMore('push_cloud')">
          <span>覆盖云端进度</span>
        </button>
        <div class="rm-menu-sep" />
        <button class="rm-menu-item checkable" @click="pickMore('toggle_replace')">
          <span>替换净化</span>
          <Check v-if="book?.readConfig?.useReplaceRule !== false" :size="15" />
        </button>
        <button class="rm-menu-item" @click="pickMore('highlights')">
          <span>高亮规则</span>
        </button>
        <button class="rm-menu-item checkable" @click="pickMore('ai_purify')">
          <span>AI 章节净化</span>
          <Check v-if="store.settings.aiPurify.enabled" :size="15" />
        </button>
        <button class="rm-menu-item" @click="pickMore('floating_ai')">
          <span>伴读 AI</span>
        </button>
        <button class="rm-menu-item" @click="pickMore('insert_illustration')">
          <span>插入多媒体配图</span>
        </button>
        <button class="rm-menu-item checkable" @click="pickMore('toggle_reverse_toc')">
          <span>反转目录</span>
          <Check v-if="book?.readConfig?.reverseToc" :size="15" />
        </button>
        <div class="rm-menu-sep" />
        <button v-if="!isLocalBook" class="rm-menu-item" @click="pickMore('update_toc')">
          <span>更新目录</span>
        </button>
        <button class="rm-menu-item" @click="pickMore('export_txt')">
          <span>导出本书 TXT</span>
        </button>
        <button class="rm-menu-item" @click="pickMore('logs')">
          <span>日志</span>
        </button>
      </div>
    </header>

    <!-- 底部整合式磨砂玻璃主菜单（1:1 复刻 view_read_menu.xml bottom_menu：4 行结构） -->
    <section class="rm-bottom lc-glass-sheet-bottom" @click.stop="closePopups">
      <div class="rm-bottom-inner">
        <!-- 第 1 行：上一章 + 进度条 + 下一章 -->
        <div class="rm-row-progress">
          <button
            class="rm-chap-btn"
            :disabled="chapterIndex <= 0"
            @click="$emit('prev-chapter')"
          >
            上一章
          </button>

          <input
            v-if="store.settings.progressBarBehavior === 'page' && totalPages > 1"
            type="range"
            class="rm-slider"
            :min="0"
            :max="Math.max(0, totalPages - 1)"
            :value="currentPage"
            @input="onPageSlide"
          />
          <input
            v-else
            type="range"
            class="rm-slider"
            :min="0"
            :max="Math.max(0, totalChapters - 1)"
            :value="chapterIndex"
            @change="onChapterSlide"
          />

          <button
            class="rm-chap-btn"
            :disabled="chapterIndex >= totalChapters - 1"
            @click="$emit('next-chapter')"
          >
            下一章
          </button>
        </div>

        <div class="rm-divider" />

        <!-- 第 2 行：亮度调节（亮度 + 自动亮度图标开关 + 0..255 滑条） -->
        <template v-if="store.settings.showBrightnessView">
          <div class="rm-row-brightness">
            <span class="rm-bright-label">亮度</span>
            <button
              class="rm-bright-auto"
              :class="{ active: store.settings.readerBrightnessAuto }"
              title="跟随系统亮度"
              @click="toggleBrightnessAuto"
            >
              <SunMedium :size="16" />
              <span>A</span>
            </button>
            <input
              type="range"
              class="rm-slider"
              min="30"
              max="255"
              :disabled="store.settings.readerBrightnessAuto"
              :value="store.settings.readerBrightness"
              @input="onBrightnessInput"
            />
          </div>
          <div class="rm-divider" />
        </template>

        <!-- 第 3 行：4 等分快捷功能（全文搜索 / 自动翻页 / 替换净化 / 夜间主题） -->
        <div class="rm-row-grid">
          <button class="rm-grid-btn" @click="$emit('open-search')">
            <Search :size="20" />
            <span>全文搜索</span>
          </button>
          <button
            class="rm-grid-btn"
            :class="{ active: autoReadActive }"
            @click="$emit('toggle-auto-read')"
          >
            <Square v-if="autoReadActive" :size="19" />
            <FastForward v-else :size="20" />
            <span>{{ autoReadActive ? '停止翻页' : '自动翻页' }}</span>
          </button>
          <button class="rm-grid-btn" @click="$emit('open-replace')">
            <Replace :size="20" />
            <span>替换净化</span>
          </button>
          <button class="rm-grid-btn" @click="$emit('toggle-night')">
            <Sun v-if="isDarkReader" :size="20" />
            <Moon v-else :size="20" />
            <span>{{ isDarkReader ? '日间主题' : '夜间主题' }}</span>
          </button>
        </div>

        <div class="rm-divider" />

        <!-- 第 4 行：主底栏 4 等分（目录 / 朗读 / 界面 / 设置） -->
        <div class="rm-row-grid">
          <button class="rm-grid-btn" @click="$emit('open-toc')">
            <List :size="20" />
            <span>目录</span>
          </button>
          <button
            class="rm-grid-btn"
            :class="{ active: ttsPlaying }"
            @click="$emit('open-aloud')"
          >
            <Headphones :size="20" />
            <span>朗读</span>
          </button>
          <button class="rm-grid-btn" @click="$emit('open-style')">
            <Type :size="20" />
            <span>界面</span>
          </button>
          <button class="rm-grid-btn" @click="$emit('open-more-config')">
            <Settings :size="20" />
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
  ArrowLeft,
  ArrowLeftRight,
  Check,
  Download,
  Expand,
  FastForward,
  Headphones,
  List,
  Moon,
  MoreVertical,
  RefreshCw,
  Replace,
  Search,
  Settings,
  Shrink,
  Square,
  Sun,
  SunMedium,
  Type,
} from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { Book } from '../../../shared/types';

const props = defineProps<{
  book: Book | null;
  chapterTitle: string;
  chapterIndex: number;
  totalChapters: number;
  currentPage: number;
  totalPages: number;
  autoReadActive: boolean;
  ttsPlaying: boolean;
  isDarkReader: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'exit'): void;
  (e: 'open-book-info'): void;
  (e: 'change-source'): void;
  (e: 'refresh-chapter'): void;
  (e: 'cache-chapters'): void;
  (e: 'source-action', action: 'login' | 'edit' | 'disable'): void;
  (e: 'more-action', action: string): void;
  (e: 'prev-chapter'): void;
  (e: 'next-chapter'): void;
  (e: 'jump-chapter', index: number): void;
  (e: 'jump-page', page: number): void;
  (e: 'open-search'): void;
  (e: 'toggle-auto-read'): void;
  (e: 'open-replace'): void;
  (e: 'toggle-night'): void;
  (e: 'open-toc'): void;
  (e: 'open-aloud'): void;
  (e: 'open-style'): void;
  (e: 'open-more-config'): void;
}>();

const store = useAppStore();
const moreMenuOpen = ref(false);
const sourceMenuOpen = ref(false);

const isLocalBook = computed(() => props.book?.origin === 'loc_book');

function closePopups() {
  moreMenuOpen.value = false;
  sourceMenuOpen.value = false;
}

function pickMore(action: string) {
  moreMenuOpen.value = false;
  emit('more-action', action);
}

function pickSourceAction(action: 'login' | 'edit' | 'disable') {
  sourceMenuOpen.value = false;
  emit('source-action', action);
}

function onChapterSlide(ev: Event) {
  const val = Number((ev.target as HTMLInputElement).value);
  if (Number.isFinite(val)) emit('jump-chapter', val);
}

function onPageSlide(ev: Event) {
  const val = Number((ev.target as HTMLInputElement).value);
  if (Number.isFinite(val)) emit('jump-page', val);
}

function toggleBrightnessAuto() {
  void store.saveSettings({
    readerBrightnessAuto: !store.settings.readerBrightnessAuto,
  });
}

function onBrightnessInput(ev: Event) {
  const val = Number((ev.target as HTMLInputElement).value);
  void store.saveSettings({
    readerBrightnessAuto: false,
    readerBrightness: Math.max(30, Math.min(255, val)),
  });
}
</script>

<style scoped>
.read-menu-overlay {
  position: fixed;
  inset: var(--lc-titlebar-h, 40px) 0 0 0;
  z-index: 60;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  background: rgba(0, 0, 0, 0.08);
}

.lc-glass-sheet-top,
.lc-glass-sheet-bottom {
  background: rgba(var(--lc-surface-rgb), var(--rd-panel-alpha, 0.92));
  backdrop-filter: blur(22px) saturate(1.45);
  -webkit-backdrop-filter: blur(22px) saturate(1.45);
  color: var(--lc-text);
  border-color: var(--lc-border);
}

.rm-topbar {
  position: relative;
  z-index: 30;
  border-bottom: 1px solid var(--lc-border);
  box-shadow: var(--lc-shadow-sm);
}

.rm-bottom {
  position: relative;
  z-index: 10;
}

.rm-top-main {
  height: 52px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.rm-title-btn {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--lc-text);
  text-align: left;
  cursor: pointer;
  padding: 6px 4px;
  border-radius: 8px;
}

.rm-title-btn:hover {
  background: var(--lc-accent-soft);
}

.rm-book-title {
  display: block;
  font-size: 16px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rm-top-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.rm-icon-btn {
  width: 38px;
  height: 38px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--lc-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.rm-icon-btn:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.rm-top-addition {
  padding: 2px 16px 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.rm-ch-info {
  min-width: 0;
  flex: 1;
}

.rm-ch-name {
  font-size: 14px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rm-ch-sub {
  font-size: 12px;
  color: var(--lc-text-secondary);
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rm-source-pill {
  height: 32px;
  max-width: 160px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.72);
  color: var(--lc-text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rm-source-pill:hover {
  border-color: var(--lc-accent);
  color: var(--lc-accent);
}

.rm-popup-menu {
  position: absolute;
  right: 12px;
  top: 52px;
  min-width: 196px;
  max-height: calc(100vh - 115px);
  padding: 6px;
  border-radius: 14px;
  background: rgba(var(--lc-surface-rgb), 0.97);
  backdrop-filter: blur(24px);
  border: 1px solid var(--lc-glass-stroke);
  box-shadow: var(--lc-shadow-md);
  z-index: 80;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.rm-menu-item {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--lc-text);
  font-size: 13.5px;
  padding: 9px 12px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  text-align: left;
}

.rm-menu-item:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.rm-menu-sep {
  height: 1px;
  background: var(--lc-border);
  margin: 4px 6px;
}

.rm-bottom {
  border-top: 1px solid var(--lc-border);
  border-top-left-radius: 18px;
  border-top-right-radius: 18px;
  box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.14);
}

.rm-bottom-inner {
  max-width: 760px;
  margin: 0 auto;
  padding: 14px 18px 16px;
}

.rm-row-progress {
  display: flex;
  align-items: center;
  gap: 14px;
}

.rm-chap-btn {
  height: 36px;
  min-width: 74px;
  padding: 0 14px;
  border-radius: 10px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.72);
  color: var(--lc-text);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.rm-chap-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.rm-chap-btn:hover:not(:disabled) {
  border-color: var(--lc-accent);
  color: var(--lc-accent);
}

.rm-slider {
  flex: 1;
  accent-color: var(--lc-accent);
  cursor: pointer;
}

.rm-divider {
  height: 1px;
  background: var(--lc-border);
  margin: 10px 0;
}

.rm-row-brightness {
  display: flex;
  align-items: center;
  gap: 12px;
}

.rm-bright-label {
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}

.rm-bright-auto {
  height: 34px;
  padding: 0 10px;
  border-radius: 10px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.65);
  color: var(--lc-text);
  font-size: 12px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}

.rm-bright-auto.active {
  background: var(--lc-accent);
  color: #fff;
  border-color: transparent;
}

.rm-row-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 4px;
}

.rm-grid-btn {
  border: none;
  background: transparent;
  color: var(--lc-text);
  border-radius: 12px;
  padding: 10px 6px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}

.rm-grid-btn:hover {
  background: var(--lc-accent-soft);
}

.rm-grid-btn.active {
  color: var(--lc-accent);
  font-weight: 700;
}
</style>
