<template>
  <div class="sheet-backdrop" @click.self="$emit('close')">
    <section class="style-sheet">
      <div class="sheet-inner">
        <!-- 顶栏：样式名称 + 三 Tab 分段（1:1 复刻 ReadStyleDialog） -->
        <header class="ss-header">
          <div class="ss-title-row">
            <span class="ss-title">样式名称：{{ activeThemeName }}</span>
            <button class="lc-btn sm ghost" @click="resetToDefault">恢复默认</button>
          </div>
          <div class="ss-tabs">
            <button
              v-for="t in tabs"
              :key="t.id"
              class="ss-tab"
              :class="{ active: activeTab === t.id }"
              @click="activeTab = t.id"
            >
              {{ t.label }}
            </button>
          </div>
        </header>

        <div class="ss-body lc-scroll">
          <!-- Tab 1：字体（字重 / 字体 / 缩进 / 下划线 / 阴影 / 字号 / 字距 / 行距 / 段距） -->
          <template v-if="activeTab === 'font'">
            <div class="ss-row">
              <span class="ss-label">字重</span>
              <div class="ss-seg">
                <button
                  v-for="w in fontWeights"
                  :key="w.id"
                  class="ss-seg-btn"
                  :class="{ active: store.settings.fontWeight === w.id }"
                  @click="save({ fontWeight: w.id })"
                >
                  {{ w.label }}
                </button>
              </div>
            </div>

            <div class="ss-row">
              <span class="ss-label">字体</span>
              <div class="ss-inline-ctrl">
                <select
                  class="lc-select"
                  :value="matchedFontFamily"
                  @change="save({ fontFamily: ($event.target as HTMLSelectElement).value })"
                >
                  <option v-for="f in WINDOWS_FONT_PRESETS" :key="f.label" :value="f.value">
                    {{ f.label }}
                  </option>
                  <option
                    v-for="cf in store.settings.customFonts"
                    :key="cf.name"
                    :value="`'${cf.name}', sans-serif`"
                  >
                    [自定义] {{ cf.name }}
                  </option>
                </select>
                <button class="lc-btn sm" @click="importLocalFont">导入字体</button>
              </div>
            </div>

            <div class="ss-row">
              <span class="ss-label">缩进</span>
              <div class="ss-seg">
                <button
                  v-for="n in [0, 1, 2, 3, 4]"
                  :key="n"
                  class="ss-seg-btn"
                  :class="{ active: store.settings.paragraphIndentCount === n }"
                  @click="save({ paragraphIndentCount: n, paragraphIndent: n > 0 })"
                >
                  {{ n === 0 ? '无' : `${n}格` }}
                </button>
              </div>
            </div>

            <div class="ss-row">
              <span class="ss-label">文字下划线</span>
              <div class="ss-seg">
                <button
                  v-for="u in underlines"
                  :key="u.id"
                  class="ss-seg-btn"
                  :class="{ active: store.settings.textUnderline === u.id }"
                  @click="save({ textUnderline: u.id })"
                >
                  {{ u.label }}
                </button>
              </div>
            </div>

            <div class="ss-slider-row">
              <div class="ss-slider-head">
                <span>字号</span>
                <strong>{{ store.settings.fontSize }}</strong>
              </div>
              <div class="ss-detail-bar">
                <button class="ss-step" @click="stepNum('fontSize', -1, 10, 50)">-</button>
                <input
                  type="range"
                  min="10"
                  max="50"
                  :value="store.settings.fontSize"
                  @input="save({ fontSize: Number(($event.target as HTMLInputElement).value) })"
                />
                <button class="ss-step" @click="stepNum('fontSize', 1, 10, 50)">+</button>
              </div>
            </div>

            <div class="ss-slider-row">
              <div class="ss-slider-head">
                <span>字距</span>
                <strong>{{ store.settings.letterSpacing.toFixed(2) }}</strong>
              </div>
              <div class="ss-detail-bar">
                <button class="ss-step" @click="stepFloat('letterSpacing', -0.2, -1, 6)">-</button>
                <input
                  type="range"
                  min="-1"
                  max="6"
                  step="0.2"
                  :value="store.settings.letterSpacing"
                  @input="save({ letterSpacing: Number(($event.target as HTMLInputElement).value) })"
                />
                <button class="ss-step" @click="stepFloat('letterSpacing', 0.2, -1, 6)">+</button>
              </div>
            </div>

            <div class="ss-slider-row">
              <div class="ss-slider-head">
                <span>行距</span>
                <strong>{{ store.settings.lineHeight.toFixed(2) }}</strong>
              </div>
              <div class="ss-detail-bar">
                <button class="ss-step" @click="stepFloat('lineHeight', -0.05, 1.2, 2.8)">-</button>
                <input
                  type="range"
                  min="1.2"
                  max="2.8"
                  step="0.05"
                  :value="store.settings.lineHeight"
                  @input="save({ lineHeight: Number(($event.target as HTMLInputElement).value) })"
                />
                <button class="ss-step" @click="stepFloat('lineHeight', 0.05, 1.2, 2.8)">+</button>
              </div>
            </div>

            <div class="ss-slider-row">
              <div class="ss-slider-head">
                <span>段距</span>
                <strong>{{ store.settings.paragraphSpacing }}px</strong>
              </div>
              <div class="ss-detail-bar">
                <button class="ss-step" @click="stepNum('paragraphSpacing', -2, 0, 40)">-</button>
                <input
                  type="range"
                  min="0"
                  max="40"
                  step="1"
                  :value="store.settings.paragraphSpacing"
                  @input="save({ paragraphSpacing: Number(($event.target as HTMLInputElement).value) })"
                />
                <button class="ss-step" @click="stepNum('paragraphSpacing', 2, 0, 40)">+</button>
              </div>
            </div>

            <div class="ss-slider-row">
              <div class="ss-slider-head">
                <span>文字阴影</span>
                <strong>{{ store.settings.textShadow }}%</strong>
              </div>
              <div class="ss-detail-bar">
                <input
                  type="range"
                  min="0"
                  max="100"
                  :value="store.settings.textShadow"
                  @input="save({ textShadow: Number(($event.target as HTMLInputElement).value) })"
                />
              </div>
            </div>
          </template>

          <!-- Tab 2：颜色和背景（日间/夜间/墨水屏 + 预设主题 + 自定义三色 + 背景图 + 透明度） -->
          <template v-else-if="activeTab === 'color'">
            <div class="ss-seg full">
              <button
                class="ss-seg-btn"
                :class="{ active: store.effectiveTheme === 'light' }"
                @click="applyThemeMode('light')"
              >
                日间主题
              </button>
              <button
                class="ss-seg-btn"
                :class="{ active: store.effectiveTheme === 'dark' }"
                @click="applyThemeMode('dark')"
              >
                夜间主题
              </button>
              <button
                class="ss-seg-btn"
                :class="{ active: store.effectiveTheme === 'eink' }"
                @click="applyThemeMode('eink')"
              >
                墨水屏
              </button>
            </div>

            <div class="ss-theme-grid">
              <button
                v-for="th in READER_THEMES"
                :key="th.id"
                class="ss-theme-chip"
                :class="{ active: store.settings.readerThemeId === th.id && !store.settings.readerCustomBgColor }"
                :style="{ background: th.bg, color: th.text }"
                @click="selectPresetTheme(th.id)"
              >
                <span>{{ th.name }}</span>
              </button>
            </div>

            <div class="ss-color-row">
              <label class="ss-color-btn">
                <span>文字颜色</span>
                <input
                  type="color"
                  :value="store.settings.readerCustomTextColor || store.activeReaderTheme.text"
                  @input="save({ readerCustomTextColor: ($event.target as HTMLInputElement).value })"
                />
              </label>
              <label class="ss-color-btn">
                <span>背景颜色</span>
                <input
                  type="color"
                  :value="store.settings.readerCustomBgColor || store.activeReaderTheme.bg"
                  @input="save({ readerCustomBgColor: ($event.target as HTMLInputElement).value })"
                />
              </label>
              <label class="ss-color-btn">
                <span>强调颜色</span>
                <input
                  type="color"
                  :value="store.settings.readerCustomAccentColor || store.activeReaderTheme.accent"
                  @input="save({ readerCustomAccentColor: ($event.target as HTMLInputElement).value })"
                />
              </label>
            </div>

            <div class="ss-row">
              <span class="ss-label">背景图片</span>
              <div class="ss-inline-ctrl">
                <button class="lc-btn sm" @click="pickBgImage">选择本地图片</button>
                <button
                  v-if="store.settings.readerBgImage"
                  class="lc-btn sm danger"
                  @click="save({ readerBgImage: '' })"
                >
                  清除背景图
                </button>
              </div>
            </div>

            <div class="ss-slider-row">
              <div class="ss-slider-head">
                <span>背景透明度</span>
                <strong>{{ store.settings.readerBgAlpha }}%</strong>
              </div>
              <input
                type="range"
                min="10"
                max="100"
                :value="store.settings.readerBgAlpha"
                @input="save({ readerBgAlpha: Number(($event.target as HTMLInputElement).value) })"
              />
            </div>

            <div class="ss-slider-row">
              <div class="ss-slider-head">
                <span>底部面板不透明度</span>
                <strong>{{ store.settings.readerPanelAlpha }}%</strong>
              </div>
              <input
                type="range"
                min="35"
                max="100"
                :value="store.settings.readerPanelAlpha"
                @input="save({ readerPanelAlpha: Number(($event.target as HTMLInputElement).value) })"
              />
            </div>
          </template>

          <!-- Tab 3：更多（翻页动画 3x2 网格 + 双页 + 简繁 + 边距 + 页眉页脚） -->
          <template v-else>
            <div class="ss-section-label">翻页动画</div>
            <div class="ss-anim-grid">
              <button
                v-for="a in pageAnims"
                :key="a.id"
                class="ss-anim-btn"
                :class="{ active: store.settings.pageAnim === a.id }"
                @click="selectPageAnim(a.id)"
              >
                {{ a.label }}
              </button>
            </div>
            <div class="ss-anim-hint">
              与原版一致：覆盖 / 微读 / 滑动 / 仿真 / 无动画 为左右翻页，滚动 为上下翻页
            </div>

            <div class="ss-row">
              <span class="ss-label">横屏双页（桌面宽屏双栏）</span>
              <input
                type="checkbox"
                :checked="store.settings.doublePageHorizontal"
                @change="toggleDoublePage(($event.target as HTMLInputElement).checked)"
              />
            </div>

            <div class="ss-row">
              <span class="ss-label">简繁转换</span>
              <div class="ss-seg">
                <button
                  v-for="c in converters"
                  :key="c.id"
                  class="ss-seg-btn"
                  :class="{ active: store.settings.chineseConverter === c.id }"
                  @click="save({ chineseConverter: c.id })"
                >
                  {{ c.label }}
                </button>
              </div>
            </div>

            <div class="ss-row">
              <span class="ss-label">章节标题</span>
              <div class="ss-seg">
                <button
                  v-for="tm in [
                    { id: 'left', label: '居左' },
                    { id: 'center', label: '居中' },
                    { id: 'hidden', label: '隐藏' },
                  ]"
                  :key="tm.id"
                  class="ss-seg-btn"
                  :class="{ active: (store.settings.titleMode || 'left') === tm.id }"
                  @click="save({ titleMode: tm.id as 'left' | 'center' | 'hidden' })"
                >
                  {{ tm.label }}
                </button>
              </div>
            </div>

            <div class="ss-row">
              <span class="ss-label">正文两端对齐</span>
              <input
                type="checkbox"
                :checked="store.settings.textFullJustify !== false"
                @change="save({ textFullJustify: ($event.target as HTMLInputElement).checked })"
              />
            </div>

            <div class="ss-row">
              <span class="ss-label">显示页眉页脚</span>
              <input
                type="checkbox"
                :checked="store.settings.showHeaderFooter"
                @change="save({ showHeaderFooter: ($event.target as HTMLInputElement).checked })"
              />
            </div>

            <div v-if="store.settings.showHeaderFooter" class="ss-row">
              <span class="ss-label">页眉页脚分隔线</span>
              <input
                type="checkbox"
                :checked="Boolean(store.settings.showHeaderFooterDivider)"
                @change="save({ showHeaderFooterDivider: ($event.target as HTMLInputElement).checked })"
              />
            </div>

            <div class="ss-slider-row">
              <div class="ss-slider-head">
                <span>正文最大宽度</span>
                <strong>{{ store.settings.pageWidth }}px</strong>
              </div>
              <input
                type="range"
                min="540"
                max="1440"
                step="20"
                :value="store.settings.pageWidth"
                @input="save({ pageWidth: Number(($event.target as HTMLInputElement).value) })"
              />
            </div>

            <div class="ss-padding-grid">
              <label>
                <span>上边距 {{ store.settings.readerPaddingTop }}</span>
                <input
                  type="range"
                  min="0"
                  max="80"
                  :value="store.settings.readerPaddingTop"
                  @input="save({ readerPaddingTop: Number(($event.target as HTMLInputElement).value) })"
                />
              </label>
              <label>
                <span>下边距 {{ store.settings.readerPaddingBottom }}</span>
                <input
                  type="range"
                  min="0"
                  max="80"
                  :value="store.settings.readerPaddingBottom"
                  @input="save({ readerPaddingBottom: Number(($event.target as HTMLInputElement).value) })"
                />
              </label>
              <label>
                <span>左边距 {{ store.settings.readerPaddingLeft }}</span>
                <input
                  type="range"
                  min="12"
                  max="120"
                  :value="store.settings.readerPaddingLeft"
                  @input="save({ readerPaddingLeft: Number(($event.target as HTMLInputElement).value) })"
                />
              </label>
              <label>
                <span>右边距 {{ store.settings.readerPaddingRight }}</span>
                <input
                  type="range"
                  min="12"
                  max="120"
                  :value="store.settings.readerPaddingRight"
                  @input="save({ readerPaddingRight: Number(($event.target as HTMLInputElement).value) })"
                />
              </label>
            </div>
          </template>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useAppStore } from '@/stores/appStore';
