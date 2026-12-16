import { execFile, execFileSync } from 'node:child_process';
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
  screen,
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
let savedBeforeMiniBounds: Electron.Rectangle | null = null;
let wasMaximizedBeforeMini = false;
let isMiniMode = false;

// Windows 无边框窗口原生最大化会触发 RudeWindowManager / Shell 全屏误判，
// 导致开启「自动隐藏任务栏」时鼠标悬停屏幕边缘无法呼出任务栏。
// 改用工作区安全最大化（在自动隐藏任务栏停靠边保留 2 物理像素触发条），彻底解决该问题。
interface WinTaskbarInfo {
  autoHide: boolean;
  edge: 0 | 1 | 2 | 3; // 0=左, 1=顶, 2=右, 3=底
}
let cachedWinTaskbar: WinTaskbarInfo = { autoHide: false, edge: 3 };
let isPseudoMaximized = false;
let pseudoMaximizedBounds: Electron.Rectangle | null = null;
let isApplyingPseudoBounds = false;
let lastPseudoToggleAt = 0;
let pseudoBoundsUnlockTimer: ReturnType<typeof setTimeout> | null = null;

function isWindowMaximized(): boolean {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  return isPseudoMaximized || mainWindow.isMaximized();
}

function broadcastWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('win:state-changed', {
    isFullscreen: mainWindow.isFullScreen(),
    isMaximized: isWindowMaximized(),
  });
}

function lockPseudoBounds(durationMs = 220) {
  isApplyingPseudoBounds = true;
  if (pseudoBoundsUnlockTimer) clearTimeout(pseudoBoundsUnlockTimer);
  pseudoBoundsUnlockTimer = setTimeout(() => {
    isApplyingPseudoBounds = false;
    pseudoBoundsUnlockTimer = null;
  }, durationMs);
}

function parseWinTaskbarRegOutput(stdout: string): WinTaskbarInfo | null {
  const match = stdout.match(/REG_BINARY\s+([0-9A-Fa-f]+)/);
  if (!match) return null;
  const hex = match[1];
  if (hex.length < 26) return null;
  const autoHideByte = parseInt(hex.slice(16, 18), 16);
  const edgeByte = parseInt(hex.slice(24, 26), 16);
  return {
    autoHide: Number.isFinite(autoHideByte) && (autoHideByte & 1) === 1,
    edge: (edgeByte >= 0 && edgeByte <= 3 ? edgeByte : 3) as 0 | 1 | 2 | 3,
  };
}

function refreshWindowsTaskbarInfoSync() {
  if (process.platform !== 'win32') return;
  try {
    const stdout = execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StuckRects3', '/v', 'Settings'],
      { windowsHide: true, timeout: 400, encoding: 'utf8' },
    );
    const parsed = parseWinTaskbarRegOutput(stdout);
    if (parsed) cachedWinTaskbar = parsed;
  } catch {
    // 忽略注册表查询异常，沿用默认底部停靠兜底
  }
}

function refreshWindowsTaskbarInfo() {
  if (process.platform !== 'win32') return;
  execFile(
    'reg.exe',
    ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StuckRects3', '/v', 'Settings'],
    { windowsHide: true, timeout: 1500 },
    (err, stdout) => {
      if (err || !stdout) return;
      const next = parseWinTaskbarRegOutput(stdout);
      if (!next) return;
      const changed = next.autoHide !== cachedWinTaskbar.autoHide || next.edge !== cachedWinTaskbar.edge;
      cachedWinTaskbar = next;
      if (changed && isPseudoMaximized && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFullScreen()) {
        applyWorkAreaMaximizeBounds();
      }
    },
  );
}

function getDefaultNormalBounds(display: Electron.Display): Electron.Rectangle {
  const wa = display.workArea;
  const width = Math.max(820, Math.min(1240, wa.width - 80));
  const height = Math.max(600, Math.min(820, wa.height - 60));
  const x = Math.round(wa.x + (wa.width - width) / 2);
  const y = Math.round(wa.y + (wa.height - height) / 2);
  return { x, y, width, height };
}

function isNearFullWorkArea(bounds: Electron.Rectangle, display: Electron.Display): boolean {
  const wa = display.workArea;
  return bounds.width >= wa.width - 24 && bounds.height >= wa.height - 24;
}

