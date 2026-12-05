<template>
  <div class="discover-page">
    <aside class="disc-sidebar lc-surface lc-scroll">
      <div class="disc-sb-head">
        <input v-model="sourceFilter" class="lc-input" placeholder="筛选发现书源..." />
      </div>
      <div v-if="filteredSources.length === 0" class="lc-empty" style="padding: 28px 12px">
        <span>暂无启用发现的书源</span>
        <button class="lc-btn sm primary" @click="store.subPage = 'sources'">去导入书源</button>
      </div>
      <button
        v-for="src in filteredSources"
        :key="src.bookSourceUrl"
        class="disc-src-item"
        :class="{ active: selectedSourceUrl === src.bookSourceUrl }"
        @click="selectSource(src.bookSourceUrl)"
      >
        <span class="src-name">{{ src.bookSourceName }}</span>
        <span v-if="src.bookSourceGroup" class="src-grp">{{ src.bookSourceGroup }}</span>
      </button>
    </aside>

    <section class="disc-main lc-surface">
      <div class="disc-cats">
        <button
          v-for="cat in categories"
          :key="cat.url"
          class="lc-chip"
          :class="{ active: selectedCatUrl === cat.url }"
          @click="selectCategory(cat.url)"
        >
          {{ cat.title }}
        </button>
      </div>

      <div class="disc-body lc-scroll">
        <div v-if="loading" class="lc-empty">正在加载发现书籍...</div>
        <div v-else-if="books.length === 0" class="lc-empty">
          <Compass :size="40" stroke-width="1.4" />
          <span>请选择左侧书源与上方分类浏览</span>
        </div>
        <div v-else class="disc-grid">
          <div v-for="b in books" :key="b.bookUrl" class="disc-book lc-surface" @click="openPreview(b)">
            <BookCover compact :name="b.name" :author="b.author" :cover-url="b.coverUrl" :media-type="b.mediaType" />
            <div class="db-meta">
              <div class="db-title">{{ b.name }}</div>
              <div class="db-sub">{{ b.author || '未知作者' }} · {{ b.kind || b.originName }}</div>
              <div class="db-intro">{{ b.intro || b.latestChapterTitle || '点击查看详情并加入书架' }}</div>
            </div>
          </div>
        </div>

        <div v-if="books.length > 0" class="disc-pager">
          <button class="lc-btn sm" :disabled="page <= 1" @click="changePage(page - 1)">上一页</button>
          <span>第 {{ page }} 页</span>
          <button class="lc-btn sm" @click="changePage(page + 1)">下一页</button>
        </div>
      </div>
    </section>

    <GlassDialog v-model:open="previewOpen" :title="previewBook?.name || '书籍预览'" width="500px">
      <div v-if="previewBook" class="prev-box">
        <div class="prev-top">
          <BookCover style="width: 96px" :name="previewBook.name" :author="previewBook.author" :cover-url="previewBook.coverUrl" />
          <div class="prev-info">
            <div><strong>作者：</strong>{{ previewBook.author || '未知' }}</div>
            <div><strong>书源：</strong>{{ previewBook.originName }}</div>
            <div><strong>分类：</strong>{{ previewBook.kind || '未标注' }}</div>
            <div><strong>最新：</strong>{{ previewBook.latestChapterTitle || '未知' }}</div>
          </div>
        </div>
        <p class="prev-intro">{{ previewBook.intro || '暂无简介' }}</p>
      </div>
      <template #footer>
        <button class="lc-btn" @click="previewOpen = false">取消</button>
        <button v-if="previewBook" class="lc-btn" @click="addToShelf(previewBook, false)">加入书架</button>
        <button v-if="previewBook" class="lc-btn primary" @click="addToShelf(previewBook, true)">
          立即阅读
        </button>
      </template>
    </GlassDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Compass } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { SearchResultBook } from '../../shared/types';
import BookCover from '@/components/BookCover.vue';
import GlassDialog from '@/components/GlassDialog.vue';

const store = useAppStore();
const sourceFilter = ref('');
const selectedSourceUrl = ref('');
const categories = ref<Array<{ title: string; url: string }>>([]);
const selectedCatUrl = ref('');
const books = ref<SearchResultBook[]>([]);
const loading = ref(false);
const page = ref(1);
const previewOpen = ref(false);
const previewBook = ref<SearchResultBook | null>(null);