import { READER_THEMES, WINDOWS_FONT_PRESETS } from '../../../shared/defaults';
import type { AppSettings } from '../../../shared/types';

defineEmits<{ (e: 'close'): void }>();

const store = useAppStore();
const activeTab = ref<'font' | 'color' | 'more'>('font');

const tabs = [
  { id: 'font' as const, label: '字体' },
  { id: 'color' as const, label: '颜色和背景' },
  { id: 'more' as const, label: '更多' },
];

const fontWeights = [
  { id: 'light' as const, label: '细' },
  { id: 'normal' as const, label: '正常' },
  { id: 'bold' as const, label: '粗' },
];

const underlines = [
  { id: 'none' as const, label: '关闭' },
  { id: 'solid' as const, label: '实线' },
  { id: 'dashed' as const, label: '虚线' },
];

const pageAnims = [
  { id: 'cover' as const, label: '覆盖' },
  { id: 'micro' as const, label: '微读' },
  { id: 'slide' as const, label: '滑动' },
  { id: 'simulation' as const, label: '仿真' },
  { id: 'scroll' as const, label: '滚动' },
  { id: 'none' as const, label: '无动画' },
];

const converters = [
  { id: 'none' as const, label: '关闭' },
  { id: 't2s' as const, label: '繁转简' },
  { id: 's2t' as const, label: '简转繁' },
];

