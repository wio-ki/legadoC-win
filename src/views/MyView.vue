<template>
  <div class="my-page lc-scroll">
    <!-- 顶部品牌与快捷状态卡 -->
    <section class="my-hero lc-surface">
      <div class="hero-left">
        <img src="/icon.png" alt="阅读C" class="hero-logo" />
        <div>
          <h2 class="hero-title">阅读C · Windows 桌面版</h2>
          <p class="hero-sub">
            v{{ store.appInfo.version }} · 书架 {{ store.books.length }} 本 · 书源
            {{ store.bookSources.length }} 个 · 净化规则 {{ store.replaceRules.length }} 条
          </p>
        </div>
      </div>
      <div class="hero-actions">
        <button class="lc-btn primary" @click="store.openAiCenter()">
          <Bot :size="16" />
          <span>AI 伴读 & 创作工坊</span>
        </button>
        <button class="lc-btn" @click="store.subPage = 'updater'">
          <RefreshCw :size="15" />
          <span>软件更新</span>
        </button>
      </div>
    </section>

    <!-- 模块化功能入口网格（对齐阅读C「我的」页分组架构） -->
    <div class="my-grid">
      <button
        v-for="item in menuItems"
        :key="item.page"
        class="my-card lc-surface"
        @click="store.subPage = item.page"
      >
        <div class="mc-icon" :style="{ background: item.bg, color: item.fg }">
          <component :is="item.icon" :size="20" />
        </div>
        <div class="mc-text">
          <div class="mc-title">{{ item.title }}</div>
          <div class="mc-desc">{{ item.desc }}</div>
        </div>
        <ChevronRight :size="16" class="mc-arrow" />
      </button>
    </div>

    <!-- Windows 桌面快捷偏好 -->
    <section class="desktop-prefs lc-surface">
      <h3 class="sec-h">Windows 桌面增强</h3>
      <div class="pref-grid">
        <label class="pref-row">
          <div>
            <div class="pr-title">全局老板键</div>
            <div class="pr-desc">随时一键隐藏 / 恢复窗口（默认 Ctrl+Shift+H）</div>
          </div>
          <input
            :value="store.settings.bossKey"
            class="lc-input"
            style="width: 210px"
            @change="store.saveSettings({ bossKey: ($event.target as HTMLInputElement).value })"
          />
        </label>

        <label class="pref-row">
          <div>
            <div class="pr-title">摸鱼窗口透明度 ({{ Math.round(store.settings.windowOpacity * 100) }}%)</div>
            <div class="pr-desc">实时调节整个阅读C 窗口的半透明程度</div>
          </div>
          <input
            type="range"
            min="0.35"
            max="1"
            step="0.05"
            :value="store.settings.windowOpacity"
            @input="onOpacityChange(Number(($event.target as HTMLInputElement).value))"
          />
        </label>

        <label class="pref-row">
          <div>
            <div class="pr-title">关闭窗口时最小化到系统托盘</div>
            <div class="pr-desc">避免误点关闭中断听书或后台缓存</div>
          </div>
          <input
            type="checkbox"
            :checked="store.settings.minimizeToTray"
            @change="store.saveSettings({ minimizeToTray: ($event.target as HTMLInputElement).checked })"
          />
        </label>

        <label class="pref-row">
          <div>
            <div class="pr-title">导航栏显示配置</div>
            <div class="pr-desc">自由开关「主页 / 发现 / 订阅 / 统计」标签页</div>
          </div>
          <div class="tab-toggles">
            <label class="mini-check">
              <input
                type="checkbox"
                :checked="store.settings.showHomepageTab"
                @change="store.saveSettings({ showHomepageTab: ($event.target as HTMLInputElement).checked })"
              />
              主页
            </label>
            <label class="mini-check">
              <input
                type="checkbox"
                :checked="store.settings.showDiscoveryTab"
                @change="store.saveSettings({ showDiscoveryTab: ($event.target as HTMLInputElement).checked })"
              />
              发现
            </label>
            <label class="mini-check">
              <input
                type="checkbox"
                :checked="store.settings.showRssTab"
                @change="store.saveSettings({ showRssTab: ($event.target as HTMLInputElement).checked })"
              />
              订阅
            </label>
            <label class="mini-check">
              <input
                type="checkbox"
                :checked="store.settings.showReadRecordTab"
                @change="store.saveSettings({ showReadRecordTab: ($event.target as HTMLInputElement).checked })"
              />
              统计
            </label>
          </div>
        </label>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import {
  Bot,
  ChevronRight,
  CloudUpload,
  Database,
  DownloadCloud,
  FileText,
  HardDrive,
  Headphones,
  Highlighter,
  Palette,
  RefreshCw,
  Wand2,
} from 'lucide-vue-next';
import { useAppStore, type SubPage } from '@/stores/appStore';

const store = useAppStore();

