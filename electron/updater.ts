import { app, BrowserWindow, shell } from 'electron';
import { autoUpdater, type UpdateInfo, type ProgressInfo } from 'electron-updater';
import log from './logger';

export interface UpdateState {
  status:
    | 'idle'
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloading'
    | 'downloaded'
    | 'error';
  currentVersion: string;
  latestVersion?: string;
  releaseName?: string;
  releaseNotes?: string;
  releaseDate?: string;
  percent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  error?: string;
  mirrorUrl?: string;
  autoCheck: boolean;
}

const DEFAULT_OWNER = 'wio-ki';
const DEFAULT_REPO = 'legadoC-win';

export class AppUpdaterService {
  private win: BrowserWindow | null = null;
  private state: UpdateState;
  private initialized = false;

  constructor(mirrorUrl = '', autoCheck = true) {
    this.state = {
      status: 'idle',
      currentVersion: app.getVersion(),
      mirrorUrl,
      autoCheck,
    };
  }

  attachWindow(win: BrowserWindow) {
    this.win = win;
    if (!this.initialized) {
      this.initialized = true;
      this.configureUpdater();
    }
    this.emitState();
  }

  getState(): UpdateState {
    return { ...this.state };
  }

  setConfig(mirrorUrl: string, autoCheck: boolean) {
    this.state.mirrorUrl = mirrorUrl.trim().replace(/\/+$/, '');
    this.state.autoCheck = autoCheck;
    this.applyFeedUrl();
    this.emitState();
  }

  private configureUpdater() {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
    this.applyFeedUrl();

    autoUpdater.on('checking-for-update', () => {
      this.patch({ status: 'checking', error: undefined });
    });

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      const notes =
        typeof info.releaseNotes === 'string'
          ? info.releaseNotes
          : Array.isArray(info.releaseNotes)
            ? info.releaseNotes
                .map((n) => (typeof n === 'string' ? n : n.note ?? ''))
                .join('\n')
            : '';
      this.patch({
        status: 'available',
        latestVersion: info.version,
        releaseName: info.releaseName ?? `v${info.version}`,
        releaseNotes: notes,
        releaseDate: info.releaseDate,
        error: undefined,
      });
    });

    autoUpdater.on('update-not-available', (info: UpdateInfo) => {
      this.patch({
        status: 'not-available',
        latestVersion: info.version,
        error: undefined,
      });
    });

    autoUpdater.on('download-progress', (p: ProgressInfo) => {
      this.patch({
        status: 'downloading',
        percent: Math.round(p.percent * 10) / 10,
        bytesPerSecond: p.bytesPerSecond,
        transferred: p.transferred,
        total: p.total,
      });
    });

    autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
      this.patch({
        status: 'downloaded',
        latestVersion: info.version,
        percent: 100,
        error: undefined,
      });
    });

    autoUpdater.on('error', (err: Error) => {
      log.error('[updater] error:', err?.message || err);
      this.patch({
        status: 'error',
        error: err?.message || '检查更新失败，请检查网络或配置 GitHub 加速镜像',
      });
    });
  }

  private applyFeedUrl() {
    try {
      const mirror = this.state.mirrorUrl;
      if (mirror) {
        // Use generic feed via mirror pointing to latest release download directory
        const base = `${mirror}/https://github.com/${DEFAULT_OWNER}/${DEFAULT_REPO}/releases/latest/download`;
        autoUpdater.setFeedURL({
          provider: 'generic',
          url: base,
        });
      } else {
        autoUpdater.setFeedURL({
          provider: 'github',
          owner: DEFAULT_OWNER,
          repo: DEFAULT_REPO,
          releaseType: 'release',
        });
      }
    } catch (e) {
      log.warn('[updater] applyFeedUrl skipped (likely dev mode):', e);
    }
  }

  async checkForUpdates(manual = false): Promise<UpdateState> {
    if (!app.isPackaged) {
      // In development mode, query GitHub Releases API directly so UI & update check still work!
      this.patch({ status: 'checking', error: undefined });
      try {
        const res = await fetch(
          `https://api.github.com/repos/${DEFAULT_OWNER}/${DEFAULT_REPO}/releases/latest`,
          {
            headers: {
              Accept: 'application/vnd.github+json',
              'User-Agent': `LegadoC-Win/${app.getVersion()}`,
            },
          },
        );
        if (res.status === 404) {
          this.patch({
            status: 'not-available',
            latestVersion: app.getVersion(),
            error: manual ? '当前已是最新版本（尚未发布更高版本的 Release）' : undefined,
          });
          return this.getState();
        }
        if (!res.ok) throw new Error(`GitHub API ${res.status}`);
        const data = (await res.json()) as {
          tag_name?: string;
          name?: string;
          body?: string;
          published_at?: string;
        };
        const latest = (data.tag_name || '').replace(/^v/i, '') || app.getVersion();
        const hasNew = compareSemver(latest, app.getVersion()) > 0;
        this.patch({
          status: hasNew ? 'available' : 'not-available',
          latestVersion: latest,
          releaseName: data.name || data.tag_name,
          releaseNotes: data.body || '',
          releaseDate: data.published_at,
        });
      } catch (e) {
        this.patch({
          status: 'error',
          error: e instanceof Error ? e.message : String(e),
        });
      }
      return this.getState();
    }

    try {
      this.applyFeedUrl();
      await autoUpdater.checkForUpdates();
    } catch (e) {
      this.patch({
        status: 'error',
        error: e instanceof Error ? e.message : String(e),
      });
    }
    return this.getState();
  }

  async downloadUpdate(): Promise<UpdateState> {
    if (!app.isPackaged) {
      await shell.openExternal(
        `https://github.com/${DEFAULT_OWNER}/${DEFAULT_REPO}/releases/latest`,
      );
      return this.getState();
    }
    try {
      this.patch({ status: 'downloading', percent: 0, error: undefined });
      await autoUpdater.downloadUpdate();
    } catch (e) {
      this.patch({
        status: 'error',
        error: e instanceof Error ? e.message : String(e),
      });
    }
    return this.getState();
  }

  quitAndInstall() {
    if (!app.isPackaged) return;
    autoUpdater.quitAndInstall(false, true);
  }

  private patch(partial: Partial<UpdateState>) {
    this.state = { ...this.state, ...partial };
    this.emitState();
  }

  private emitState() {
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send('updater:state', this.getState());
    }
  }
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}