const activeThemeName = computed(() =>
  store.settings.readerCustomBgColor ? '自定义样式' : store.activeReaderTheme.name,
);

const matchedFontFamily = computed(() => {
  const cur = store.settings.fontFamily || '';
  if (WINDOWS_FONT_PRESETS.some((f) => f.value === cur)) return cur;
  if ((store.settings.customFonts || []).some((cf) => `'${cf.name}', sans-serif` === cur)) {
    return cur;
  }
  return WINDOWS_FONT_PRESETS[0].value;
});

function save(patch: Partial<AppSettings>) {
  void store.saveSettings(patch);
}

function stepNum(
  key: 'fontSize' | 'paragraphSpacing',
  delta: number,
  min: number,
  max: number,
) {
  const cur = Number(store.settings[key]) || min;
  save({ [key]: Math.max(min, Math.min(max, cur + delta)) });
}

function stepFloat(
  key: 'letterSpacing' | 'lineHeight',
  delta: number,
  min: number,
  max: number,
) {
  const cur = Number(store.settings[key]) || min;
  const next = Math.round(Math.max(min, Math.min(max, cur + delta)) * 100) / 100;
  save({ [key]: next });
}

function selectPresetTheme(id: string) {
  const preset = READER_THEMES.find((t) => t.id === id);
  const nextMode =
    preset?.id === 'eink-bw'
      ? 'eink'
      : preset?.isDark
        ? 'dark'
        : store.effectiveTheme !== 'light'
          ? 'light'
          : undefined;
  save({
    readerThemeId: id,
    readerCustomTextColor: '',
    readerCustomBgColor: '',
    readerCustomAccentColor: '',
    ...(nextMode ? { themeMode: nextMode } : {}),
  });
}

