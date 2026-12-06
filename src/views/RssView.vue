<template>
  <div class="rss-page">
    <aside class="rss-sidebar lc-surface lc-scroll">
      <div class="rss-head">
        <h3>RSS 订阅</h3>
        <button class="lc-btn sm primary" @click="addOpen = true">
          <Plus :size="14" />
          <span>新增</span>
        </button>
      </div>

      <button
        class="rss-item"
        :class="{ active: activeMode === 'stars' }"
        @click="activeMode = 'stars'"
      >
        <Star :size="15" />
        <span>收藏文章 ({{ store.rssStars.length }})</span>
      </button>

      <div class="rss-divider" />

      <div
        v-for="src in store.rssSources"
        :key="src.sourceUrl"
        class="rss-item"
        :class="{ active: activeMode === src.sourceUrl }"
        @click="selectSource(src)"
      >
        <Rss :size="15" />
        <span class="rss-name">{{ src.sourceName }}</span>
        <button class="rss-del" title="删除订阅源" @click.stop="removeSource(src.sourceUrl)">×</button>
      </div>
    </aside>

    <section class="rss-main lc-surface lc-scroll">
      <div v-if="loading" class="lc-empty">正在抓取订阅内容...</div>
      <div v-else-if="displayArticles.length === 0" class="lc-empty">
        <Rss :size="42" stroke-width="1.4" />
        <span>{{ activeMode === 'stars' ? '暂无收藏文章' : '选择或添加一个 RSS / Atom 订阅源' }}</span>
      </div>
      <div v-else class="article-list">
        <article
          v-for="art in displayArticles"
          :key="art.link"
          class="art-card lc-surface"
          @click="readingArticle = art"
        >
          <div class="art-body">
            <h4 class="art-title">{{ art.title }}</h4>
            <p class="art-desc">{{ art.description || art.link }}</p>
            <div class="art-meta">
              <span>{{ art.originName }}</span>
              <span v-if="art.pubDate">· {{ art.pubDate }}</span>
            </div>
          </div>
          <img v-if="art.image" :src="art.image" class="art-thumb" alt="" />
        </article>
      </div>
    </section>

    <GlassDialog v-model:open="addOpen" title="添加 RSS 订阅源" width="460px">
      <div class="form-stack">
        <label>
          <span>订阅名称</span>
          <input v-model="newName" class="lc-input" placeholder="如：少数派 / 阮一峰博客" />
        </label>
        <label>
          <span>订阅地址（RSS / Atom XML）</span>
          <input v-model="newUrl" class="lc-input" placeholder="https://..." />
        </label>
      </div>
      <template #footer>
        <button class="lc-btn" @click="addOpen = false">取消</button>
        <button class="lc-btn primary" @click="saveNewSource">添加并加载</button>
      </template>
    </GlassDialog>

    <GlassDialog
      :open="Boolean(readingArticle)"
      :title="readingArticle?.title || ''"
      width="700px"
      @update:open="(v) => { if (!v) readingArticle = null; }"
    >
      <div v-if="readingArticle" class="art-reader">
        <div class="art-reader-meta">{{ readingArticle.originName }} · {{ readingArticle.pubDate }}</div>
        <img v-if="readingArticle.image" :src="readingArticle.image" class="art-reader-hero" alt="" />
        <div class="art-reader-content" v-html="sanitizedArticleHtml" />
      </div>
      <template #footer>
        <button v-if="readingArticle" class="lc-btn" @click="toggleStar(readingArticle)">
          {{ isStarred(readingArticle.link) ? '取消收藏' : '收藏' }}
        </button>
        <button v-if="readingArticle" class="lc-btn" @click="openInBuiltInBrowser(readingArticle)">
          内置阅读原文
        </button>
        <button v-if="readingArticle" class="lc-btn" @click="openLink(readingArticle.link)">
          外部浏览器打开
        </button>
        <button class="lc-btn primary" @click="readingArticle = null">关闭</button>
      </template>
    </GlassDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus, Rss, Star } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { RssArticle, RssSource } from '../../shared/types';
import GlassDialog from '@/components/GlassDialog.vue';

