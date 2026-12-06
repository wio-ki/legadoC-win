<template>
  <div class="sheet-backdrop" @click.self="$emit('close')">
    <section class="toc-sheet">
      <div class="toc-header">
        <div class="toc-tabs">
          <button
            class="toc-tab"
            :class="{ active: tab === 'toc' }"
            @click="tab = 'toc'"
          >
            目录 ({{ chapters.length }})
          </button>
          <button
            class="toc-tab"
            :class="{ active: tab === 'bookmark' }"
            @click="tab = 'bookmark'"
          >
            书签 ({{ bookmarks.length }})
          </button>
        </div>

        <div class="toc-tools">
          <input
            v-model="keyword"
            class="lc-input toc-search"
            :placeholder="tab === 'toc' ? '搜索章节...' : '搜索书签...'"
          />
          <button
            v-if="tab === 'toc'"
            class="lc-btn sm"
            title="倒序/正序"
            @click="reversed = !reversed"
          >
            {{ reversed ? '倒序' : '正序' }}
          </button>
          <button
            v-if="tab === 'toc'"
            class="lc-btn sm"
            title="定位当前章"
            @click="scrollToCurrent"
          >
            定位
          </button>
          <button
            v-if="tab === 'bookmark'"
            class="lc-btn sm primary"
            @click="$emit('add-bookmark')"
          >
            + 书签
          </button>
        </div>
      </div>

      <div ref="listRef" class="toc-list lc-scroll">
        <template v-if="tab === 'toc'">
          <button
            v-for="ch in filteredChapters"
            :key="ch.index"
            :data-ch="ch.index"
            class="toc-row"
            :class="{
              active: ch.index === currentChapterIndex,
              volume: ch.isVolume,
            }"
            @click="$emit('select-chapter', ch.index)"
          >
            <span class="toc-title">{{ ch.title }}</span>
            <span class="toc-meta">
              <span v-if="cachedSet.has(ch.index)" class="toc-cached">已缓存</span>
              <span v-if="ch.isVip" class="toc-vip">VIP</span>
            </span>
          </button>
          <div v-if="!filteredChapters.length" class="lc-empty">未找到匹配章节</div>
        </template>

        <template v-else>
          <div
            v-for="bm in filteredBookmarks"
            :key="bm.time"
            class="bm-row"
            @click="$emit('select-chapter', bm.chapterIndex)"
          >
            <div class="bm-top">
              <span class="bm-ch">{{ bm.chapterName }}</span>
              <button
                class="lc-btn sm ghost danger"
                @click.stop="$emit('delete-bookmark', bm.time)"
              >
                删除
              </button>
            </div>
            <div v-if="bm.bookText" class="bm-quote">{{ bm.bookText }}</div>
            <div v-if="bm.content" class="bm-note">笔记：{{ bm.content }}</div>
          </div>
          <div v-if="!filteredBookmarks.length" class="lc-empty">暂无书签，阅读时可点击右上角书签带或划词添加</div>
        </template>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import type { BookChapter, Bookmark } from '../../../shared/types';

const props = defineProps<{
  chapters: BookChapter[];
  bookmarks: Bookmark[];
  currentChapterIndex: number;
  cachedIndices: number[];
  initialTab?: 'toc' | 'bookmark';
}>();

defineEmits<{
  (e: 'close'): void;
  (e: 'select-chapter', index: number): void;
  (e: 'add-bookmark'): void;
  (e: 'delete-bookmark', time: number): void;
}>();

const tab = ref<'toc' | 'bookmark'>(props.initialTab || 'toc');
const keyword = ref('');
const reversed = ref(false);
const listRef = ref<HTMLElement | null>(null);

const cachedSet = computed(() => new Set(props.cachedIndices));

const filteredChapters = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  const base = reversed.value ? [...props.chapters].reverse() : props.chapters;
  if (!q) return base;
  return base.filter((c) => c.title.toLowerCase().includes(q));
});

const filteredBookmarks = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (!q) return props.bookmarks;
  return props.bookmarks.filter(
    (b) =>
      b.chapterName.toLowerCase().includes(q) ||
      b.bookText.toLowerCase().includes(q) ||
      b.content.toLowerCase().includes(q),
  );
});

function scrollToCurrent() {
  nextTick(() => {
    const el = listRef.value?.querySelector(`[data-ch="${props.currentChapterIndex}"]`);
    el?.scrollIntoView({ block: 'center' });
  });
}

onMounted(() => {
  if (tab.value === 'toc') scrollToCurrent();
});
</script>

<style scoped>
.sheet-backdrop {
  position: fixed;
  inset: var(--lc-titlebar-h, 40px) 0 0 0;
  z-index: 85;
  display: flex;
  justify-content: flex-start;
  background: rgba(0, 0, 0, 0.22);
}

.toc-sheet {
  width: min(440px, 88vw);
  height: 100%;
  background: rgba(var(--lc-surface-rgb), 0.96);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
  border-right: 1px solid var(--lc-border);
  box-shadow: var(--lc-shadow-md);
  color: var(--lc-text);
  display: flex;
  flex-direction: column;
}

.toc-header {
  padding: 14px 14px 10px;
  border-bottom: 1px solid var(--lc-border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.toc-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  padding: 3px;
  border-radius: 11px;
  background: rgba(var(--lc-glass-bar-rgb), 0.45);
}

.toc-tab {
  height: 34px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--lc-text-secondary);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.toc-tab.active {
  background: rgba(var(--lc-surface-rgb), 0.96);
  color: var(--lc-accent);
  box-shadow: var(--lc-shadow-sm);
}

.toc-tools {
  display: flex;
  align-items: center;
  gap: 6px;
}

.toc-search {
  flex: 1;
  height: 32px;
  padding: 0 10px;
}

.toc-list {
  flex: 1;
  padding: 6px 8px 18px;
}

.toc-row {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 10px 10px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
  cursor: pointer;
  font-size: 13.5px;
}

.toc-row:hover {
  background: var(--lc-accent-soft);
}

.toc-row.active {
  color: var(--lc-accent);
  font-weight: 700;
  background: var(--lc-accent-soft);
}

.toc-row.volume {
  font-weight: 700;
  color: var(--lc-text-secondary);
  margin-top: 6px;
}

.toc-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.toc-meta {
  display: inline-flex;
  gap: 6px;
  flex-shrink: 0;
  font-size: 11px;
}

.toc-cached {
  color: var(--lc-success);
}

.toc-vip {
  color: var(--lc-warn);
}

.bm-row {
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--lc-border);
  margin-bottom: 8px;
  cursor: pointer;
}

.bm-row:hover {
  border-color: var(--lc-accent);
}

.bm-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.bm-ch {
  font-size: 13px;
  font-weight: 700;
}

.bm-quote {
  margin-top: 6px;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.bm-note {
  margin-top: 4px;
  font-size: 12px;
  color: var(--lc-accent);
}
</style>