function applyThemeMode(mode: 'light' | 'dark' | 'eink') {
  const readerThemeId =
    mode === 'dark' ? 'night-slate' : mode === 'eink' ? 'eink-bw' : 'warm-paper';
  save({
    themeMode: mode,
    readerThemeId,
    readerCustomTextColor: '',
    readerCustomBgColor: '',
    readerCustomAccentColor: '',
  });
}

function selectPageAnim(anim: AppSettings['pageAnim']) {
  const pageMode: AppSettings['pageMode'] =
    anim === 'scroll' ? 'scroll' : store.settings.doublePageHorizontal ? 'double' : 'paged';
  save({ pageAnim: anim, pageMode });
}

function toggleDoublePage(checked: boolean) {
  const pageMode: AppSettings['pageMode'] =
    store.settings.pageAnim === 'scroll' ? 'scroll' : checked ? 'double' : 'paged';
  save({ doublePageHorizontal: checked, pageMode });
}

async function importLocalFont() {
  const files = await window.legado.pickFiles({
    title: '选择本地字体文件',
    filters: [{ name: '字体文件', extensions: ['ttf', 'otf', 'woff2'] }],
  });
  if (!files.length) return;
  const filePath = files[0];
  const name = filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || '自定义字体';
  const next = [
    ...(store.settings.customFonts || []).filter((f) => f.name !== name),
    { name, filePath },
  ];
  await store.saveSettings({
    customFonts: next,
    fontFamily: `'${name}', sans-serif`,
  });
  store.toast(`已导入字体：${name}`, 'success');
}

