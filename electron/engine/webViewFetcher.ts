import { BrowserWindow, session } from 'electron';
import log from '../logger';
import type { LegadoStore } from '../store';

const SOURCE_PARTITION = 'persist:legadoc-sources';
export const DEFAULT_WEBVIEW_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export function getSourceSession() {
  return session.fromPartition(SOURCE_PARTITION);
}

export async function getCookiesForUrl(url: string): Promise<string> {
  try {
    const ses = getSourceSession();
    const normUrl = url.includes('://') ? url : `https://${url}`;
    const cookies = await ses.cookies.get({ url: normUrl });
    return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return '';
  }
}

export async function setCookieForUrl(url: string, cookieStr: string): Promise<void> {
  try {
    const ses = getSourceSession();
    const normUrl = url.includes('://') ? url : `https://${url}`;
    const parts = cookieStr.split(';').map((s) => s.trim()).filter(Boolean);
    for (const p of parts) {
      const eq = p.indexOf('=');
      if (eq <= 0) continue;
      const name = p.slice(0, eq).trim();
      const value = p.slice(eq + 1).trim();
      if (/^(path|domain|expires|max-age|samesite|secure|httponly)$/i.test(name)) continue;
      await ses.cookies.set({ url: normUrl, name, value });
    }
  } catch (e) {
    log.warn('[webview] setCookieForUrl failed:', e);
  }
}

export async function removeCookiesForUrl(url: string): Promise<void> {
  try {
    const ses = getSourceSession();
    const normUrl = url.includes('://') ? url : `https://${url}`;
    const cookies = await ses.cookies.get({ url: normUrl });
    for (const c of cookies) {
      await ses.cookies.remove(normUrl, c.name);
    }
  } catch {
    // ignore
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
      if (regex) ses.webRequest.onBeforeRequest(null);
      if (!win.isDestroyed()) win.destroy();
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
        // ignore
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
        if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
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
      if (code === -3) return;
      fail(new Error(`WebView 加载失败 (${code}): ${desc}`));
    });

    const extraHeaders = opts.headers
      ? Object.entries(opts.headers)
          .map(([k, v]) => `${k}: ${v}`)
          .join('\n')
      : undefined;

    win
      .loadURL(opts.url, {
        userAgent: opts.headers?.['User-Agent'] || opts.headers?.['user-agent'] || DEFAULT_WEBVIEW_UA,
        extraHeaders,
      })
      .catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
  });
}

export interface InteractiveBrowserOptions {
  url?: string;
  html?: string;
  title?: string;
  awaitConfirm?: boolean;
  store?: LegadoStore;
}

export interface InteractiveBrowserResult {
  confirmed: boolean;
  body: string;
  url: string;
  cookies: string;
}

/**
 * 交互式内置浏览器窗口（对齐阅读C WebViewActivity / startBrowserAwait / showBrowser）：
 * - 支持加载外部 URL（网页登录、注册、用户后台）或 data:text/html / HTML 字符串（书源设置页、线路选择、段评设置）
 * - 顶部自动注入「✓ 确定保存（对齐阅读C右上角√）」浮动操作条，点击确认或关闭时抓取最新 DOM HTML 并双向同步 Cookie！
 */
