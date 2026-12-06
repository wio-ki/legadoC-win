import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import type {
  AiChatSession,
  AiCreationProviderConfig,
  AiProviderConfig,
  AppSettings,
  Book,
  BookCollection,
  BookGroup,
  BookShortcut,
  BookSource,
  CreationCard,
  CreationResult,
  HighlightRule,
  HomepageCustomSet,
  HttpTTS,
  ReadRecord,
  ReadRecordDaily,
  ReplaceRule,
  RssArticle,
  RssSource,
  SearchResultBook,
  TtsScriptEngine,
  TtsVoiceInfo,
} from '../../shared/types';
import type { UpdateStateDto } from '../../shared/ipcApi';
import { DEFAULT_SETTINGS, READER_THEMES } from '../../shared/defaults';

export type MainTab = 'bookshelf' | 'homepage' | 'discovery' | 'rss' | 'read_record' | 'my';
export type SubPage =
  | null
  | 'search'
  | 'book_info'
  | 'reader'
  | 'sources'
  | 'replace'
  | 'highlights'
  | 'tts'
  | 'ai_center'
  | 'cache'
  | 'theme'
  | 'backup'
  | 'updater'
  | 'logs';

export interface ToastItem {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'error';
}

export const useAppStore = defineStore('app', () => {
  const ready = ref(false);
  const activeTab = ref<MainTab>('bookshelf');
  const subPage = ref<SubPage>(null);
  const previousSubPage = ref<SubPage>(null);
  const activeBookUrl = ref<string | null>(null);
  const activeBookInfo = ref<Book | SearchResultBook | null>(null);
  const shelfMultiSelect = ref(false);
  const miniMode = ref(false);
  const isFullscreen = ref(false);
  const isMaximized = ref(false);
  const commandPaletteOpen = ref(false);
  const searchInitialQuery = ref('');
  const aiInitialPrefill = ref('');
  const aiInitialContext = ref<{ bookUrl?: string; bookName?: string; chapterTitle?: string } | null>(null);

  const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS });
  const books = ref<Book[]>([]);
  const bookGroups = ref<BookGroup[]>([]);
  const collections = ref<BookCollection[]>([]);
  const shortcuts = ref<BookShortcut[]>([]);
  const bookSources = ref<BookSource[]>([]);
  const replaceRules = ref<ReplaceRule[]>([]);
  const highlightRules = ref<HighlightRule[]>([]);
  const httpTts = ref<HttpTTS[]>([]);
  const ttsScriptEngines = ref<TtsScriptEngine[]>([]);
  const builtinTtsVoices = ref<TtsVoiceInfo[]>([]);
  const rssSources = ref<RssSource[]>([]);
  const rssStars = ref<RssArticle[]>([]);
  const homepageSets = ref<HomepageCustomSet[]>([]);
  const readRecords = ref<ReadRecord[]>([]);
  const readRecordDaily = ref<ReadRecordDaily[]>([]);
  const aiProviders = ref<AiProviderConfig[]>([]);
  const aiCreationProviders = ref<AiCreationProviderConfig[]>([]);
  const aiSessions = ref<AiChatSession[]>([]);
  const creationCards = ref<CreationCard[]>([]);
  const creationResults = ref<CreationResult[]>([]);
  const searchHistory = ref<string[]>([]);
  const appInfo = ref({ version: '1.0.0', platform: 'win32', userDataDir: '', isPackaged: false });
  const updateState = ref<UpdateStateDto>({
    status: 'idle',
    currentVersion: '1.0.0',
    autoCheck: true,
  });

  const toasts = ref<ToastItem[]>([]);
  const systemDark = ref(window.matchMedia('(prefers-color-scheme: dark)').matches);

  // Listen to OS dark mode changes (Modern Web Guidance requirement)
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', (ev) => {
    systemDark.value = ev.matches;
    applyThemeToDom();
  });

  const effectiveTheme = computed<'light' | 'dark' | 'eink'>(() => {
    if (settings.value.themeMode === 'eink') return 'eink';
    if (settings.value.themeMode === 'dark') return 'dark';
    if (settings.value.themeMode === 'light') return 'light';
    return systemDark.value ? 'dark' : 'light';
  });

  // 全屏模式下始终隐藏上方标题栏；阅读页最大化且开启选项时也自动隐藏顶栏（鼠标移至屏幕上边缘浮现）
  const titleBarAutoHide = computed(
    () =>
      isFullscreen.value ||
      (subPage.value === 'reader' &&
        isMaximized.value &&
        settings.value.hideTitleBarOnMaximize !== false),
  );

  watch(
    titleBarAutoHide,
    (hidden) => {
      document.documentElement.style.setProperty('--lc-titlebar-h', hidden ? '0px' : '40px');
    },
    { immediate: true },
  );

  const activeBook = computed(() =>
    activeBookUrl.value ? books.value.find((b) => b.bookUrl === activeBookUrl.value) || null : null,
  );

  const activeReaderTheme = computed(() => {
    const selected =
      READER_THEMES.find((t) => t.id === settings.value.readerThemeId) || READER_THEMES[0];
    if (effectiveTheme.value === 'eink') {
      return READER_THEMES.find((t) => t.id === 'eink-bw') || selected;
    }
    if (effectiveTheme.value === 'dark' && !selected.isDark) {
      return READER_THEMES.find((t) => t.id === 'night-slate') || selected;
    }
    if (effectiveTheme.value === 'light' && (selected.isDark || selected.id === 'eink-bw')) {
      return READER_THEMES.find((t) => t.id === 'warm-paper') || selected;
    }
    return selected;
  });

  const wallpaperUrl = computed(() => {
    if (effectiveTheme.value === 'eink') return '';
    const raw =
      effectiveTheme.value === 'dark' ? settings.value.nightWallpaper : settings.value.dayWallpaper;
    if (!raw) return '';
    if (raw === 'builtin:day') return './themes/bg-day.jpg';
    if (raw === 'builtin:night') return './themes/bg-night.png';
    if (raw === 'builtin:dream') return './themes/bg-dream.png';
    if (/^(https?:|file:|data:|\.\/)/i.test(raw)) return raw;
    return `file:///${raw.replace(/\\/g, '/')}`;
  });

  function applyThemeToDom() {
    const root = document.documentElement;
    root.dataset.theme = effectiveTheme.value;
    root.dataset.glass = settings.value.bottomBarEffectMode;
    root.style.setProperty('--lc-accent', settings.value.accentColor || '#0A84FF');
    root.style.setProperty('--lc-corner-scale', String(settings.value.uiCornerScale ?? 1));

    // Align with legadoC: uiLayoutAlpha 0=opaque, 100=transparent
    const surfaceAlpha = Math.max(0.22, Math.min(1, 1 - (settings.value.uiLayoutAlpha ?? 28) / 100));
    const dialogAlpha = Math.max(0.35, Math.min(1, 1 - (settings.value.dialogAlpha ?? 32) / 100));
    const glassLevel =
      settings.value.bottomBarEffectMode === 'frosted'
        ? settings.value.frostedGlassLevel ?? 70
        : settings.value.liquidGlassLevel ?? 68;
    const blurPx =
      settings.value.bottomBarEffectMode === 'solid'
        ? 0
        : Math.round(8 + (glassLevel / 100) * 20);
    const dialogBlurPx = Math.round(((settings.value.dialogBlur ?? 85) / 100) * 28);

    root.style.setProperty('--lc-surface-alpha', surfaceAlpha.toFixed(2));
    root.style.setProperty('--lc-dialog-alpha', dialogAlpha.toFixed(2));
    root.style.setProperty('--lc-glass-blur', `${blurPx}px`);
    root.style.setProperty('--lc-dialog-blur', `${dialogBlurPx}px`);
    root.style.setProperty('--lc-bar-alpha', Math.max(0.42, surfaceAlpha - 0.06).toFixed(2));
    const panelAlpha = Math.max(0.35, Math.min(1, (settings.value.readerPanelAlpha ?? 90) / 100));
    root.style.setProperty('--rd-panel-alpha', panelAlpha.toFixed(2));
  }

  function toast(text: string, kind: ToastItem['kind'] = 'info', duration = 2600) {
    const id = Date.now() + Math.random();
    toasts.value.push({ id, text, kind });
    setTimeout(() => {
      toasts.value = toasts.value.filter((t) => t.id !== id);
    }, duration);
  }

  async function bootstrap() {
    const [
      st,
      bList,
      gList,
      cList,
      shList,
      srcList,
      repList,
      hlList,
      hTts,
      scriptTts,
      voices,
      rSrc,
      rStar,
      hpSets,
      recData,
      aiP,
      aiCP,
      aiSess,
      cards,
      results,
      hist,
      info,
      upd,
    ] = await Promise.all([
      window.legado.getSettings(),
      window.legado.getBooks(),
      window.legado.getBookGroups(),
      window.legado.getCollections(),
      window.legado.getShortcuts(),
      window.legado.getBookSources(),
      window.legado.getReplaceRules(),
      window.legado.getHighlightRules(),
      window.legado.getHttpTts(),
      window.legado.getTtsScriptEngines(),
      window.legado.getBuiltinTtsVoices(),
      window.legado.getRssSources(),
      window.legado.getRssStars(),
      window.legado.getHomepageSets(),
      window.legado.getReadRecords(),
      window.legado.getAiProviders(),
      window.legado.getAiCreationProviders(),
      window.legado.getAiSessions(),
      window.legado.getCreationCards(),
      window.legado.getCreationResults(),
      window.legado.getSearchHistory(),
      window.legado.getAppInfo(),
      window.legado.getUpdateState(),
    ]);

    settings.value = st;
    books.value = bList;
    bookGroups.value = gList;
    collections.value = cList;
    shortcuts.value = shList;
    bookSources.value = srcList;
    replaceRules.value = repList;
    highlightRules.value = hlList;
    httpTts.value = hTts;
    ttsScriptEngines.value = scriptTts;
    builtinTtsVoices.value = voices;
    rssSources.value = rSrc;
    rssStars.value = rStar;
    homepageSets.value = hpSets;
    readRecords.value = recData.records;
    readRecordDaily.value = recData.daily;
    aiProviders.value = aiP;
    aiCreationProviders.value = aiCP;
    aiSessions.value = aiSess;
    creationCards.value = cards;
    creationResults.value = results;
    searchHistory.value = hist;
    appInfo.value = info;
    updateState.value = upd;

    window.legado.onUpdateState((next) => {
      updateState.value = next;
    });

    const syncWindowState = async () => {
      try {
        const ws = await window.legado.getWindowState();
        isFullscreen.value = Boolean(ws.isFullscreen);
        isMaximized.value = Boolean(ws.isMaximized);
      } catch {
        // ignore
      }
    };
    await syncWindowState();
    window.legado.onWindowStateChange((ws) => {
      isFullscreen.value = Boolean(ws.isFullscreen);
      isMaximized.value = Boolean(ws.isMaximized);
    });
    window.addEventListener('resize', () => {
      void syncWindowState();
    });

    applyThemeToDom();
    registerCustomFonts();
    ready.value = true;
  }

  function registerCustomFonts() {
    const fonts = settings.value.customFonts || [];
    for (const f of fonts) {
      if (!f.name || !f.filePath) continue;
      const url = `file:///${f.filePath.replace(/\\/g, '/')}`;
      const face = new FontFace(f.name, `url("${url}")`);
      face
        .load()
        .then((loaded) => document.fonts.add(loaded))
        .catch(() => undefined);
    }
  }

  async function toggleMiniMode(force?: boolean) {
    const next = force !== undefined ? force : !miniMode.value;
    miniMode.value = await window.legado.setMiniMode(next);
  }

  async function toggleFullscreen(force?: boolean) {
    isFullscreen.value = await window.legado.windowToggleFullscreen(force);
  }

  async function saveSettings(patch: Partial<AppSettings>) {
    settings.value = await window.legado.updateSettings(patch);
    applyThemeToDom();
    if (patch.customFonts) registerCustomFonts();
  }

  async function reloadBooks() {
    const [b, c, s, g] = await Promise.all([
      window.legado.getBooks(),
      window.legado.getCollections(),
      window.legado.getShortcuts(),
      window.legado.getBookGroups(),
    ]);
    books.value = b;
    collections.value = c;
    shortcuts.value = s;
    bookGroups.value = g;
  }

  async function reloadSources() {
    bookSources.value = await window.legado.getBookSources();
  }

  async function reloadReadRecords() {
    const data = await window.legado.getReadRecords();
    readRecords.value = data.records;
    readRecordDaily.value = data.daily;
  }

  function openReader(bookUrl: string) {
    activeBookUrl.value = bookUrl;
    previousSubPage.value = subPage.value;
    subPage.value = 'reader';
  }

  function openBookInfo(bookOrResult: Book | SearchResultBook) {
    activeBookInfo.value = bookOrResult;
    previousSubPage.value = subPage.value === 'book_info' ? previousSubPage.value : subPage.value;
    subPage.value = 'book_info';
  }

  function openSearch(query = '') {
    searchInitialQuery.value = query;
    previousSubPage.value = null;
    subPage.value = 'search';
  }

  function openAiCenter(prefill = '', context?: { bookUrl?: string; bookName?: string; chapterTitle?: string }) {
    aiInitialPrefill.value = prefill;
    aiInitialContext.value = context || null;
    previousSubPage.value = subPage.value;
    subPage.value = 'ai_center';
  }

  function closeSubPage() {
    if (subPage.value === 'book_info' && previousSubPage.value === 'search') {
      subPage.value = 'search';
      previousSubPage.value = null;
      return;
    }
    if (subPage.value === 'book_info' && previousSubPage.value === 'reader') {
      subPage.value = 'reader';
      previousSubPage.value = null;
      return;
    }
    subPage.value = null;
    previousSubPage.value = null;
  }

  function switchTab(tab: MainTab) {
    activeTab.value = tab;
    subPage.value = null;
  }

  return {
    ready,
    activeTab,
    subPage,
    previousSubPage,
    activeBookUrl,
    activeBookInfo,
    activeBook,
    shelfMultiSelect,
    miniMode,
    isFullscreen,
    isMaximized,
    titleBarAutoHide,
    commandPaletteOpen,
    toggleMiniMode,
    toggleFullscreen,
    searchInitialQuery,
    aiInitialPrefill,
    aiInitialContext,
    settings,
    books,
    bookGroups,
    collections,
    shortcuts,
    bookSources,
    replaceRules,
    highlightRules,
    httpTts,
    ttsScriptEngines,
    builtinTtsVoices,
    rssSources,
    rssStars,
    homepageSets,
    readRecords,
    readRecordDaily,
    aiProviders,
    aiCreationProviders,
    aiSessions,
    creationCards,
    creationResults,
    searchHistory,
    appInfo,
    updateState,
    toasts,
    effectiveTheme,
    activeReaderTheme,
    wallpaperUrl,
    applyThemeToDom,
    toast,
    bootstrap,
    saveSettings,
    reloadBooks,
    reloadSources,
    reloadReadRecords,
    openReader,
    openBookInfo,
    openSearch,
    openAiCenter,
    closeSubPage,
    switchTab,
  };
});