async function pickBgImage() {
  const files = await window.legado.pickFiles({
    title: '选择阅读背景图片',
    filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
  });
  if (!files.length) return;
  await store.saveSettings({ readerBgImage: files[0] });
}

function resetToDefault() {
  save({
    readerThemeId: 'warm-paper',
    fontFamily: WINDOWS_FONT_PRESETS[0].value,
    fontWeight: 'normal',
    fontSize: 19,
    lineHeight: 1.85,
    letterSpacing: 0.4,
    paragraphSpacing: 14,
    paragraphIndent: true,
    paragraphIndentCount: 2,
    textUnderline: 'none',
    textShadow: 0,
    readerCustomTextColor: '',
    readerCustomBgColor: '',
    readerCustomAccentColor: '',
    readerBgImage: '',
    readerBgAlpha: 100,
    readerPaddingTop: 24,
    readerPaddingBottom: 24,
    readerPaddingLeft: 36,
    readerPaddingRight: 36,
  });
  store.toast('已恢复默认阅读样式');
}
</script>

<style scoped>
.sheet-backdrop {
  position: fixed;
  inset: var(--lc-titlebar-h, 40px) 0 0 0;
  z-index: 65;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background: rgba(0, 0, 0, 0.12);
}

.style-sheet {
  background: rgba(var(--lc-surface-rgb), var(--rd-panel-alpha, 0.94));
  backdrop-filter: blur(24px) saturate(1.45);
  -webkit-backdrop-filter: blur(24px) saturate(1.45);
  border-top: 1px solid var(--lc-border);
  border-top-left-radius: 18px;
  border-top-right-radius: 18px;
  box-shadow: 0 -10px 32px rgba(0, 0, 0, 0.18);
  color: var(--lc-text);
}