const store = useAppStore();
const activeMode = ref<string>('stars');
const articles = ref<RssArticle[]>([]);
const loading = ref(false);
const addOpen = ref(false);
const newName = ref('');
const newUrl = ref('');
const readingArticle = ref<RssArticle | null>(null);

const displayArticles = computed(() =>
  activeMode.value === 'stars' ? store.rssStars : articles.value,
);

function isStarred(link: string) {
  return store.rssStars.some((a) => a.link === link);
}

async function selectSource(src: RssSource) {
  activeMode.value = src.sourceUrl;
  loading.value = true;
  try {
    articles.value = await window.legado.fetchRssArticles(src.sourceUrl);
  } catch (e) {
    store.toast(`抓取失败: ${(e as Error).message}`, 'error');
    articles.value = [];
  } finally {
    loading.value = false;
  }
}

async function saveNewSource() {
  if (!newUrl.value.trim()) return;
  const src: RssSource = {
    sourceUrl: newUrl.value.trim(),
    sourceName: newName.value.trim() || newUrl.value.trim(),
    enabled: true,
    type: 0,
    customOrder: store.rssSources.length,
    lastUpdateTime: Date.now(),
  };
  store.rssSources = await window.legado.saveRssSources([src]);
  addOpen.value = false;
  newName.value = '';
  newUrl.value = '';
  selectSource(src);
}

async function removeSource(url: string) {
  store.rssSources = await window.legado.deleteRssSource(url);
  if (activeMode.value === url) activeMode.value = 'stars';
}

async function toggleStar(art: RssArticle) {
  store.rssStars = await window.legado.toggleRssStar(art);
  store.toast(isStarred(art.link) ? '已收藏文章' : '已取消收藏');
}

const sanitizedArticleHtml = computed(() => {
  const raw = readingArticle.value?.content || readingArticle.value?.description || '';
  if (!raw) return '';
  // If plain text without HTML tags, convert newlines to <br>
  if (!/<[a-z][\s\S]*>/i.test(raw)) {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br>');
  }
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
});

function openInBuiltInBrowser(art: RssArticle) {
  if (!art.link) return;
  void window.legado.openSourceLoginBrowser(art.link, art.title || '订阅原文');
}

function openLink(url: string) {
  window.legado.openExternal(url);
}
</script>

<style scoped>
.rss-page {
  height: 100%;
  display: flex;
  gap: 12px;
  padding: 14px 18px 86px;
}

.rss-sidebar {
  width: 240px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rss-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.rss-head h3 {
  margin: 0;
  font-size: 15px;
}

.rss-item {
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 9px 10px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 13px;
}

.rss-item:hover {
  background: var(--lc-accent-soft);
}

.rss-item.active {
  background: var(--lc-accent);
  color: #fff;
}

.rss-name {
  flex: 1;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rss-del {
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.65;
  cursor: pointer;
  font-size: 15px;
}

.rss-divider {
  height: 1px;
  background: var(--lc-border);
  margin: 4px 0;
}

.rss-main {
  flex: 1;
  padding: 14px;
}

.article-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.art-card {
  padding: 12px 14px;
  display: flex;
  gap: 14px;
  cursor: pointer;
}

.art-card:hover {
  border-color: var(--lc-accent);
}

.art-body {
  flex: 1;
  min-width: 0;
}

.art-title {
  margin: 0 0 6px;
  font-size: 14.5px;
}

.art-desc {
  margin: 0 0 6px;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.art-meta {
  font-size: 11.5px;
  color: var(--lc-text-muted);
}

.art-thumb {
  width: 96px;
  height: 68px;
  object-fit: cover;
  border-radius: 8px;
}

.form-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.form-stack label {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.5px;
}

.art-reader-meta {
  font-size: 12px;
  color: var(--lc-text-muted);
  margin-bottom: 12px;
}

.art-reader-hero {
  width: 100%;
  max-height: 280px;
  object-fit: cover;
  border-radius: 10px;
  margin-bottom: 12px;
}

.art-reader-content {
  font-size: 14px;
  line-height: 1.75;
  user-select: text;
  word-break: break-word;
}

.art-reader-content :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: 8px;
  margin: 8px 0;
}
</style>