const menuItems: Array<{
  page: Exclude<SubPage, null>;
  title: string;
  desc: string;
  icon: unknown;
  bg: string;
  fg: string;
}> = [
  {
    page: 'sources',
    title: '书源管理',
    desc: '导入阅读3.0/C 书源、登录认证、编辑规则与测试',
    icon: Database,
    bg: 'rgba(10, 132, 255, 0.14)',
    fg: '#0A84FF',
  },
  {
    page: 'replace',
    title: '替换净化规则',
    desc: '正则/文本净化、AI 章节净化生成的规则管理',
    icon: Wand2,
    bg: 'rgba(168, 85, 247, 0.14)',
    fg: '#A855F7',
  },
  {
    page: 'highlights',
    title: '正文高亮规则',
    desc: '按关键词/正则高亮人物台词、招式或专有名词',
    icon: Highlighter,
    bg: 'rgba(245, 158, 11, 0.16)',
    fg: '#D97706',
  },
  {
    page: 'tts',
    title: '听书引擎 & 多角色配音',
    desc: 'Edge 神经语音、自定义 HTTP TTS、AI 角色音色绑定',
    icon: Headphones,
    bg: 'rgba(16, 185, 129, 0.15)',
    fg: '#10B981',
  },
  {
    page: 'ai_center',
    title: 'AI 伴读 & 创作生图',
    desc: '流式伴读对话、AI 净化、5 分区素材卡片生图与 Local Dream',
    icon: Bot,
    bg: 'rgba(236, 72, 153, 0.14)',
    fg: '#EC4899',
  },
  {
    page: 'cache',
    title: '离线缓存管理中心',
    desc: '正文批量缓存、评论快照下载、TTS 音频磁盘缓存与空间清理',
    icon: HardDrive,
    bg: 'rgba(20, 184, 166, 0.14)',
    fg: '#0D9488',
  },
  {
    page: 'theme',
    title: '主题与液态玻璃调校',
    desc: '日夜/墨水屏、官方壁纸、液态玻璃/磨砂/圆角与透明度',
    icon: Palette,
    bg: 'rgba(14, 165, 233, 0.14)',
    fg: '#0EA5E9',
  },
  {
    page: 'backup',
    title: '备份恢复 / WebDAV / 手机互通',
    desc: '兼容手机端阅读C ZIP 备份、WebDAV 进度同步、局域网迁移',
    icon: CloudUpload,
    bg: 'rgba(59, 130, 246, 0.14)',
    fg: '#3B82F6',
  },
  {
    page: 'updater',
    title: '软件内自动更新',
    desc: '检查 GitHub 新版本、配置下载加速镜像与一键安装',
    icon: DownloadCloud,
    bg: 'rgba(34, 197, 94, 0.14)',
    fg: '#16A34A',
  },
  {
    page: 'logs',
    title: '运行日志与诊断',
    desc: '查看书源抓取、AI 请求与自动更新诊断日志',
    icon: FileText,
    bg: 'rgba(100, 116, 139, 0.16)',
    fg: '#64748B',
  },
];

function onOpacityChange(val: number) {
  window.legado.setWindowOpacity(val);
  store.saveSettings({ windowOpacity: val });
}
</script>

<style scoped>
.my-page {
  height: 100%;
  padding: 16px 20px 92px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.my-hero {
  padding: 18px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.hero-left {
  display: flex;
  align-items: center;
  gap: 14px;
}

.hero-logo {
  width: 52px;
  height: 52px;
  border-radius: 14px;
  box-shadow: var(--lc-shadow-sm);
}

.hero-title {
  margin: 0 0 4px;
  font-size: 18px;
  font-weight: 800;
}

.hero-sub {
  margin: 0;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}

.hero-actions {
  display: flex;
  gap: 8px;
}

.my-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}

.my-card {
  padding: 14px 16px;
  display: flex;
  align-items: center;
  gap: 14px;
  text-align: left;
  cursor: pointer;
  color: var(--lc-text);
  transition: transform 0.14s ease, border-color 0.14s ease;
}

.my-card:hover {
  transform: translateY(-2px);
  border-color: var(--lc-accent);
}

.mc-icon {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.mc-text {
  flex: 1;
  min-width: 0;
}

.mc-title {
  font-size: 14px;
  font-weight: 700;
  margin-bottom: 3px;
}

.mc-desc {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.mc-arrow {
  color: var(--lc-text-muted);
  flex-shrink: 0;
}

.desktop-prefs {
  padding: 16px 18px;
}

.sec-h {
  margin: 0 0 12px;
  font-size: 15px;
  font-weight: 700;
}

.pref-grid {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pref-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 0;
  border-bottom: 1px solid var(--lc-border);
}

.pref-row:last-child {
  border-bottom: none;
}

.pr-title {
  font-size: 13.5px;
  font-weight: 600;
}

.pr-desc {
  font-size: 12px;
  color: var(--lc-text-muted);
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
