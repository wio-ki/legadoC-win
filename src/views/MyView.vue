<template>
  <div ref="myPageRef" class="my-page lc-scroll" @scroll.passive="onMyScroll">
    <div class="my-container">
      <!-- 1:1 复刻原版阅读C MyFragment 顶部搜索栏 -->
      <div class="my-search-bar lc-surface">
        <Search :size="16" class="ms-icon" />
        <input
          v-model="searchQuery"
          class="ms-input"
          placeholder="搜索设置项（如：书源、WebDAV、恢复、AI、听书、更新、主题）..."
        />
        <button v-if="searchQuery" class="lc-btn sm ghost" @click="searchQuery = ''">清除</button>
      </div>

      <!-- 原版阅读C 5 大 PreferenceCategory 分组（严格对照 pref_main.xml） -->
      <section v-if="showGroup('content')" class="pref-cat lc-surface">
        <div class="cat-title">内容管理</div>
        <button v-if="matchItem('书源管理 导入 编辑 登录 调试')" class="pref-item" @click="openMySubPage('sources')">
          <div class="pi-left">
            <strong>书源管理</strong>
            <span>新建、导入、登录与调试阅读 3.0 / 阅读C 书源（当前 {{ store.bookSources.length }} 个）</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
        <button v-if="matchItem('订阅源管理 RSS 编辑 新增 导入')" class="pref-item" @click="openMySubPage('rss_sources')">
          <div class="pi-left">
            <strong>订阅源管理</strong>
            <span>新建、编辑、启用/停用与管理 RSS / Atom 订阅源（当前 {{ store.rssSources.length }} 个）</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
        <button v-if="matchItem('进入订阅页面 订阅 RSS 文章 收藏')" class="pref-item" @click="openMySubPage('rss')">
          <div class="pi-left">
            <strong>进入订阅页面</strong>
            <span>浏览订阅源文章与收藏内容（已收藏 {{ store.rssStars.length }} 篇）</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
        <button v-if="matchItem('替换净化 规则 去广告')" class="pref-item" @click="openMySubPage('replace')">
          <div class="pi-left">
            <strong>替换净化</strong>
            <span>正文替换净化规则与 AI 净化规则（当前 {{ store.replaceRules.length }} 条）</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
        <button v-if="matchItem('高亮规则 对白 标注 预设')" class="pref-item" @click="openMySubPage('highlights')">
          <div class="pi-left">
            <strong>高亮规则</strong>
            <span>正文关键词/正则高亮（支持一键导入 11 条阅读 NG/Max 预设）</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
      </section>

      <section v-if="showGroup('appearance')" class="pref-cat lc-surface">
        <div class="cat-title">外观与 AI</div>
        <div v-if="matchItem('主题模式 日间 夜间 墨水屏 跟随系统')" class="pref-item static">
          <div class="pi-left">
            <strong>主题模式</strong>
            <span>切换跟随系统 / 日间 / 夜间 / 墨水屏 E-Ink</span>
          </div>
          <select
            :value="store.settings.themeMode"
            class="lc-select"
            style="width: 148px"
            @change="store.saveSettings({ themeMode: ($event.target as HTMLSelectElement).value as ThemeMode })"
          >
            <option value="auto">跟随系统</option>
            <option value="light">日间模式</option>
            <option value="dark">夜间模式</option>
            <option value="eink">墨水屏</option>
          </select>
        </div>
        <button v-if="matchItem('主题设置 壁纸 液态玻璃 透明度 圆角')" class="pref-item" @click="openMySubPage('theme')">
          <div class="pi-left">
            <strong>主题设置</strong>
            <span>官方日夜壁纸、液态玻璃/磨砂材质、透明度与圆角调校</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
        <button v-if="matchItem('AI 设置 伴读 创作 生图 视频 净化 供应商')" class="pref-item" @click="openMySubPage('ai_center')">
          <div class="pi-left">
            <strong>AI 设置与工坊</strong>
            <span>AI 伴读对话、章节净化、AI 创作素材卡片、生图/视频与模型供应商</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
      </section>

      <section v-if="showGroup('update')" class="pref-cat lc-surface">
        <div class="cat-title">检查更新</div>
        <label v-if="matchItem('启动自动检查更新')" class="pref-item static">
          <div class="pi-left">
            <strong>启动时自动检查更新</strong>
            <span>每次启动自动检测 wio-ki/legadoC-win 新版本</span>
          </div>
          <input
            type="checkbox"
            :checked="store.settings.updateAutoCheck"
            @change="store.saveSettings({ updateAutoCheck: ($event.target as HTMLInputElement).checked })"
          />
        </label>
        <button v-if="matchItem('立即检查更新 自动更新 加速镜像 下载')" class="pref-item" @click="openMySubPage('updater')">
          <div class="pi-left">
            <strong>立即检查更新（当前 v{{ store.appInfo.version }}）</strong>
            <span>软件内直接下载并一键重启安装，支持配置 GitHub 下载加速镜像</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
      </section>

      <section v-if="showGroup('sync')" class="pref-cat lc-surface">
        <div class="cat-title">备份与同步</div>
        <button v-if="matchItem('备份与恢复 WebDAV 备份 恢复 同步 进度 手机')" class="pref-item" @click="openMySubPage('backup')">
          <div class="pi-left">
            <strong>备份与恢复</strong>
            <span>WebDAV 云备份、WebDAV 恢复、阅读进度同步与本地备份导入/导出</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
        <button v-if="matchItem('缓存管理 正文 评论 快照 TTS 音频')" class="pref-item" @click="openMySubPage('cache')">
          <div class="pi-left">
            <strong>缓存管理</strong>
            <span>正文批量缓存、段评快照缓存与 TTS 音频本地磁盘缓存</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
        <label v-if="matchItem('Web 服务 局域网 同步 手机')" class="pref-item static">
          <div class="pi-left">
            <strong>Web 服务</strong>
            <span>
              {{
                webStatus.running
                  ? `运行中：${webStatus.urls.join('  |  ')}`
                  : '开启后可与手机端阅读C 局域网互传书架与书源'
              }}
            </span>
          </div>
          <input type="checkbox" :checked="webStatus.running" @change="toggleWebService" />
        </label>
      </section>

      <section v-if="showGroup('tools')" class="pref-cat lc-surface">
        <div class="cat-title">其他与工具</div>
        <button v-if="matchItem('朗读设置 听书 TTS 引擎 HTTP 多角色')" class="pref-item" @click="openMySubPage('tts')">
          <div class="pi-left">
            <strong>朗读设置（听书 TTS）</strong>
            <span>微软 Edge 神经语音、自定义 HTTP TTS、OpenAI TTS 与 AI 多角色朗读</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
        <button v-if="matchItem('阅读记录 统计 时长')" class="pref-item" @click="store.switchTab('read_record')">
          <div class="pi-left">
            <strong>阅读记录</strong>
            <span>累计阅读时长、近 14 天趋势与单书明细</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>
        <button v-if="matchItem('日志 诊断 报错')" class="pref-item" @click="openMySubPage('logs')">
          <div class="pi-left">
            <strong>运行日志</strong>
            <span>查看书源登录/解析、WebDAV 与自动更新实时日志</span>
          </div>
          <ChevronRight :size="16" class="pi-arrow" />
        </button>

        <!-- 桌面端专属适配项收拢在同一设置体系内 -->
        <div v-if="matchItem('老板键 快捷键 隐藏')" class="pref-item static">
          <div class="pi-left">
            <strong>全局老板键</strong>
            <span>任意界面一键隐藏 / 恢复窗口</span>
          </div>
          <input
            :value="store.settings.bossKey"
            class="lc-input"
            style="width: 196px"
            @change="store.saveSettings({ bossKey: ($event.target as HTMLInputElement).value })"
          />
        </div>
        <div v-if="matchItem('窗口透明度 摸鱼')" class="pref-item static">
          <div class="pi-left">
            <strong>窗口透明度 ({{ Math.round(store.settings.windowOpacity * 100) }}%)</strong>
            <span>桌面摸鱼半透明调节</span>
          </div>
          <input
            type="range"
            min="0.35"
            max="1"
            step="0.05"
            :value="store.settings.windowOpacity"
            @input="onOpacityChange(Number(($event.target as HTMLInputElement).value))"
          />
        </div>
        <div v-if="matchItem('导航栏 底部栏 侧边栏 显示')" class="pref-item static">
          <div class="pi-left">
            <strong>导航栏管理</strong>
            <span>自定义底部/侧边导航显示页面</span>
          </div>
          <div class="tab-toggles">
            <label class="mini-check">
              <input
                type="checkbox"
                :checked="store.settings.showDiscoveryTab"
                @change="store.saveSettings({ showDiscoveryTab: ($event.target as HTMLInputElement).checked })"
              />发现
            </label>
            <label class="mini-check">
              <input
                type="checkbox"
                :checked="store.settings.showReadRecordTab"
                @change="store.saveSettings({ showReadRecordTab: ($event.target as HTMLInputElement).checked })"
              />统计
            </label>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { ChevronRight, Search } from 'lucide-vue-next';
