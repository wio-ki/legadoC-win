<template>
  <GlassDialog
    :open="store.commandPaletteOpen"
    title="快捷命令面板 (Ctrl+K)"
    width="560px"
    @update:open="(v) => { store.commandPaletteOpen = v; if (!v) query = ''; }"
  >
    <input
      v-model="query"
      class="lc-input cp-input"
      placeholder="输入书名打开阅读，或输入功能（主题 / AI / 书源 / 缓存 / 摸鱼 / 更新）..."
      autofocus
      @keydown.enter="onPaletteEnter"
    />
    <div class="cp-list lc-scroll">
      <button
        v-for="item in filteredItems"
        :key="item.id"
        class="cp-item"
        @click="exec(item)"
      >
        <div class="cp-main">
          <strong>{{ item.title }}</strong>
          <span class="cp-sub">{{ item.subtitle }}</span>
        </div>
        <span class="lc-badge">{{ item.tag }}</span>
      </button>
      <div v-if="filteredItems.length === 0" class="lc-empty" style="padding: 20px">
        无匹配项，按 Enter 可直接全网搜索「{{ query }}」
      </div>
    </div>
  </GlassDialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useAppStore } from '@/stores/appStore';
import GlassDialog from '@/components/GlassDialog.vue';

const store = useAppStore();
const query = ref('');

interface PaletteItem {
  id: string;
  title: string;
  subtitle: string;
  tag: string;
  action: () => void;
}

const allItems = computed<PaletteItem[]>(() => {
  const actions: PaletteItem[] = [
    {
      id: 'act_search',
      title: '全局并发搜书',
      subtitle: '在全部启用书源中聚合检索小说/有声书/漫画',
      tag: '功能',
      action: () => store.openSearch(query.value),
    },
    {
      id: 'act_ai',
      title: '打开 AI 伴读 & 创作工坊',
      subtitle: '流式对话、AI 净化、5 分区素材卡片生图与视频',
      tag: 'AI',
      action: () => store.openAiCenter(),
    },
    {
      id: 'act_fullscreen',
      title: store.isFullscreen ? '退出沉浸全屏模式 (F11)' : '进入沉浸全屏模式 (F11)',
      subtitle: '隐藏上方窗口标题栏，纯享满屏无边阅读体验',
      tag: '窗口',
      action: () => {
        void store.toggleFullscreen();
      },
    },
    {
      id: 'act_mini',
      title: store.miniMode ? '退出摸鱼迷你置顶浮窗' : '进入摸鱼迷你置顶浮窗',
      subtitle: '窄幅半透明置顶小窗，办公摸鱼神器',
      tag: '窗口',
      action: () => store.toggleMiniMode(),
    },
    {
      id: 'act_theme',
      title: '切换日间 / 夜间模式',
      subtitle: '一键翻转阅读C 全局日夜配色与壁纸',
      tag: '外观',
      action: () =>
        store.saveSettings({
          themeMode: store.effectiveTheme === 'dark' ? 'light' : 'dark',
        }),
    },
    {
      id: 'act_sources',
      title: '书源管理与调试',
      subtitle: `当前共 ${store.bookSources.length} 个书源`,
      tag: '管理',
      action: () => {
        store.pushSubPage('sources');
      },
    },
    {
      id: 'act_cache',
      title: '离线缓存管理中心',
      subtitle: '批量缓存正文、段评快照与 TTS 音频',
      tag: '管理',
      action: () => {
        store.pushSubPage('cache');
      },
    },
    {
      id: 'act_backup',
      title: '备份恢复 / WebDAV / 本地 Web 服务',
      subtitle: '与手机端阅读C 双向同步书架、书源与进度',
      tag: '同步',
      action: () => {
        store.pushSubPage('backup');
      },
    },
    {
      id: 'act_update',
      title: '检查软件内自动更新',
      subtitle: `当前版本 v${store.appInfo.version}`,
      tag: '更新',
      action: () => {
        store.pushSubPage('updater');
        window.legado.checkForUpdates(true);
      },
    },
  ];

  const bookItems: PaletteItem[] = store.books.slice(0, 40).map((b) => ({
    id: `book_${b.bookUrl}`,
    title: b.name,
    subtitle: `${b.author || '未知作者'} · ${b.durChapterTitle || b.originName}`,
    tag: '继续阅读',
    action: () => store.openReader(b.bookUrl),
  }));

  return [...bookItems, ...actions];
});

const filteredItems = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return allItems.value.slice(0, 14);
  return allItems.value
    .filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.subtitle.toLowerCase().includes(q) ||
        i.tag.toLowerCase().includes(q),
    )
    .slice(0, 14);
});

function exec(item: PaletteItem) {
  store.commandPaletteOpen = false;
  query.value = '';
  item.action();
}

function onPaletteEnter(ev: KeyboardEvent) {
  if (ev.isComposing) return;
  runFirst();
}

function runFirst() {
  if (filteredItems.value.length > 0) {
    exec(filteredItems.value[0]);
  } else if (query.value.trim()) {
    const q = query.value.trim();
    store.commandPaletteOpen = false;
    query.value = '';
    store.openSearch(q);
  }
}
</script>

<style scoped>
.cp-input {
  margin-bottom: 10px;
}

.cp-list {
  max-height: 360px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cp-item {
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 9px 10px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  cursor: pointer;
  text-align: left;
}

.cp-item:hover {
  background: var(--lc-accent-soft);
}

.cp-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.cp-main strong {
  font-size: 13.5px;
}

.cp-sub {
  font-size: 11.5px;
  color: var(--lc-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