export async function openInteractiveBrowserWindow(
  opts: InteractiveBrowserOptions,
): Promise<InteractiveBrowserResult> {
  const ses = getSourceSession();
  const targetUrl = (opts.url || '').trim();

  // Push any stored cookies for this host into Electron session before loading
  if (opts.store && /^https?:\/\//i.test(targetUrl)) {
    const storedCk = opts.store.getSourceCookie(targetUrl);
    if (storedCk) await setCookieForUrl(targetUrl, storedCk);
  }

  return new Promise<InteractiveBrowserResult>((resolve) => {
    let latestHtml = '';
    let latestUrl = targetUrl;
    let confirmed = false;
    let settled = false;

    const win = new BrowserWindow({
      width: 920,
      height: 760,
      title: opts.title || '阅读C 内置浏览器',
      autoHideMenuBar: true,
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    const snapshotDom = async () => {
      try {
        if (!win.isDestroyed()) {
          latestUrl = win.webContents.getURL() || latestUrl;
          const html = await win.webContents.executeJavaScript(
            '(() => { const bar = document.getElementById("__legadoc_confirm_bar__"); if (bar) bar.remove(); return document.documentElement ? document.documentElement.outerHTML : ""; })()',
          );
          if (typeof html === 'string' && html.length > 0) latestHtml = html;
        }
      } catch {
        // ignore snapshot errors
      }
    };

    const injectConfirmBar = async () => {
      if (win.isDestroyed()) return;
      try {
        await win.webContents.executeJavaScript(`
          (() => {
            if (document.getElementById('__legadoc_confirm_bar__')) return;
            const bar = document.createElement('div');
            bar.id = '__legadoc_confirm_bar__';
            bar.style.cssText = 'position:fixed;top:12px;right:16px;z-index:2147483647;display:flex;gap:8px;align-items:center;background:rgba(15,23,42,0.88);color:#fff;padding:6px 12px;border-radius:999px;font-family:sans-serif;font-size:13px;box-shadow:0 8px 24px rgba(0,0,0,0.3);backdrop-filter:blur(10px);';
            const ok = document.createElement('button');
            ok.textContent = '✓ 完成并保存';
            ok.style.cssText = 'border:none;background:#0A84FF;color:#fff;padding:5px 14px;border-radius:999px;font-weight:700;cursor:pointer;font-size:13px;';
            ok.onclick = () => { document.title = '__LEGADOC_CONFIRM__'; };
            const closeBtn = document.createElement('button');
            closeBtn.textContent = '取消';
            closeBtn.style.cssText = 'border:none;background:rgba(255,255,255,0.18);color:#fff;padding:5px 10px;border-radius:999px;cursor:pointer;font-size:12px;';
            closeBtn.onclick = () => { document.title = '__LEGADOC_CANCEL__'; };
            bar.appendChild(ok);
            bar.appendChild(closeBtn);
            document.body && document.body.appendChild(bar);
          })();
        `);
      } catch {
        // ignore injection error on restricted pages
      }
    };

    win.webContents.on('did-finish-load', async () => {
      await snapshotDom();
      await injectConfirmBar();
    });

    win.webContents.on('page-title-updated', async (_ev, title) => {
      if (title === '__LEGADOC_CONFIRM__') {
        confirmed = true;
        await snapshotDom();
        if (!win.isDestroyed()) win.close();
      } else if (title === '__LEGADOC_CANCEL__') {
        confirmed = false;
        if (!win.isDestroyed()) win.close();
      }
    });

    win.on('close', async (ev) => {
      if (!settled && !confirmed) {
        // Capture latest DOM before window destroys so settings or login cookies are never lost
        ev.preventDefault();
        await snapshotDom();
        settled = true;
        win.destroy();
      }
    });

    win.on('closed', async () => {
      let cookies = '';
      if (/^https?:\/\//i.test(latestUrl)) {
        cookies = await getCookiesForUrl(latestUrl);
        if (cookies && opts.store) {
          opts.store.setSourceCookie(latestUrl, cookies);
        }
      }
      if (/^https?:\/\//i.test(targetUrl) && targetUrl !== latestUrl) {
        const targetCk = await getCookiesForUrl(targetUrl);
        if (targetCk && opts.store) {
          opts.store.setSourceCookie(targetUrl, targetCk);
          if (!cookies) cookies = targetCk;
        }
      }
      resolve({
        confirmed: confirmed || !opts.awaitConfirm,
        body: latestHtml,
        url: latestUrl,
        cookies,
      });
    });

    if (opts.html) {
      const b64 = Buffer.from(opts.html, 'utf8').toString('base64');
      win.loadURL(`data:text/html;charset=utf-8;base64,${b64}`).catch((e) =>
        log.warn('[browser] loadHTML failed:', e),
      );
    } else if (targetUrl) {
      win.loadURL(targetUrl, { userAgent: DEFAULT_WEBVIEW_UA }).catch((e) =>
        log.warn('[browser] loadURL failed:', e),
      );
    }
  });
}

/** 兼容旧调用签名 */
export async function openSourceBrowserWindow(
  url: string,
  title = '书源登录 / 浏览',
  store?: LegadoStore,
): Promise<{ closed: boolean; cookies: string }> {
  const res = await openInteractiveBrowserWindow({ url, title, store });
  return { closed: true, cookies: res.cookies };
}