function computeWorkAreaMaximizeBounds(win: BrowserWindow): Electron.Rectangle {
  const display = screen.getDisplayMatching(win.getBounds());
  const wa = { ...display.workArea };
  const full = display.bounds;

  // 当 workArea 完整覆盖显示器 bounds（通常说明开启了自动隐藏任务栏）时，
  // 在任务栏停靠边留出至少 3 物理像素触发条（抵消 Electron 无边框窗口非整数 DPI 缩放下 1~2px 舍入溢出），
  // 防止遮挡 Shell_TrayWnd 且避免被系统误判为全屏独占窗口。
  const coversFullMonitor =
    wa.x <= full.x &&
    wa.y <= full.y &&
    wa.x + wa.width >= full.x + full.width &&
    wa.y + wa.height >= full.y + full.height;

  if (process.platform === 'win32' && coversFullMonitor) {
    const gap = Math.max(2, Math.ceil(3 / Math.max(1, display.scaleFactor || 1)));
    const edge = cachedWinTaskbar.edge;
    if (edge === 0) {
      wa.x += gap;
      wa.width = Math.max(820, wa.width - gap);
    } else if (edge === 1) {
      wa.y += gap;
      wa.height = Math.max(600, wa.height - gap);
    } else if (edge === 2) {
      wa.width = Math.max(820, wa.width - gap);
    } else {
      wa.height = Math.max(600, wa.height - gap);
    }
  }
  return wa;
}

function applyWorkAreaMaximizeBounds() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFullScreen() || isMiniMode) return;
  const target = computeWorkAreaMaximizeBounds(mainWindow);
  pseudoMaximizedBounds = target;
  isPseudoMaximized = true;
  lastPseudoToggleAt = Date.now();
  lockPseudoBounds(240);
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  }
  mainWindow.setBounds(target);
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && isPseudoMaximized && !mainWindow.isFullScreen() && !isMiniMode) {
      mainWindow.setBounds(target);
    }
  }, 50);
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && isPseudoMaximized && !mainWindow.isFullScreen() && !isMiniMode) {
      mainWindow.setBounds(target);
      broadcastWindowState();
    }
  }, 150);
  broadcastWindowState();
}

function enterWorkAreaMaximize() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFullScreen() || isMiniMode) return;
  if (!isPseudoMaximized && !mainWindow.isMaximized()) {
    const cur = mainWindow.getBounds();
    const display = screen.getDisplayMatching(cur);
    if (!isNearFullWorkArea(cur, display)) {
      savedNormalBounds = cur;
    }
  }
  applyWorkAreaMaximizeBounds();
  refreshWindowsTaskbarInfo();
}

function restoreFromWorkAreaMaximize() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  isPseudoMaximized = false;
  pseudoMaximizedBounds = null;
  lastPseudoToggleAt = Date.now();
  lockPseudoBounds(240);
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  }
  const curDisplay = screen.getDisplayMatching(savedNormalBounds || mainWindow.getBounds());
  if (savedNormalBounds && !isNearFullWorkArea(savedNormalBounds, curDisplay)) {
    const wa = curDisplay.workArea;
    const width = Math.max(820, Math.min(savedNormalBounds.width, wa.width - 40));
    const height = Math.max(600, Math.min(savedNormalBounds.height, wa.height - 40));
    const x = Math.max(wa.x, Math.min(savedNormalBounds.x, wa.x + wa.width - width));
    const y = Math.max(wa.y, Math.min(savedNormalBounds.y, wa.y + wa.height - height));
    mainWindow.setBounds({ x, y, width, height });
  } else {
    const fallback = getDefaultNormalBounds(curDisplay);
    savedNormalBounds = fallback;
    mainWindow.setBounds(fallback);
  }
  broadcastWindowState();
}

function showAndFocusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (process.platform === 'win32' && !mainWindow.isFullScreen() && !isMiniMode) {
    if (mainWindow.isMaximized()) {
      enterWorkAreaMaximize();
    } else if (isPseudoMaximized) {
      applyWorkAreaMaximizeBounds();
    }
  }
  broadcastWindowState();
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
        showAndFocusMainWindow();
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
        else showAndFocusMainWindow();
      },
    },
    {
      label: '检查更新',
      click: () => {
        showAndFocusMainWindow();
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
    else showAndFocusMainWindow();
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
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const initialDisplay = screen.getDisplayMatching(mainWindow.getBounds());
    savedNormalBounds = getDefaultNormalBounds(initialDisplay);
    if (process.platform === 'win32') {
      // 启动即以工作区安全最大化打开（留出自动隐藏任务栏边缘触发条），
      // 无需再手动点击最大化/还原即可直接悬停唤出系统任务栏。
      applyWorkAreaMaximizeBounds();
      mainWindow.show();
      refreshWindowsTaskbarInfo();
    } else {
      mainWindow.show();
      broadcastWindowState();
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    broadcastWindowState();
  });

  mainWindow.on('enter-full-screen', broadcastWindowState);
  mainWindow.on('leave-full-screen', () => {
    if (process.platform === 'win32' && isPseudoMaximized && !isMiniMode) {
      setTimeout(() => applyWorkAreaMaximizeBounds(), 30);
    }
    broadcastWindowState();
  });
  mainWindow.on('maximize', () => {
    if (
      process.platform === 'win32' &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      !mainWindow.isFullScreen() &&
      !isMiniMode
    ) {
      // 防抖：忽略切换瞬间由系统重复派发的 maximize 事件，避免刚最大化就被误弹回还原态
      if (isApplyingPseudoBounds || Date.now() - lastPseudoToggleAt < 350) {
        if (isPseudoMaximized) applyWorkAreaMaximizeBounds();
        return;
      }
      if (isPseudoMaximized) {
        // 伪最大化状态下双击标题栏会触发原生 maximize，此时还原为普通窗口
        restoreFromWorkAreaMaximize();
      } else {
        // 双击标题栏 / 拖拽顶边 Aero Snap / Win+Up 触发的原生最大化，切换为工作区安全最大化
        enterWorkAreaMaximize();
      }
      return;
    }
    broadcastWindowState();
  });
  mainWindow.on('unmaximize', () => {
    if (!isApplyingPseudoBounds) {
      broadcastWindowState();
    }
  });

  const syncNormalBoundsOrExitPseudo = (recordNormal: boolean) => {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      isApplyingPseudoBounds ||
      mainWindow.isMinimized() ||
      mainWindow.isFullScreen() ||
      isMiniMode
    ) {
      return;
    }
    const cur = mainWindow.getBounds();
    const display = screen.getDisplayMatching(cur);
    if (isPseudoMaximized && pseudoMaximizedBounds) {
      const drifted =
        Math.abs(cur.x - pseudoMaximizedBounds.x) > 8 ||
        Math.abs(cur.y - pseudoMaximizedBounds.y) > 8 ||
        Math.abs(cur.width - pseudoMaximizedBounds.width) > 8 ||
        Math.abs(cur.height - pseudoMaximizedBounds.height) > 8;
      if (drifted) {
        isPseudoMaximized = false;
        pseudoMaximizedBounds = null;
        if (!isNearFullWorkArea(cur, display)) {
          savedNormalBounds = cur;
        }
        broadcastWindowState();
      }
    } else if (recordNormal && !mainWindow.isMaximized() && !isNearFullWorkArea(cur, display)) {
      savedNormalBounds = cur;
    }
  };

  mainWindow.on('move', () => syncNormalBoundsOrExitPseudo(false));
  mainWindow.on('moved', () => syncNormalBoundsOrExitPseudo(true));
  mainWindow.on('resized', () => {
    syncNormalBoundsOrExitPseudo(true);
    broadcastWindowState();
  });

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
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false);
      broadcastWindowState();
      return false;
    }
    if (process.platform === 'win32') {
      if (isWindowMaximized()) {
        restoreFromWorkAreaMaximize();
        return false;
      }
      enterWorkAreaMaximize();
      return true;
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
    isMaximized: isWindowMaximized(),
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
      wasMaximizedBeforeMini = isWindowMaximized();
      savedBeforeMiniBounds = mainWindow.getBounds();
      isPseudoMaximized = false;
      pseudoMaximizedBounds = null;
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      mainWindow.setMinimumSize(340, 260);
      mainWindow.setSize(440, 620);
      mainWindow.setAlwaysOnTop(true);
      mainWindow.setOpacity(Math.min(store.getSettings().windowOpacity, 0.92));
      broadcastWindowState();
    } else {
      mainWindow.setMinimumSize(820, 600);
      mainWindow.setAlwaysOnTop(store.getSettings().alwaysOnTop);
      mainWindow.setOpacity(store.getSettings().windowOpacity);
      if (wasMaximizedBeforeMini && process.platform === 'win32') {
        applyWorkAreaMaximizeBounds();
      } else if (savedBeforeMiniBounds) {
        mainWindow.setBounds(savedBeforeMiniBounds);
        broadcastWindowState();
      } else {
        mainWindow.setSize(1240, 820);
        broadcastWindowState();
      }
      wasMaximizedBeforeMini = false;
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
    showAndFocusMainWindow();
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
    refreshWindowsTaskbarInfoSync();
    if (process.platform === 'win32') {
      screen.on('display-metrics-changed', () => {
        refreshWindowsTaskbarInfo();
        if (isPseudoMaximized && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFullScreen() && !isMiniMode) {
          applyWorkAreaMaximizeBounds();
        }
      });
    }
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