.sheet-inner {
  max-width: 760px;
  margin: 0 auto;
  padding: 14px 18px 18px;
}

.ss-header {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 12px;
}

.ss-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ss-title {
  font-size: 14.5px;
  font-weight: 700;
}

.ss-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  padding: 4px;
  border-radius: 12px;
  background: rgba(var(--lc-glass-bar-rgb), 0.45);
}

.ss-tab {
  border: none;
  background: transparent;
  color: var(--lc-text-secondary);
  height: 34px;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.ss-tab.active {
  background: rgba(var(--lc-surface-rgb), 0.96);
  color: var(--lc-accent);
  box-shadow: var(--lc-shadow-sm);
}

.ss-body {
  max-height: 46vh;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-right: 4px;
}

.ss-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.ss-label {
  font-size: 13px;
  color: var(--lc-text);
  white-space: nowrap;
}

.ss-inline-ctrl {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  justify-content: flex-end;
}

.ss-inline-ctrl .lc-select {
  max-width: 300px;
}

.ss-seg {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  border-radius: 10px;
  background: rgba(var(--lc-glass-bar-rgb), 0.4);
}

.ss-seg.full {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
}

.ss-seg-btn {
  border: none;
  background: transparent;
  color: var(--lc-text-secondary);
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.ss-seg-btn.active {
  background: var(--lc-accent);
  color: #fff;
}

.ss-slider-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.ss-slider-head {
  display: flex;
  justify-content: space-between;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}

.ss-detail-bar {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ss-detail-bar input,
.ss-slider-row > input {
  flex: 1;
  width: 100%;
}

.ss-step {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.72);
  color: var(--lc-text);
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
}

.ss-theme-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}

.ss-theme-chip {
  height: 40px;
  border-radius: 10px;
  border: 2px solid var(--lc-border);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.ss-theme-chip.active {
  border-color: var(--lc-accent);
  box-shadow: 0 0 0 2px var(--lc-accent-soft);
}

.ss-color-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.ss-color-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-radius: 10px;
  border: 1px solid var(--lc-border);
  font-size: 12.5px;
  cursor: pointer;
}

.ss-color-btn input[type='color'] {
  width: 26px;
  height: 22px;
  border: none;
  background: transparent;
  cursor: pointer;
}

.ss-section-label {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--lc-text-secondary);
}

.ss-anim-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.ss-anim-hint {
  font-size: 11.5px;
  color: var(--lc-text-muted);
  margin-top: -4px;
}

.ss-anim-btn {
  height: 38px;
  border-radius: 10px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.65);
  color: var(--lc-text);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.ss-anim-btn.active {
  background: var(--lc-accent);
  color: #fff;
  border-color: transparent;
}

.ss-padding-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px 16px;
}

.ss-padding-grid label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--lc-text-secondary);
}
</style>
