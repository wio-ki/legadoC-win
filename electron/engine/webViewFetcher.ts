import { BrowserWindow, session } from 'electron';
import log from '../logger';

const SOURCE_PARTITION = 'persist:legadoc-sources';

export function getSourceSession() {
  return session.fromPartition(SOURCE_PARTITION);
}

export async function getCookiesForUrl(url: string): Promise<string> {
  try {
    const ses = getSourceSession();
    const cookies = await ses.cookies.get({ url });
    return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return '';
  }
}

export async function setCookieForUrl(url: string, cookieStr: string): Promise<void> {
  try {
    const ses = getSourceSession();
    const parts = cookieStr.split(';').map((s) => s.trim()).filter(Boolean);
    for (const p of parts) {
      const eq = p.indexOf('=');
      if (eq <= 0) continue;
      const name = p.slice(0, eq).trim();
      const value = p.slice(eq + 1).trim();
      if (/^(path|domain|expires|max-age|samesite|secure|httponly)$/i.test(name)) continue;
      await ses.cookies.set({ url, name, value });
    }
  } catch (e) {
    log.warn('[webview] setCookieForUrl failed:', e);
  }
}

export interface WebViewFetchOptions {
  url: string;
  headers?: Record<string, string>;
  webJs?: string;
  sourceRegex?: string;
  timeoutMs?: number;
  waitMs?: number;
}

export interface WebViewFetchResult {
  html: string;
  finalUrl: string;
  matchedResourceUrl?: string;
  jsResult?: string;
}

/**
 * 隐藏 Chromium WebView 抓取器：支持 JS 渲染页面、webJs 注入、sourceRegex 资源嗅探（音频/视频/评论接口）
 */
export async function fetchWithWebView(opts: WebViewFetchOptions): Promise<WebViewFetchResult> {
  const timeoutMs = opts.timeoutMs ?? 20000;
  const waitMs = opts.waitMs ?? 800;
  const ses = getSourceSession();

  return new Promise<WebViewFetchResult>((resolve, reject) => {
    let settled = false;
    let matchedResourceUrl: string | undefined;
    const regex = opts.sourceRegex ? new RegExp(opts.sourceRegex, 'i') : null;

    const win = new BrowserWindow({
      show: false,
      width: 1080,
      height: 1920,
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        images: true,
      },
    });

    const cleanup = () => {
      clearTimeout(timer);
      if (regex) {
        ses.webRequest.onBeforeRequest(null);
      }
      if (!win.isDestroyed()) {
        win.destroy();
      }
    };

    const done = (res: WebViewFetchResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const timer = setTimeout(async () => {
      try {
        if (!win.isDestroyed()) {
          const html = await win.webContents.executeJavaScript('document.documentElement.outerHTML');
          done({ html: String(html || ''), finalUrl: win.webContents.getURL(), matchedResourceUrl });
          return;
        }
      } catch {
        // fall through
      }
      fail(new Error(`WebView 抓取超时 (${timeoutMs}ms): ${opts.url}`));
    }, timeoutMs);

    if (regex) {
      ses.webRequest.onBeforeRequest((details, callback) => {
        if (!matchedResourceUrl && regex.test(details.url)) {
          matchedResourceUrl = details.url;
        }
        callback({});
      });
    }

    win.webContents.on('did-finish-load', async () => {
      try {
        if (waitMs > 0) {
          await new Promise((r) => setTimeout(r, waitMs));
        }
        let jsResult: string | undefined;
        if (opts.webJs && opts.webJs.trim()) {
          const r = await win.webContents.executeJavaScript(opts.webJs, true);
          jsResult = r === undefined || r === null ? '' : typeof r === 'string' ? r : JSON.stringify(r);
        }
        const html = await win.webContents.executeJavaScript('document.documentElement.outerHTML');
        done({
          html: String(html || ''),
          finalUrl: win.webContents.getURL(),
          matchedResourceUrl,
          jsResult,
        });
      } catch (e) {
        fail(e instanceof Error ? e : new Error(String(e)));
      }
    });

    win.webContents.on('did-fail-load', (_ev, code, desc) => {
      if (code === -3) return; // ERR_ABORTED on redirect
      fail(new Error(`WebView 加载失败 (${code}): ${desc}`));
    });

    const extraHeaders = opts.headers
      ? Object.entries(opts.headers)
          .map(([k, v]) => `${k}: ${v}`)
          .join('\n')
      : undefined;

    win.loadURL(opts.url, {
      userAgent:
        opts.headers?.['User-Agent'] ||
        opts.headers?.['user-agent'] ||
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      extraHeaders,
    }).catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
  });
}

/**
 * 打开可见的书源登录 / 浏览窗口（支持 Cookie 持久化自动保存至 persist:legadoc-sources）
 */
export function openSourceBrowserWindow(url: string, title = '书源登录 / 浏览'): Promise<{ closed: boolean; cookies: string }> {
  return new Promise((resolve) => {
    const ses = getSourceSession();
    const win = new BrowserWindow({
      width: 980,
      height: 740,
      title,
      autoHideMenuBar: true,
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.loadURL(url).catch((e) => log.warn('[browser] loadURL failed:', e));
    win.on('closed', async () => {
      const cookies = await getCookiesForUrl(url);
      resolve({ closed: true, cookies });
    });
  });
}
