<template>
  <div class="search-page">
    <div class="search-bar lc-surface">
      <button class="lc-icon-btn" title="返回" @click="store.closeSubPage()">
        <ArrowLeft :size="18" />
      </button>
      <input
        v-model="keyword"
        class="lc-input search-input"
        placeholder="输入书名或作者，全书源并发聚合搜索..."
        autofocus
        @keydown.enter="doSearch"
      />
      <button class="lc-btn primary" :disabled="searching" @click="doSearch">
        <Search :size="15" />
        <span>{{ searching ? '搜索中...' : '搜索' }}</span>
      </button>
    </div>

    <div v-if="store.searchHistory.length > 0 && results.length === 0 && !searching" class="history-box lc-surface">
      <div class="hist-head">
        <span>搜索历史</span>
        <button class="lc-btn sm ghost" @click="clearHistory">清空</button>
      </div>
      <div class="hist-chips">
        <button
          v-for="h in store.searchHistory"
          :key="h"
          class="lc-chip"
          @click="keyword = h; doSearch()"
        >
          {{ h }}
        </button>
      </div>
    </div>

    <div class="search-results lc-scroll">
      <div v-if="searching" class="lc-empty">
        <div class="empty-title">正在并发搜索 {{ enabledSourceCount }} 个书源...</div>
      </div>
      <div v-else-if="searched && results.length === 0" class="lc-empty">
        <div class="empty-title">未找到相关书籍</div>
        <div class="empty-sub">请先在「我的 → 书源管理」导入可用书源，或更换关键词重试</div>
        <button class="lc-btn primary" @click="store.subPage = 'sources'">去管理书源</button>
      </div>
      <div v-else class="res-list">
        <div v-for="item in results" :key="`${item.origin}_${item.bookUrl}`" class="res-card lc-surface">
          <BookCover
            compact
            :name="item.name"
            :author="item.author"
            :cover-url="item.coverUrl"
            :media-type="item.mediaType"
          />
          <div class="res-meta">
            <div class="res-title-row">
              <span class="res-name">{{ item.name }}</span>
              <span class="lc-badge">{{ item.origins?.length || 1 }} 个书源</span>
              <span v-if="item.kind" class="lc-badge">{{ item.kind }}</span>
            </div>
            <div class="res-sub">
              {{ item.author || '未知作者' }} · {{ item.originName }}
              <span v-if="item.latestChapterTitle"> · 最新：{{ item.latestChapterTitle }}</span>
            </div>
            <div class="res-intro">{{ item.intro || '暂无简介' }}</div>
          </div>
          <div class="res-actions">
            <button class="lc-btn sm" @click="addBook(item, false)">加入书架</button>
            <button class="lc-btn sm primary" @click="addBook(item, true)">立即阅读</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ArrowLeft, Search } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { SearchResultBook } from '../../shared/types';
import BookCover from '@/components/BookCover.vue';

const store = useAppStore();
const keyword = ref(store.searchInitialQuery || '');
const searching = ref(false);
const searched = ref(false);
const results = ref<SearchResultBook[]>([]);

const enabledSourceCount = computed(
  () => store.bookSources.filter((s) => s.enabled && s.searchUrl).length,
);

async function doSearch() {
  const q = keyword.value.trim();
  if (!q) return;
  if (enabledSourceCount.value === 0) {
    store.toast('暂无已启用的搜索书源，请先导入书源', 'error');
    return;
  }
  searching.value = true;
  searched.value = true;
  try {
    results.value = await window.legado.searchBooks(q);
    store.searchHistory = await window.legado.getSearchHistory();
  } catch (e) {
    store.toast(`搜索失败: ${(e as Error).message}`, 'error');
  } finally {
    searching.value = false;
  }
}

async function clearHistory() {
  store.searchHistory = await window.legado.clearSearchHistory();
}

async function addBook(item: SearchResultBook, openNow: boolean) {
  await window.legado.saveBook({
    bookUrl: item.bookUrl,
    tocUrl: item.tocUrl || '',
    origin: item.origin,
    originName: item.originName,
    name: item.name,
    author: item.author,
    kind: item.kind,
    coverUrl: item.coverUrl,
    intro: item.intro,
    type: item.type,
    mediaType: item.mediaType,
    group: 0,
    latestChapterTitle: item.latestChapterTitle,
    latestChapterTime: Date.now(),
    lastCheckTime: Date.now(),
    lastCheckCount: 0,
    totalChapterNum: 0,
    durChapterIndex: 0,
    durChapterPos: 0,
    durChapterTime: Date.now(),
    wordCount: item.wordCount,
    canUpdate: true,
    order: 0,
    originOrder: 0,
  });
  await store.reloadBooks();
  store.toast(`《${item.name}》已加入书架`, 'success');
  if (openNow) store.openReader(item.bookUrl);
}

onMounted(() => {
  if (keyword.value.trim()) doSearch();
});
</script>

<style scoped>
.search-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 18px 20px;
}

.search-bar {
  padding: 10px 14px;
  display: flex;
  align-items: center;
  gap: 10px;
}

.search-input {
  flex: 1;
}

.history-box {
  padding: 14px 16px;
}

.hist-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 700;
  margin-bottom: 10px;
}

.hist-chips {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.search-results {
  flex: 1;
}

.res-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.res-card {
  padding: 12px 14px;
  display: flex;
  align-items: center;
  gap: 14px;
}

.res-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.res-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.res-name {
  font-size: 15px;
  font-weight: 700;
}

.res-sub {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.res-intro {
  font-size: 12.5px;
  color: var(--lc-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.res-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
</style>