const filteredSources = computed(() => {
  const q = sourceFilter.value.trim().toLowerCase();
  return store.bookSources.filter(
    (s) =>
      s.enabled &&
      s.enabledExplore &&
      s.exploreUrl &&
      (!q ||
        s.bookSourceName.toLowerCase().includes(q) ||
        (s.bookSourceGroup || '').toLowerCase().includes(q)),
  );
});

async function selectSource(url: string) {
  selectedSourceUrl.value = url;
  categories.value = await window.legado.getExploreCategories(url);
  if (categories.value.length > 0) {
    selectCategory(categories.value[0].url);
  } else {
    books.value = [];
  }
}

async function selectCategory(catUrl: string) {
  selectedCatUrl.value = catUrl;
  page.value = 1;
  await fetchPage();
}

async function changePage(nextPage: number) {
  page.value = Math.max(1, nextPage);
  await fetchPage();
}

async function fetchPage() {
  if (!selectedSourceUrl.value || !selectedCatUrl.value) return;
  loading.value = true;
  try {
    books.value = await window.legado.fetchExploreBooks(
      selectedSourceUrl.value,
      selectedCatUrl.value,
      page.value,
    );
  } catch (e) {
    store.toast(`加载发现页失败: ${(e as Error).message}`, 'error');
    books.value = [];
  } finally {
    loading.value = false;
  }
}

function openPreview(b: SearchResultBook) {
  previewBook.value = b;
  previewOpen.value = true;
}

async function addToShelf(b: SearchResultBook, openNow: boolean) {
  await window.legado.saveBook({
    bookUrl: b.bookUrl,
    tocUrl: b.tocUrl || '',
    origin: b.origin,
    originName: b.originName,
    name: b.name,
    author: b.author,
    kind: b.kind,
    coverUrl: b.coverUrl,
    intro: b.intro,
    type: b.type,
    mediaType: b.mediaType,
    group: 0,
    latestChapterTitle: b.latestChapterTitle,
    latestChapterTime: Date.now(),
    lastCheckTime: Date.now(),
    lastCheckCount: 0,
    totalChapterNum: 0,
    durChapterIndex: 0,
    durChapterPos: 0,
    durChapterTime: Date.now(),
    wordCount: b.wordCount,
    canUpdate: true,
    order: 0,
    originOrder: 0,
  });
  await store.reloadBooks();
  previewOpen.value = false;
  store.toast(`《${b.name}》已加入书架`, 'success');
  if (openNow) store.openReader(b.bookUrl);
}

onMounted(() => {
  if (filteredSources.value.length > 0 && !selectedSourceUrl.value) {
    selectSource(filteredSources.value[0].bookSourceUrl);
  }
});
</script>

<style scoped>
.discover-page {
  height: 100%;
  display: flex;
  gap: 12px;
  padding: 14px 18px 86px;
}

.disc-sidebar {
  width: 236px;
  flex-shrink: 0;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.disc-sb-head {
  margin-bottom: 6px;
}

.disc-src-item {
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 9px 10px;
  border-radius: 9px;
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.disc-src-item:hover {
  background: var(--lc-accent-soft);
}

.disc-src-item.active {
  background: var(--lc-accent);
  color: #fff;
}

.src-name {
  font-size: 13px;
  font-weight: 600;
}

.src-grp {
  font-size: 11px;
  opacity: 0.72;
}

.disc-main {
  flex: 1;
  min-width: 0;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.disc-cats {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.disc-body {
  flex: 1;
}

.disc-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 12px;
}

.disc-book {
  padding: 10px;
  display: flex;
  gap: 12px;
  cursor: pointer;
}

.disc-book:hover {
  border-color: var(--lc-accent);
}

.db-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.db-title {
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.db-sub {
  font-size: 11.5px;
  color: var(--lc-text-muted);
}

.db-intro {
  font-size: 12px;
  color: var(--lc-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.disc-pager {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 12px;
  padding: 16px 0 4px;
  font-size: 13px;
}

.prev-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.prev-top {
  display: flex;
  gap: 14px;
}

.prev-info {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}

.prev-intro {
  margin: 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--lc-text-secondary);
}
</style>