import { useAppStore, type SubPage } from '@/stores/appStore';
import type { ThemeMode } from '../../shared/types';

const store = useAppStore();
const myPageRef = ref<HTMLElement | null>(null);
const searchQuery = computed({
  get: () => store.mySession.searchQuery,
  set: (v: string) => {
    store.mySession.searchQuery = v;
  },
});
const webStatus = ref<{ running: boolean; port: number; urls: string[] }>({
  running: false,
  port: 1122,
  urls: [],
});

function saveMyScroll() {
  if (myPageRef.value) store.mySession.scrollTop = myPageRef.value.scrollTop;
}

function onMyScroll(ev: Event) {
  const el = ev.target as HTMLElement | null;
  if (el) store.mySession.scrollTop = el.scrollTop;
}

function openMySubPage(target: Exclude<SubPage, null>) {
  saveMyScroll();
  store.pushSubPage(target);
}

const GROUP_KEYWORDS: Record<string, string> = {
  content: '书源管理 订阅源管理 进入订阅页面 RSS 订阅 替换净化 高亮规则',
  appearance: '主题模式 主题设置 壁纸 液态玻璃 AI 设置 伴读 创作 净化',
  update: '更新 自动检查更新 加速镜像 下载',
  sync: '备份 恢复 WebDAV 同步 进度 缓存管理 Web 服务 局域网 手机',
  tools: '朗读 听书 TTS 阅读记录 统计 日志 老板键 透明度 导航栏',
};

