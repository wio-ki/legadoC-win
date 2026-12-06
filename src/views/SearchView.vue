<template>
  <!-- 1:1 复刻 SearchActivity / activity_book_search.xml / item_search.xml -->
  <div class="search-page" @click="menuOpen = false">
    <!-- 顶部 44px 胶囊搜索栏 + 右侧 ⋮ 菜单 -->
    <header class="search-topbar">
      <button class="lc-icon-btn" title="返回" @click="store.closeSubPage()">
        <ArrowLeft :size="20" />
      </button>

      <div class="search-pill lc-surface">
        <Search :size="17" class="sp-icon" />
        <input
          v-model="keyword"
          class="sp-input"
          placeholder="搜索书名、作者"
          autofocus
          @focus="inputFocused = true"
          @keydown.enter="doSearch"
        />
        <button v-if="keyword" class="sp-clear" title="清空" @click="clearInput">
          <X :size="15" />
        </button>
      </div>

      <button class="lc-btn primary sm" :disabled="searching" @click="doSearch">
        {{ searching ? '搜索中' : '搜索' }}
      </button>

      <button class="lc-icon-btn" title="搜索选项" @click.stop="menuOpen = !menuOpen">
        <MoreVertical :size="19" />
      </button>

      <!-- ⋮ 搜索选项菜单（精准搜索 / 书源管理 / 书源分组筛选 / 日志） -->
      <div v-if="menuOpen" class="search-menu lc-surface lc-scroll" @click.stop>
        <button class="sm-item" @click="precisionSearch = !precisionSearch">
          <span>精准搜索</span>
          <Check v-if="precisionSearch" :size="15" />
        </button>
        <button class="sm-item" @click="menuOpen = false; store.subPage = 'sources'">
          <span>书源管理</span>
        </button>
        <div class="sm-sep" />
        <div class="sm-label">搜索范围（书源分组）</div>
        <button class="sm-item" @click="selectedGroup = ''">
          <span>全部书源 ({{ enabledSourceCount }})</span>
          <Check v-if="selectedGroup === ''" :size="15" />
        </button>
        <button
          v-for="g in sourceGroups"
          :key="g"
          class="sm-item"
          @click="selectedGroup = g"
        >
          <span>{{ g }}</span>
          <Check v-if="selectedGroup === g" :size="15" />
        </button>
        <div class="sm-sep" />
        <button class="sm-item" @click="menuOpen = false; store.subPage = 'logs'">
          <span>日志</span>
        </button>
      </div>
    </header>

    <!-- 书架实时匹配 + 搜索历史浮层卡片（对齐 SearchActivity InputHelp） -->
    <div v-if="showInputHelp" class="help-stack lc-scroll">
      <section v-if="shelfMatches.length" class="help-card lc-surface">
        <div class="hc-head">
          <span>书架</span>
          <span class="hc-sub">{{ shelfMatches.length }} 本匹配</span>
        </div>
        <div class="hc-chips">
          <button
            v-for="b in shelfMatches"
            :key="b.bookUrl"
            class="lc-chip"
            @click="store.openBookInfo(b)"
          >
            <BookOpen :size="13" />
            <span>{{ b.name }}</span>
          </button>
        </div>
      </section>

      <section v-if="store.searchHistory.length" class="help-card lc-surface">
        <div class="hc-head">
          <span>搜索历史</span>
          <button class="lc-btn sm ghost" @click="clearHistory">清除</button>
        </div>
        <div class="hc-chips">
          <button
            v-for="h in store.searchHistory"
            :key="h"
            class="lc-chip"
            @click="keyword = h; doSearch()"
          >
            {{ h }}
          </button>
        </div>
      </section>
    </div>

    <!-- 搜索结果列表（item_search.xml 1:1：封面 + 绿点 + 书名 + 源数角标 + 作者 + Labels + 最新 + 3行简介） -->
    <div v-else class="search-results lc-scroll">
      <div v-if="searching" class="lc-empty">
        <div>正在并发搜索 {{ activeTargetSources.length }} 个书源{{ selectedGroup ? `（分组：${selectedGroup}）` : '' }}...</div>
      </div>

      <div v-else-if="searched && displayedResults.length === 0" class="lc-empty">
        <div style="font-size: 15px; font-weight: 700">未找到相关书籍</div>
        <div style="font-size: 13px">
          {{ precisionSearch ? '当前开启了精准搜索，可点击右上角 ⋮ 关闭精准搜索重试' : '请确认书源已启用或更换关键词重试' }}
        </div>
        <button class="lc-btn primary" @click="store.subPage = 'sources'">书源管理</button>
      </div>

      <div v-else class="res-list">
        <article
          v-for="item in displayedResults"
          :key="`${item.origin}_${item.bookUrl}`"
          class="item-search lc-surface"
          @click="store.openBookInfo(item)"
        >
          <div class="is-cover">
            <BookCover
              :name="item.name"
              :author="item.author"
              :cover-url="item.coverUrl"
              :media-type="item.mediaType"
            />
          </div>

          <div class="is-body">
            <div class="is-title-row">
              <span v-if="isInShelf(item)" class="in-shelf-dot" title="已在书架" />
              <span class="is-name">{{ item.name }}</span>
              <span class="is-origin-count">{{ item.origins?.length || 1 }}</span>
            </div>

            <div class="is-author">作者：{{ item.author || '未知' }} · {{ item.originName }}</div>

            <div v-if="itemLabels(item).length" class="is-labels">
              <span v-for="lb in itemLabels(item)" :key="lb" class="is-tag">{{ lb }}</span>
            </div>

            <div v-if="item.latestChapterTitle" class="is-latest">
              最新：{{ item.latestChapterTitle }}
            </div>

            <div class="is-intro">{{ item.intro || '暂无简介' }}</div>
          </div>
        </article>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ArrowLeft, BookOpen, Check, MoreVertical, Search, X } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { SearchResultBook } from '../../shared/types';
