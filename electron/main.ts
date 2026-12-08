import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  powerSaveBlocker,
  session,
  shell,
  Tray,
} from 'electron';
import { LegadoStore } from './store';
import { BookSourceEngine } from './engine/bookSourceEngine';
import { importLocalBook } from './engine/localBookParser';
import {
  getSourceSession,
  installMediaHeaderInterceptor,
  openSourceBrowserWindow,
} from './engine/webViewFetcher';
import { ReviewEngine } from './engine/reviewEngine';
import { TtsEngineService } from './engine/ttsEngine';
import { AiEngineService } from './engine/aiEngine';
import { RssEngineService } from './engine/rssEngine';
import { BackupSyncService } from './engine/backupService';
import { BookToolsService } from './engine/bookTools';
import { CacheManagerService } from './engine/cacheManager';
import { LegadoWebServer } from './engine/webServer';
import { AppUpdaterService } from './updater';
import log from './logger';
import type {
  AiChapterPurifyConfig,
  AiChatSession,
  AiCreationProviderConfig,
  AiProviderConfig,
  AppSettings,
  Book,
  BookCollection,
  BookGroup,
  BookIllustration,
  Bookmark,
  BookSource,
  BookTtsVoiceBinding,
  CreationCard,
  HighlightRule,
  HomepageCustomSet,
  HttpTTS,
  ReplaceRule,
  ReviewBubble,
  RssArticle,
  RssSource,
  StoryboardSegment,
  TtsEngineKind,
  TtsScriptEngine,
} from '../shared/types';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let powerBlockerId: number | null = null;

let store: LegadoStore;
let bookEngine: BookSourceEngine;
let reviewEngine: ReviewEngine;
let ttsEngine: TtsEngineService;
let aiEngine: AiEngineService;
let rssEngine: RssEngineService;
let backupService: BackupSyncService;
let bookTools: BookToolsService;
let cacheManager: CacheManagerService;
let webServer: LegadoWebServer;
let updater: AppUpdaterService;
let savedNormalBounds: Electron.Rectangle | null = null;
let isMiniMode = false;

function broadcastWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('win:state-changed', {
    isFullscreen: mainWindow.isFullScreen(),
    isMaximized: mainWindow.isMaximized(),
  });
}