function matchItem(keywords: string): boolean {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return true;
  return keywords.toLowerCase().includes(q);
}

function showGroup(id: string): boolean {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return true;
  return (GROUP_KEYWORDS[id] || '').toLowerCase().includes(q);
}

function onOpacityChange(val: number) {
  window.legado.setWindowOpacity(val);
  store.saveSettings({ windowOpacity: val });
}

async function toggleWebService() {
  try {
    if (webStatus.value.running) {
      webStatus.value = await window.legado.stopWebServer();
      store.toast('Web 服务已停止');
    } else {
      webStatus.value = await window.legado.startWebServer(store.settings.webServerPort || 1122);
      store.toast(`Web 服务已启动 (${webStatus.value.urls[0]})`, 'success');
    }
  } catch (e) {
    store.toast((e as Error).message, 'error');
  }
}

onMounted(async () => {
  const savedScroll = store.mySession.scrollTop;
  if (savedScroll > 0) {
    void nextTick(() => {
      if (myPageRef.value) myPageRef.value.scrollTop = savedScroll;
      requestAnimationFrame(() => {
        if (myPageRef.value) myPageRef.value.scrollTop = savedScroll;
      });
    });
  }
  webStatus.value = await window.legado.getWebServerStatus();
});

onBeforeUnmount(() => {
  saveMyScroll();
});
</script>

<style scoped>
.my-page {
  height: 100%;
  padding: 16px 20px 92px;
}

.my-container {
  max-width: 900px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.my-search-bar {
  padding: 8px 14px;
  display: flex;
  align-items: center;
  gap: 10px;
  border-radius: 999px;
}

.ms-icon {
  color: var(--lc-text-muted);
  flex-shrink: 0;
}

.ms-input {
  flex: 1;
  border: none;
  background: transparent;
  color: var(--lc-text);
  font-size: 13.5px;
  outline: none;
}

.pref-cat {
  padding: 10px 14px 4px;
  display: flex;
  flex-direction: column;
}

.cat-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--lc-accent);
  padding: 4px 6px 6px;
}

.pref-item {
  width: 100%;
  border: none;
  border-top: 1px solid var(--lc-border);
  background: transparent;
  color: var(--lc-text);
  padding: 12px 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  text-align: left;
  cursor: pointer;
}

.pref-item.static {
  cursor: default;
}

.pref-item:not(.static):hover {
  background: var(--lc-accent-soft);
  border-radius: 8px;
}

.pi-left {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.pi-left strong {
  font-size: 14px;
  font-weight: 600;
}

.pi-left span {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.pi-arrow {
  color: var(--lc-text-muted);
  flex-shrink: 0;
}

.tab-toggles {
  display: flex;
  gap: 12px;
}

.mini-check {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
}
</style>