import BookCover from '@/components/BookCover.vue';

const store = useAppStore();
const keyword = ref(store.searchInitialQuery || '');
const searching = ref(false);
const searched = ref(false);
const inputFocused = ref(false);
const menuOpen = ref(false);
const precisionSearch = ref(false);
const selectedGroup = ref('');
const results = ref<SearchResultBook[]>([]);

const enabledSources = computed(() =>
  store.bookSources.filter((s) => s.enabled && s.searchUrl),
);

const enabledSourceCount = computed(() => enabledSources.value.length);

const sourceGroups = computed(() => {
  const set = new Set<string>();
  for (const s of enabledSources.value) {
    for (const g of (s.bookSourceGroup || '').split(/[,，]/)) {
      const t = g.trim();
      if (t) set.add(t);
    }
  }
  return Array.from(set);
});

const activeTargetSources = computed(() => {
  if (!selectedGroup.value) return enabledSources.value;
  return enabledSources.value.filter((s) =>
    (s.bookSourceGroup || '')
      .split(/[,，]/)
      .map((x) => x.trim())
      .includes(selectedGroup.value),
  );
});

const shelfMatches = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (!q) return store.books.slice(0, 8);
  return store.books
    .filter(
      (b) =>
        b.name.toLowerCase().includes(q) || (b.author || '').toLowerCase().includes(q),
    )
    .slice(0, 12);
});

const showInputHelp = computed(() => !searching.value && !searched.value);

const displayedResults = computed(() => {
  if (!precisionSearch.value) return results.value;
  const q = keyword.value.trim().toLowerCase();
  return results.value.filter(
    (b) =>
      b.name.toLowerCase() === q ||
      (b.author || '').toLowerCase() === q ||
      b.name.toLowerCase().includes(q),
  );
});

function isInShelf(item: SearchResultBook) {
  return store.books.some(
    (b) => b.bookUrl === item.bookUrl || (b.name === item.name && b.author === item.author),
  );
}

function itemLabels(item: SearchResultBook): string[] {
  const arr: string[] = [];
  if (item.kind) arr.push(...item.kind.split(/[,，、/|]/).map((s) => s.trim()).filter(Boolean));
  if (item.wordCount) arr.push(item.wordCount);
  return arr.slice(0, 5);
}

function clearInput() {
  keyword.value = '';
  searched.value = false;
  results.value = [];
}

async function doSearch() {
  const q = keyword.value.trim();
  if (!q) return;
  if (!activeTargetSources.value.length) {
    store.toast('当前范围暂无已启用的搜索书源', 'error');
    return;
  }
  inputFocused.value = false;
  searching.value = true;
  searched.value = true;
  try {
    const sourceUrls = selectedGroup.value
      ? activeTargetSources.value.map((s) => s.bookSourceUrl)
      : undefined;
    results.value = await window.legado.searchBooks(q, { sourceUrls });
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

onMounted(() => {
  if (keyword.value.trim()) void doSearch();
});
</script>

<style scoped>
.search-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 18px 20px;
}

.search-topbar {
  position: relative;
  z-index: 40;
  max-width: 880px;
  width: 100%;
  margin: 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
}

.search-pill {
  flex: 1;
  height: 44px;
  border-radius: 999px;
  padding: 0 14px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.sp-icon {
  color: var(--lc-text-muted);
  flex-shrink: 0;
}

.sp-input {
  flex: 1;
  border: none;
  background: transparent;
  color: var(--lc-text);
  font-size: 14px;
  outline: none;
}

.sp-clear {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: none;
  background: var(--lc-accent-soft);
  color: var(--lc-text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.search-menu {
  position: absolute;
  right: 0;
  top: 50px;
  min-width: 210px;
  max-height: 62vh;
  padding: 6px;
  z-index: 80;
  background: rgba(var(--lc-surface-rgb), 0.96);
  box-shadow: var(--lc-shadow-md);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sm-item {
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 9px 12px;
  border-radius: 9px;
  font-size: 13px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  text-align: left;
}

.sm-item:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.sm-label {
  padding: 6px 12px 4px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--lc-text-muted);
}

.sm-sep {
  height: 1px;
  background: var(--lc-border);
  margin: 4px 6px;
}

.help-stack,
.search-results {
  flex: 1;
  min-height: 0;
  max-width: 880px;
  width: 100%;
  margin: 0 auto;
}

.help-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.help-card {
  padding: 16px 18px;
  border-radius: 20px;
}

.hc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 14px;
  font-weight: 700;
  margin-bottom: 10px;
}

.hc-sub {
  font-size: 12px;
  font-weight: 500;
  color: var(--lc-text-muted);
}

.hc-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.res-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: 16px;
}

.item-search {
  padding: 12px 14px;
  display: flex;
  gap: 14px;
  cursor: pointer;
  transition: transform 0.14s ease, border-color 0.14s ease;
}

.item-search:hover {
  border-color: var(--lc-accent);
  transform: translateY(-1px);
}

.is-cover {
  width: 78px;
  flex-shrink: 0;
}

.is-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.is-title-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.in-shelf-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--lc-success);
  flex-shrink: 0;
}

.is-name {
  font-size: 15.5px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.is-origin-count {
  margin-left: auto;
  min-width: 24px;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--lc-accent);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.is-author,
.is-latest {
  font-size: 12.5px;
  color: var(--lc-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.is-labels {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.is-tag {
  padding: 1px 7px;
  border-radius: 7px;
  font-size: 11px;
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.is-intro {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--lc-text-muted);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