function getIconPath(): string {
  const candidates = [
    path.join(__dirname, '../build/icon.ico'),
    path.join(__dirname, '../build/app-icon.ico'),
    path.join(__dirname, '../dist/icon.png'),
    path.join(__dirname, '../public/icon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || '';
}

function registerBossKey(accelerator: string) {
  globalShortcut.unregisterAll();
  if (!accelerator || !accelerator.trim()) return;
  try {
    globalShortcut.register(accelerator.trim(), () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (mainWindow.isVisible()) {
        mainWindow.hide();
      } else {
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch (e) {
    log.warn('[shortcut] registerBossKey failed:', e);
  }
}

function createTray() {
  const iconPath = getIconPath();
  const img = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  tray = new Tray(img.resize({ width: 16, height: 16 }));
  tray.setToolTip('阅读C · Windows 桌面版');
  const menu = Menu.buildFromTemplate([
    {
      label: '显示 / 隐藏 阅读C',
      click: () => {
        if (!mainWindow) return;
        if (mainWindow.isVisible()) mainWindow.hide();
        else {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: '检查更新',
      click: () => {
        mainWindow?.show();
        updater.checkForUpdates(true);
      },
    },
    { type: 'separator' },
    {
      label: '退出 阅读C',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) mainWindow.focus();
    else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function createWindow() {
  const settings = store.getSettings();
  const iconPath = getIconPath();

  mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 820,
    minHeight: 600,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: settings.themeMode === 'dark' ? '#111113' : '#F7F7FA',
    icon: iconPath || undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false, // allow local file:// covers & reader images cleanly
      webviewTag: true, // enable in-app BottomWebViewSheet (<webview>) for 段评 / 本章说 / 书籍讨论
    },
  });

  if (settings.alwaysOnTop) mainWindow.setAlwaysOnTop(true);
  if (settings.windowOpacity < 1) {
    mainWindow.setOpacity(Math.max(0.35, Math.min(1, settings.windowOpacity)));
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    broadcastWindowState();
  });

  mainWindow.on('enter-full-screen', broadcastWindowState);
  mainWindow.on('leave-full-screen', broadcastWindowState);
  mainWindow.on('maximize', broadcastWindowState);
  mainWindow.on('unmaximize', broadcastWindowState);
  mainWindow.on('resized', broadcastWindowState);

  mainWindow.on('close', (ev) => {
    if (!isQuitting && store.getSettings().minimizeToTray) {
      ev.preventDefault();
      mainWindow?.hide();
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  updater.attachWindow(mainWindow);
  bookEngine.setMainWindow(mainWindow);
  if (settings.updateAutoCheck) {
    setTimeout(() => {
      updater.checkForUpdates(false).catch(() => undefined);
    }, 4500);
  }
}

function registerIpcHandlers() {
  // Window & App
  ipcMain.handle('win:minimize', () => mainWindow?.minimize());
  ipcMain.handle('win:maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false);
      broadcastWindowState();
      return false;
    }
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      broadcastWindowState();
      return false;
    }
    mainWindow.maximize();
    broadcastWindowState();
    return true;
  });
  ipcMain.handle('win:fullscreen', (_e, force?: boolean) => {
    if (!mainWindow) return false;
    const next = typeof force === 'boolean' ? force : !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    broadcastWindowState();
    setTimeout(broadcastWindowState, 80);
    return mainWindow.isFullScreen();
  });
  ipcMain.handle('win:state', () => ({
    isFullscreen: Boolean(mainWindow?.isFullScreen()),
    isMaximized: Boolean(mainWindow?.isMaximized()),
  }));
  ipcMain.handle('win:close', () => {
    if (store.getSettings().minimizeToTray) {
      mainWindow?.hide();
    } else {
      isQuitting = true;
      app.quit();
    }
  });
  ipcMain.handle('win:hide', () => mainWindow?.hide());
  ipcMain.handle('win:always-on-top', (_e, flag: boolean) => {
    mainWindow?.setAlwaysOnTop(Boolean(flag));
    store.updateSettings({ alwaysOnTop: Boolean(flag) });
  });
  ipcMain.handle('win:opacity', (_e, opacity: number) => {
    const clamped = Math.max(0.35, Math.min(1, Number(opacity) || 1));
    mainWindow?.setOpacity(clamped);
    store.updateSettings({ windowOpacity: clamped });
  });
  ipcMain.handle('win:keep-screen-on', (_e, flag: boolean) => {
    if (flag && powerBlockerId === null) {
      powerBlockerId = powerSaveBlocker.start('prevent-display-sleep');
    } else if (!flag && powerBlockerId !== null) {
      powerSaveBlocker.stop(powerBlockerId);
      powerBlockerId = null;
    }
  });
  ipcMain.handle('win:mini-mode', (_e, flag: boolean) => {
    if (!mainWindow) return false;
    isMiniMode = Boolean(flag);
    if (isMiniMode) {
      savedNormalBounds = mainWindow.getBounds();
      mainWindow.setMinimumSize(340, 260);
      mainWindow.setSize(440, 620);
      mainWindow.setAlwaysOnTop(true);
      mainWindow.setOpacity(Math.min(store.getSettings().windowOpacity, 0.92));
    } else {
      mainWindow.setMinimumSize(820, 600);
      if (savedNormalBounds) mainWindow.setBounds(savedNormalBounds);
      else mainWindow.setSize(1240, 820);
      mainWindow.setAlwaysOnTop(store.getSettings().alwaysOnTop);
      mainWindow.setOpacity(store.getSettings().windowOpacity);
    }
    return isMiniMode;
  });
  ipcMain.handle('app:open-external', (_e, url: string) => shell.openExternal(url));
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    userDataDir: app.getPath('userData'),
    isPackaged: app.isPackaged,
  }));
  ipcMain.handle('app:logs', () => log.getLogs());
  ipcMain.handle('app:logs-clear', () => log.clear());

  // Dialogs
  ipcMain.handle(
    'dialog:pick-files',
    async (_e, opts: { title?: string; filters?: Electron.FileFilter[]; multi?: boolean }) => {
      if (!mainWindow) return [];
      const res = await dialog.showOpenDialog(mainWindow, {
        title: opts?.title || '选择文件',
        filters: opts?.filters,
        properties: opts?.multi ? ['openFile', 'multiSelections'] : ['openFile'],
      });
      return res.canceled ? [] : res.filePaths;
    },
  );
  ipcMain.handle(
    'dialog:pick-save',
    async (_e, opts: { title?: string; defaultName?: string; filters?: Electron.FileFilter[] }) => {
      if (!mainWindow) return null;
      const res = await dialog.showSaveDialog(mainWindow, {
        title: opts?.title || '保存文件',
        defaultPath: opts?.defaultName,
        filters: opts?.filters,
      });
      return res.canceled ? null : res.filePath || null;
    },
  );

  // Settings
  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:update', (_e, patch: Partial<AppSettings>) => {
    const updated = store.updateSettings(patch);
    if (patch.bossKey !== undefined) registerBossKey(updated.bossKey);
    if (patch.alwaysOnTop !== undefined) mainWindow?.setAlwaysOnTop(updated.alwaysOnTop);
    if (patch.windowOpacity !== undefined) {
      mainWindow?.setOpacity(Math.max(0.35, Math.min(1, updated.windowOpacity)));
    }
    if (patch.updateMirrorUrl !== undefined || patch.updateAutoCheck !== undefined) {
      updater.setConfig(updated.updateMirrorUrl, updated.updateAutoCheck);
    }
    return updated;
  });

  // Bookshelf, Groups, Collections, Shortcuts
  ipcMain.handle('books:list', () => store.getBooks());
  ipcMain.handle('books:save', (_e, book: Book) => store.saveBook(book));
  ipcMain.handle('books:delete', (_e, bookUrl: string) => store.deleteBook(bookUrl));
  ipcMain.handle('books:import-local', async (_e, filePaths: string[]) => {
    const imported: Book[] = [];
    for (const p of filePaths) {
      const b = await importLocalBook(p, store);
      imported.push(b);
    }
    return imported;
  });
  ipcMain.handle('groups:list', () => store.getBookGroups());
  ipcMain.handle('groups:save', (_e, g: BookGroup) => store.saveBookGroup(g));
  ipcMain.handle('groups:delete', (_e, id: number) => store.deleteBookGroup(id));
  ipcMain.handle('collections:list', () => store.getCollections());
  ipcMain.handle('collections:save', (_e, c: BookCollection) => store.saveCollection(c));
  ipcMain.handle('collections:delete', (_e, id: string) => store.deleteCollection(id));
  ipcMain.handle('collections:move-books', (_e, urls: string[], targetId: string | null) =>
    store.moveBooksToCollection(urls, targetId),
  );
  ipcMain.handle('shortcuts:list', () => store.getShortcuts());
  ipcMain.handle('shortcuts:create', (_e, bookUrl: string, colId: string | null, groupId = -1) =>
    store.createShortcut(bookUrl, colId, groupId),
  );
  ipcMain.handle('shortcuts:delete', (_e, id: number) => store.deleteShortcut(id));

  // Chapters & Reading
  ipcMain.handle('chapters:list', (_e, bookUrl: string) => store.getChapters(bookUrl));
  ipcMain.handle('chapters:refresh', async (_e, bookUrl: string) => {
    const book = store.getBook(bookUrl);
    if (!book) throw new Error('书籍不在书架中');
    return bookEngine.fetchChapters(book);
  });
  ipcMain.handle('books:fetch-info', async (_e, bookUrl: string) => {
    const book = store.getBook(bookUrl);
    if (!book) throw new Error('书籍不在书架中');
    return bookEngine.fetchBookInfo(book);
  });
  ipcMain.handle(
    'chapters:content',
    async (_e, bookUrl: string, chapterIndex: number, forceRefresh = false, silent = false) => {
      const book = store.getBook(bookUrl);
      if (!book) throw new Error('找不到书籍');
      let chapters = store.getChapters(bookUrl);
      if (chapters.length === 0 && book.origin !== 'loc_book') {
        chapters = await bookEngine.fetchChapters(book);
      }
      const chapter = chapters[chapterIndex];
      if (!chapter) throw new Error(`章节索引 ${chapterIndex} 不存在`);
      return bookEngine.fetchChapterContent(book, chapter, forceRefresh, 0, Boolean(silent));
    },
  );
  ipcMain.handle('chapters:cached-indices', (_e, bookUrl: string) =>
    store.getCachedChapterIndices(bookUrl),
  );
  ipcMain.handle(
    'chapters:cache-batch',
    async (_e, bookUrl: string, startIndex: number, endIndex: number) => {
      const book = store.getBook(bookUrl);
      if (!book) throw new Error('找不到书籍');
      const chapters = store.getChapters(bookUrl);
      let done = 0;
      let failed = 0;
      const hi = Math.min(chapters.length - 1, endIndex);
      for (let i = Math.max(0, startIndex); i <= hi; i++) {
        try {
          await bookEngine.fetchChapterContent(book, chapters[i], false, 0, true);
          done++;
        } catch {
          failed++;
        }
      }
      return { done, failed };
    },
  );
  ipcMain.handle(
    'books:search-content',
    (_e, bookUrl: string, query: string, opts?: { isRegex?: boolean }) =>
      bookTools.searchInBook(bookUrl, query, opts),
  );
  ipcMain.handle(
    'books:export',
    (_e, bookUrl: string, destPath: string, format: 'txt' | 'zip') =>
      bookTools.exportBook(bookUrl, destPath, format),
  );
  ipcMain.handle('books:import-archive', (_e, zipPath: string) =>
    bookTools.importBookArchiveZip(zipPath),
  );
  ipcMain.handle('sources:debug', (_e, sourceUrl: string, keyword: string) =>
    bookTools.debugBookSource(sourceUrl, keyword),
  );
  ipcMain.handle('sources:export-json', (_e, destPath: string) => {
    const list = store.getBookSources();
    fs.writeFileSync(destPath, JSON.stringify(list, null, 2), 'utf8');
    return { count: list.length, filePath: destPath };
  });

  // Book Sources
  ipcMain.handle('sources:list', () => store.getBookSources());
  ipcMain.handle('sources:save', (_e, sources: BookSource[]) => store.saveBookSources(sources));
  ipcMain.handle('sources:delete', (_e, urls: string[]) => store.deleteBookSources(urls));
  ipcMain.handle('sources:import-url', (_e, url: string) => bookEngine.importSourcesFromUrl(url));
  ipcMain.handle('sources:import-file', (_e, filePath: string) => {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    const list: BookSource[] = Array.isArray(parsed) ? parsed : [parsed];
    return store.saveBookSources(list);
  });
  ipcMain.handle(
    'sources:search',
    (_e, keyword: string, opts?: { sourceUrls?: string[]; page?: number }) => {
      store.addSearchHistory(keyword);
      return bookEngine.searchBooks(keyword, opts);
    },
  );
  ipcMain.handle('sources:explore-cats', async (_e, sourceUrl: string) => {
    const src = store.getBookSource(sourceUrl);
    return src ? bookEngine.parseExploreCategoriesAsync(src) : [];
  });
  ipcMain.handle('sources:explore-books', (_e, sourceUrl: string, exploreUrl: string, page = 1) => {
    const src = store.getBookSource(sourceUrl);
    if (!src) throw new Error('书源不存在');
    return bookEngine.fetchExploreBooks(src, exploreUrl, page);
  });
  ipcMain.handle('sources:login-browser', (_e, url: string, title?: string) =>
    openSourceBrowserWindow(url, title, store),
  );
  ipcMain.handle('sources:login-ui', async (_e, sourceUrl: string) => {
    const src = store.getBookSource(sourceUrl);
    if (!src) throw new Error('书源不存在');
    return bookEngine.resolveSourceLoginUi(src);
  });
  ipcMain.handle(
    'sources:login-action',
    async (
      _e,
      sourceUrl: string,
      actionJs: string,
      formValues: Record<string, string>,
      saveLoginInfo = true,
    ) => {
      const src = store.getBookSource(sourceUrl);
      if (!src) throw new Error('书源不存在');
      return bookEngine.runSourceLoginAction(src, actionJs, formValues, saveLoginInfo);
    },
  );
  ipcMain.handle(
    'sources:content-action',
    async (
      _e,
      sourceUrl: string,
      actionJs: string,
      ctx?: { bookUrl?: string; chapterIndex?: number },
    ) => {
      const src = store.getBookSource(sourceUrl);
      if (!src) throw new Error('书源不存在');
      const book = ctx?.bookUrl ? store.getBook(ctx.bookUrl) : undefined;
      const chapters = ctx?.bookUrl ? store.getChapters(ctx.bookUrl) : [];
      const chapter =
        typeof ctx?.chapterIndex === 'number' ? chapters[ctx.chapterIndex] : undefined;
      return bookEngine.runSourceContentAction(src, actionJs, book, chapter);
    },
  );
  ipcMain.handle(
    'sources:login-submit',
    async (_e, sourceUrl: string, formValues: Record<string, string>) => {
      const src = store.getBookSource(sourceUrl);
      if (!src) throw new Error('书源不存在');
      return bookEngine.submitSourceLogin(src, formValues);
    },
  );
  ipcMain.handle('sources:login-clear-header', (_e, sourceUrl: string) => {
    store.removeSourceLoginHeader(sourceUrl);
  });
  ipcMain.handle('sources:save-var', (_e, sourceUrl: string, value: string) => {
    store.setSourceVariable(sourceUrl, value);
  });
  ipcMain.handle('sources:fuse', (_e, audioUrl: string, textUrl: string) =>
    bookEngine.fuseAudioAndTextBooks(audioUrl, textUrl),
  );
  ipcMain.handle('sources:fuse-clear', (_e, audioUrl: string) =>
    bookEngine.clearAudioTextFusion(audioUrl),
  );
  ipcMain.handle('search:history', () => store.getSearchHistory());
  ipcMain.handle('search:history-add', (_e, k: string) => store.addSearchHistory(k));
  ipcMain.handle('search:history-clear', () => store.clearSearchHistory());

  // Rules, Bookmarks, Highlights, Illustrations
  ipcMain.handle('replace:list', () => store.getReplaceRules());
  ipcMain.handle('replace:save', (_e, rules: ReplaceRule[]) => store.saveReplaceRules(rules));
  ipcMain.handle('replace:delete', (_e, id: number) => store.deleteReplaceRule(id));
  ipcMain.handle('bookmarks:list', (_e, bookUrl?: string) => store.getBookmarks(bookUrl));
  ipcMain.handle('bookmarks:save', (_e, bm: Bookmark) => store.saveBookmark(bm));
  ipcMain.handle('bookmarks:delete', (_e, time: number) => store.deleteBookmark(time));
  ipcMain.handle('highlights:list', () => store.getHighlightRules());
  ipcMain.handle('highlights:save', (_e, r: HighlightRule) => store.saveHighlightRule(r));
  ipcMain.handle('highlights:delete', (_e, id: string) => store.deleteHighlightRule(id));
  ipcMain.handle('illustrations:list', (_e, bookUrl?: string, chapterIndex?: number) =>
    store.getIllustrations(bookUrl, chapterIndex),
  );
  ipcMain.handle('illustrations:save', (_e, ill: BookIllustration) => store.saveIllustration(ill));
  ipcMain.handle('illustrations:delete', (_e, id: string) => store.deleteIllustration(id));

  // Reviews
  ipcMain.handle(
    'reviews:fetch',
    async (_e, bookUrl: string, chapterIndex: number, bubble: ReviewBubble, force = false) => {
      const book = store.getBook(bookUrl);
      const chapters = store.getChapters(bookUrl);
      const chapter = chapters[chapterIndex];
      if (!book || !chapter) throw new Error('找不到对应章节');
      return reviewEngine.fetchReviews(book, chapter, bubble, force);
    },
  );
  ipcMain.handle('reviews:submit', (_e, input) => reviewEngine.submitPendingComment(input));
  ipcMain.handle('reviews:pending-list', (_e, bookUrl?: string) => store.getPendingReviews(bookUrl));
  ipcMain.handle('reviews:pending-delete', (_e, id: string) => store.deletePendingReview(id));

  // TTS
  ipcMain.handle('tts:voices', () => ttsEngine.getBuiltinVoices());
  ipcMain.handle('tts:http-list', () => store.getHttpTts());
  ipcMain.handle('tts:http-save', (_e, items: HttpTTS[]) => store.saveHttpTts(items));
  ipcMain.handle('tts:http-delete', (_e, id: number) => store.deleteHttpTts(id));
  ipcMain.handle('tts:script-list', () => ttsEngine.getScriptEngines());
  ipcMain.handle('tts:script-save', (_e, engine: TtsScriptEngine) =>
    ttsEngine.saveScriptEngine(engine),
  );
  ipcMain.handle('tts:script-delete', (_e, id: string) => ttsEngine.deleteScriptEngine(id));
  ipcMain.handle('tts:script-import', (_e, text: string) => ttsEngine.importScriptOrHttpText(text));
  ipcMain.handle('tts:script-restore', () => ttsEngine.restoreBuiltinScripts());
  ipcMain.handle('tts:script-options', (_e, engineId: string) =>
    ttsEngine.loadScriptOptions(engineId),
  );
  ipcMain.handle('tts:script-voices', (_e, engineId: string, forceRefresh?: boolean) =>
    ttsEngine.fetchScriptVoices(engineId, Boolean(forceRefresh)),
  );
  ipcMain.handle('tts:bindings-list', (_e, bookUrl?: string) => store.getTtsVoiceBindings(bookUrl));
  ipcMain.handle('tts:bindings-save', (_e, b: BookTtsVoiceBinding) => store.saveTtsVoiceBinding(b));
  ipcMain.handle('tts:bindings-delete', (_e, id: string) => store.deleteTtsVoiceBinding(id));
  ipcMain.handle('tts:synthesize', async (_e, opts) => {
    const useCache =
      !opts.skipCache && store.getSettings().ttsDiskCacheEnabled && Boolean(opts.bookUrl);
    const modelTag =
      opts.model || (opts.engine === 'openai' ? store.getSettings().ttsOpenAiModel || '' : '');
    const voiceKey = `${opts.engine}|${opts.scriptEngineId || opts.httpTtsId || modelTag}|${opts.voiceId || ''}|${opts.styleId || ''}`;
    if (useCache) {
      const hit = cacheManager.getCachedTtsAudio(
        opts.bookUrl,
        voiceKey,
        opts.rate ?? 1,
        opts.text || '',
      );
      if (hit) {
        return {
          audioBase64: hit.base64,
          mimeType: hit.mimeType,
          usedEngine: opts.engine,
          fromCache: true,
        };
      }
    }
    const res = await ttsEngine.synthesize(opts);
    if (useCache && res.audioBase64) {
      cacheManager.saveCachedTtsAudio(
        opts.bookUrl,
        voiceKey,
        opts.rate ?? 1,
        opts.text || '',
        res.audioBase64,
        res.mimeType,
      );
    }
    return { ...res, fromCache: false };
  });
  ipcMain.handle(
    'tts:resolve-segment',
    (
      _e,
      bookUrl: string,
      segment: StoryboardSegment,
      fallbackEngine: TtsEngineKind,
      fallbackVoiceId: string,
      fallbackScriptEngineId?: string,
    ) =>
      ttsEngine.resolveVoiceForSegment(
        bookUrl,
        segment,
        fallbackEngine,
        fallbackVoiceId,
        fallbackScriptEngineId,
      ),
  );

  // Cache Manager
  ipcMain.handle('cache:stats', () => cacheManager.getAllCacheStats());
  ipcMain.handle('cache:tts', (_e, bookUrl: string, start: number, end: number) =>
    cacheManager.cacheChapterTtsAudio(bookUrl, start, end),
  );
  ipcMain.handle('cache:reviews', (_e, bookUrl: string, start: number, end: number) =>
    cacheManager.cacheChapterReviews(bookUrl, start, end),
  );
  ipcMain.handle(
    'cache:clear',
    (_e, bookUrl: string, scope: 'text' | 'tts' | 'reviews' | 'all') =>
      cacheManager.clearBookCache(bookUrl, scope),
  );

  // Local Web Server
  ipcMain.handle('web:status', () => webServer.getStatus());
  ipcMain.handle('web:start', (_e, port?: number) =>
    webServer.start(port || store.getSettings().webServerPort || 1122),
  );
  ipcMain.handle('web:stop', () => webServer.stop());

  // AI Suite
  ipcMain.handle('ai:providers-list', () => store.getAiProviders());
  ipcMain.handle('ai:providers-save', (_e, list: AiProviderConfig[]) => store.saveAiProviders(list));
  ipcMain.handle('ai:creation-providers-list', () => store.getAiCreationProviders());
  ipcMain.handle('ai:creation-providers-save', (_e, list: AiCreationProviderConfig[]) =>
    store.saveAiCreationProviders(list),
  );
  ipcMain.handle('ai:sessions-list', () => store.getAiSessions());
  ipcMain.handle('ai:sessions-save', (_e, s: AiChatSession) => store.saveAiSession(s));
  ipcMain.handle('ai:sessions-delete', (_e, id: string) => store.deleteAiSession(id));
  ipcMain.handle('ai:chat-stream', (_e, req) => aiEngine.streamChat(req, mainWindow));
  ipcMain.handle(
    'ai:purify',
    (_e, bookName: string, paragraphs: string[], cfg: AiChapterPurifyConfig) =>
      aiEngine.purifyChapter(bookName, paragraphs, cfg),
  );
  ipcMain.handle('ai:storyboard', (_e, paragraphs: string[]) =>
    aiEngine.analyzeChapterStoryboard(paragraphs),
  );
  ipcMain.handle('ai:cards-list', () => store.getCreationCards());
  ipcMain.handle('ai:cards-save', (_e, c: CreationCard) => store.saveCreationCard(c));
  ipcMain.handle('ai:cards-delete', (_e, id: string) => store.deleteCreationCard(id));
  ipcMain.handle('ai:results-list', () => store.getCreationResults());
  ipcMain.handle('ai:results-delete', (_e, id: string) => store.deleteCreationResult(id));
  ipcMain.handle('ai:compose-prompt', (_e, cards: CreationCard[]) =>
    aiEngine.composeCreationPrompt(cards),
  );
  ipcMain.handle('ai:generate-image', (_e, params) => aiEngine.generateImage(params));
  ipcMain.handle('ai:generate-video', (_e, params) => aiEngine.generateVideo(params));

  // RSS, Homepage, ReadRecord
  ipcMain.handle('rss:sources-list', () => store.getRssSources());
  ipcMain.handle('rss:sources-save', (_e, list: RssSource[]) => store.saveRssSources(list));
  ipcMain.handle('rss:sources-delete', (_e, url: string) => store.deleteRssSource(url));
  ipcMain.handle('rss:fetch', (_e, sourceUrl: string) => {
    const src = store.getRssSources().find((s) => s.sourceUrl === sourceUrl);
    if (!src) throw new Error('订阅源不存在');
    return rssEngine.fetchArticles(src);
  });
  ipcMain.handle('rss:stars-list', () => store.getRssStars());
  ipcMain.handle('rss:stars-toggle', (_e, article: RssArticle) => store.toggleRssStar(article));
  ipcMain.handle('homepage:sets-list', () => store.getHomepageSets());
  ipcMain.handle('homepage:sets-save', (_e, sets: HomepageCustomSet[]) =>
    store.saveHomepageSets(sets),
  );
  ipcMain.handle('record:list', () => store.getReadRecords());
  ipcMain.handle(
    'record:add',
    (_e, bookName: string, author: string, deltaMs: number, words = 0, chapters = 0) =>
      store.addReadTime(bookName, author, deltaMs, words, chapters),
  );

  // Backup, WebDAV, Phone Sync
  ipcMain.handle('backup:export-zip', (_e, destPath: string) =>
    backupService.exportBackupToFile(destPath),
  );
  ipcMain.handle('backup:restore-zip', (_e, filePath: string) =>
    backupService.restoreFromZipBuffer(fs.readFileSync(filePath)),
  );
  ipcMain.handle('webdav:upload-backup', () => backupService.webdavUploadBackup());
  ipcMain.handle('webdav:list-backups', () => backupService.webdavListBackups());
  ipcMain.handle('webdav:restore-backup', (_e, fileName: string) =>
    backupService.webdavRestoreBackup(fileName),
  );
  ipcMain.handle('webdav:sync-progress', (_e, bookUrl: string) => {
    const book = store.getBook(bookUrl);
    if (!book) throw new Error('找不到书籍');
    return backupService.syncBookProgressToWebDav(book);
  });
  ipcMain.handle('webdav:pull-progress', (_e, bookUrl: string) => {
    const book = store.getBook(bookUrl);
    if (!book) throw new Error('找不到书籍');
    return backupService.pullBookProgressFromWebDav(book);
  });
  ipcMain.handle('sync:phone', (_e, phoneUrl: string) =>
    backupService.syncFromPhoneWebService(phoneUrl),
  );

  // Auto Updater
  ipcMain.handle('updater:state', () => updater.getState());
  ipcMain.handle('updater:check', (_e, manual = false) => updater.checkForUpdates(manual));
  ipcMain.handle('updater:download', () => updater.downloadUpdate());
  ipcMain.handle('updater:install', () => {
    isQuitting = true;
    updater.quitAndInstall();
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

  app.whenReady().then(() => {
    installMediaHeaderInterceptor(session.defaultSession);
    installMediaHeaderInterceptor(getSourceSession());
    store = new LegadoStore(app.getPath('userData'));
    bookEngine = new BookSourceEngine(store);
    reviewEngine = new ReviewEngine(store);
    ttsEngine = new TtsEngineService(store);
    aiEngine = new AiEngineService(store);
    rssEngine = new RssEngineService(store);
    backupService = new BackupSyncService(store);
    bookTools = new BookToolsService(store, bookEngine);
    cacheManager = new CacheManagerService(store, bookEngine, reviewEngine, ttsEngine);
    webServer = new LegadoWebServer(store, bookEngine);
    const settings = store.getSettings();
    updater = new AppUpdaterService(settings.updateMirrorUrl, settings.updateAutoCheck);
    if (settings.webServerAutoStart) {
      webServer.start(settings.webServerPort || 1122).catch(() => undefined);
    }

    registerIpcHandlers();
    createTray();
    createWindow();
    registerBossKey(settings.bossKey);
    log.info('[app] 阅读C Windows started, version =', app.getVersion());
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (powerBlockerId !== null) powerSaveBlocker.stop(powerBlockerId);
    webServer?.stop().catch(() => undefined);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
