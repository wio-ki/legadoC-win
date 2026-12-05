<template>
  <!-- 悬浮液态玻璃胶囊底栏 + 独立圆形搜索悬浮球（1:1 复刻 legadoC activity_main.xml：纯图标胶囊 + 弹跳玻璃滑块 + 圆形搜索球） -->
  <nav v-if="store.settings.navLayoutMode === 'floating'" class="floating-dock-wrap" aria-label="主导航">
    <div class="dock-capsule lc-glass-pill">
      <button
        v-for="item in visibleTabs"
        :key="item.id"
        class="dock-item"
        :class="{ active: store.activeTab === item.id && !store.subPage }"
        :title="item.label"
        :aria-label="item.label"
        @click="store.switchTab(item.id)"
      >
        <component :is="item.icon" :size="22" :stroke-width="store.activeTab === item.id && !store.subPage ? 2.2 : 1.85" />
      </button>
    </div>

    <button
      class="search-fab lc-glass-pill"
      title="单击全局搜书 · 右键快捷打开 AI 陪读"
      aria-label="全局搜书"
      @click="store.openSearch()"
      @contextmenu.prevent="store.openAiCenter()"
    >
      <Search :size="21" />
    </button>
  </nav>

  <!-- 桌面侧边栏模式（可在外观设置切换） -->
  <aside v-else class="sidebar-dock lc-surface" aria-label="侧边导航">
    <div class="sb-items">
      <button
        v-for="item in visibleTabs"
        :key="item.id"
        class="sb-item"
        :class="{ active: store.activeTab === item.id && !store.subPage }"
        @click="store.switchTab(item.id)"
      >
        <component :is="item.icon" :size="19" />
        <span>{{ item.label }}</span>
      </button>
    </div>
    <div class="sb-bottom">
      <button class="sb-item" @click="store.openSearch()">
        <Search :size="18" />
        <span>全局搜书</span>
      </button>
      <button class="sb-item ai-entry" @click="store.openAiCenter()">
        <Bot :size="18" />
        <span>AI 伴读</span>
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import {
  BarChart3,
  BookOpen,
  Bot,
  Compass,
  Home,
  Rss,
  Search,
  User,
} from 'lucide-vue-next';
import { useAppStore, type MainTab } from '@/stores/appStore';

const store = useAppStore();

const allTabs: Array<{ id: MainTab; label: string; icon: unknown }> = [
  { id: 'bookshelf', label: '书架', icon: BookOpen },
  { id: 'homepage', label: '主页', icon: Home },
  { id: 'discovery', label: '发现', icon: Compass },
  { id: 'rss', label: '订阅', icon: Rss },
  { id: 'read_record', label: '阅读记录', icon: BarChart3 },
  { id: 'my', label: '我的', icon: User },
];

const visibleTabs = computed(() =>
  allTabs.filter((t) => {
    if (t.id === 'homepage' && !store.settings.showHomepageTab) return false;
    if (t.id === 'discovery' && !store.settings.showDiscoveryTab) return false;
    if (t.id === 'rss' && !store.settings.showRssTab) return false;
    if (t.id === 'read_record' && !store.settings.showReadRecordTab) return false;
    return true;
  }),
);
</script>

<style scoped>
.floating-dock-wrap {
  position: fixed;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 12px;
  z-index: 50;
  pointer-events: none;
}

/* 1:1 复刻阅读C 48dp 等比放大为 54px 纯图标液态玻璃胶囊 */
.dock-capsule {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px 6px;
  height: 54px;
}

.dock-item {
  border: none;
  background: transparent;
  color: var(--lc-text-secondary);
  width: 58px;
  height: 44px;
  border-radius: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1), background 0.2s ease, color 0.18s ease;
}

.dock-item:hover {
  color: var(--lc-text);
  background: rgba(var(--lc-surface-rgb), 0.42);
}

.dock-item.active {
  background: rgba(var(--lc-surface-rgb), 0.92);
  color: var(--lc-accent);
  box-shadow: 0 4px 14px rgba(10, 132, 255, 0.18);
  transform: scale(1.02);
}

.search-fab {
  pointer-events: auto;
  width: 54px;
  height: 54px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--lc-text);
  cursor: pointer;
  transition: transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1), color 0.18s ease;
}

.search-fab:hover {
  color: var(--lc-accent);
  transform: translateY(-2px) scale(1.05);
}

.sidebar-dock {
  width: 176px;
  margin: 12px 0 12px 12px;
  padding: 12px 10px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  flex-shrink: 0;
}

.sb-items,
.sb-bottom {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sb-bottom {
  padding-top: 10px;
  border-top: 1px solid var(--lc-border);
}

.sb-item {
  border: none;
  background: transparent;
  color: var(--lc-text-secondary);
  height: 40px;
  padding: 0 12px;
  border-radius: var(--lc-radius-action);
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.sb-item:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-text);
}

.sb-item.active {
  background: var(--lc-accent);
  color: #ffffff;
}

.sb-item.ai-entry {
  color: var(--lc-accent);
}
</style>
