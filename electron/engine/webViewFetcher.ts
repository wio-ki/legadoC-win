import { BrowserWindow, WebContentsView, session, type Session } from 'electron';
import log from '../logger';
import type { LegadoStore } from '../store';

const SOURCE_PARTITION = 'persist:legadoc-sources';
export const DEFAULT_WEBVIEW_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export function getSourceSession() {
  return session.fromPartition(SOURCE_PARTITION);
}

// ==================== 媒体自定义请求头注册表（支持 Legado url,{"headers":{...}} 防盗链图片/视频/音频） ====================

const mediaHeadersMap = new Map<string, Record<string, string>>();
const mediaOriginHeadersMap = new Map<string, Record<string, string>>();
const audioMediaMimeMap = new Map<string, string>();
const hookedSessions = new WeakSet<Session>();

function inferAudioMimeFromUrl(url: string, fallback = 'audio/mpeg'): string {
  const lower = url.toLowerCase();
  if (/mime_type=audio_mpeg|\.mp3(\?|$|#)/.test(lower)) return 'audio/mpeg';
  if (/mime_type=audio_ogg|\.(ogg|opus)(\?|$|#)/.test(lower)) return 'audio/ogg';
  if (/mime_type=audio_wav|\.wav(\?|$|#)/.test(lower)) return 'audio/wav';
  if (/mime_type=audio_flac|\.flac(\?|$|#)/.test(lower)) return 'audio/flac';
  if (/mime_type=audio_aac|\.aac(\?|$|#)/.test(lower)) return 'audio/aac';
  if (/mime_type=audio_mp4|\.m4a(\?|$|#)/.test(lower)) return 'audio/mp4';
  return fallback;
}

/** 注册有声书音频直链，用于修正部分 CDN 错报 Content-Type: video/mp4 导致 Electron <audio> 报 Format error 的问题 */
export function registerAudioMediaUrl(url: string, mimeHint?: string) {
  if (!url) return;
  if (audioMediaMimeMap.size > 1500) {
    const firstKey = audioMediaMimeMap.keys().next().value;
    if (firstKey) audioMediaMimeMap.delete(firstKey);
  }
  audioMediaMimeMap.set(url, mimeHint || inferAudioMimeFromUrl(url, 'audio/mpeg'));
}

export function registerMediaHeaders(url: string, headers?: Record<string, string>) {
  if (!url || !headers || Object.keys(headers).length === 0) return;
  if (mediaHeadersMap.size > 2500) {
    const firstKey = mediaHeadersMap.keys().next().value;
    if (firstKey) mediaHeadersMap.delete(firstKey);
  }
  mediaHeadersMap.set(url, headers);
  try {
    const origin = new URL(url).origin;
    if (mediaOriginHeadersMap.size > 300) {
      const firstOrigin = mediaOriginHeadersMap.keys().next().value;
      if (firstOrigin) mediaOriginHeadersMap.delete(firstOrigin);
    }
    mediaOriginHeadersMap.set(origin, headers);
  } catch {
    // ignore invalid URL
  }
}

export function installMediaHeaderInterceptor(ses: Session) {
  if (hookedSessions.has(ses)) return;
  hookedSessions.add(ses);
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const exact = mediaHeadersMap.get(details.url);
    let custom = exact;
    if (!custom && details.resourceType !== 'mainFrame') {
      try {
        const origin = new URL(details.url).origin;
        custom = mediaOriginHeadersMap.get(origin);
      } catch {
        // ignore
      }
    }
    if (custom) {
      const merged = { ...details.requestHeaders };
      for (const [k, v] of Object.entries(custom)) {
        if (v !== undefined && v !== null) merged[k] = String(v);
      }
      callback({ requestHeaders: merged });
      return;
    }
    callback({ requestHeaders: details.requestHeaders });
  });

  // 修正有声书 CDN 错报 video/mp4 或 octet-stream 的响应头（例如番茄 fqnovelvod 实际载荷为 ID3 MP3 却返回 Content-Type: video/mp4）
  ses.webRequest.onHeadersReceived((details, callback) => {
    const registeredMime = audioMediaMimeMap.get(details.url);
    const urlIsAudio =
      Boolean(registeredMime) ||
      /(mime_type=audio[_/]|mime_type=audio&|\.(mp3|m4a|aac|ogg|wav|flac|opus)(\?|$|#))/i.test(
        details.url,
      );
    if (!urlIsAudio || !details.responseHeaders) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }

    const headers = { ...details.responseHeaders };
    const ctKey = Object.keys(headers).find((k) => k.toLowerCase() === 'content-type');
    const curCt = (ctKey ? headers[ctKey]?.[0] || '' : '').toLowerCase();
    const shouldRewrite =
      !curCt ||
      curCt.startsWith('video/') ||
      curCt.includes('octet-stream') ||
      curCt.startsWith('text/plain');

    if (shouldRewrite) {
      const targetMime = registeredMime || inferAudioMimeFromUrl(details.url, 'audio/mpeg');
      if (ctKey && ctKey !== 'Content-Type') {
        delete headers[ctKey];
      }
      headers['Content-Type'] = [targetMime];
      callback({ responseHeaders: headers });
      return;
    }

    callback({ responseHeaders: details.responseHeaders });
  });
}

// ==================== Cookie 工具 ====================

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

// ==================== 无头 WebView 抓取 ====================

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

// ==================== 交互式内置浏览器（独立顶部工具栏 + WebContentsView，彻底不遮挡网页内容） ====================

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

const TOOLBAR_HEIGHT = 48;

function escapeAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildToolbarHtml(title: string, urlText: string, awaitConfirm: boolean): string {
  const safeTitle = escapeAttr(title || '阅读C 内置浏览器');
  const safeUrl = escapeAttr(urlText || '');
  const confirmLabel = awaitConfirm ? '✓ 完成并保存' : '✓ 保存并关闭';
  const cancelLabel = awaitConfirm ? '取消' : '关闭';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%; height: ${TOOLBAR_HEIGHT}px; overflow: hidden;
    font-family: 'PingFang SC', 'Microsoft YaHei UI', 'Segoe UI', system-ui, sans-serif;
    background: #f5f7fb; color: #1c1e24;
    border-bottom: 1px solid rgba(15, 23, 42, 0.1);
    user-select: none;
  }
  @media (prefers-color-scheme: dark) {
    html, body { background: #1c1e24; color: #eef0f5; border-bottom-color: rgba(255,255,255,0.1); }
    .tb-btn { color: #eef0f5; background: rgba(255,255,255,0.08); border-color: rgba(255,255,255,0.12); }
    .tb-btn:hover { background: rgba(255,255,255,0.16); }
    .tb-url { color: #94a3b8; }
  }
  .bar {
    height: ${TOOLBAR_HEIGHT}px;
    display: flex; align-items: center; justify-content: space-between;
    padding: 0 12px; gap: 10px;
  }
  .left { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }
  .right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
  .nav-btn {
    width: 30px; height: 30px; border-radius: 8px; border: 1px solid rgba(15,23,42,0.1);
    background: rgba(255,255,255,0.75); color: inherit; cursor: pointer;
    display: inline-flex; align-items: center; justify-content: center; font-size: 14px;
    transition: background 0.14s ease;
  }
  .nav-btn:hover { background: rgba(10,132,255,0.12); color: #0a84ff; }
  .meta { min-width: 0; display: flex; flex-direction: column; margin-left: 4px; }
  .tb-title {
    font-size: 13px; font-weight: 700; white-space: nowrap;
    overflow: hidden; text-overflow: ellipsis; line-height: 1.25;
  }
  .tb-url {
    font-size: 11px; color: #64748b; white-space: nowrap;
    overflow: hidden; text-overflow: ellipsis; line-height: 1.2;
  }
  .tb-btn {
    height: 30px; padding: 0 13px; border-radius: 999px;
    border: 1px solid rgba(15,23,42,0.12); background: rgba(255,255,255,0.86);
    color: #1c1e24; font-size: 12.5px; font-weight: 600; cursor: pointer;
    transition: filter 0.14s ease, background 0.14s ease;
  }
  .tb-btn:hover { background: #ffffff; }
  .tb-btn.primary {
    border-color: transparent; background: #0a84ff; color: #ffffff;
    box-shadow: 0 2px 8px rgba(10, 132, 255, 0.28);
  }
  .tb-btn.primary:hover { filter: brightness(1.07); background: #0a84ff; }
</style>
</head>
<body>
  <div class="bar">
    <div class="left">
      <button class="nav-btn" title="后退" onclick="act('back')">←</button>
      <button class="nav-btn" title="前进" onclick="act('forward')">→</button>
      <button class="nav-btn" title="刷新" onclick="act('reload')">↻</button>
      <div class="meta">
        <div id="tbTitle" class="tb-title">${safeTitle}</div>
        <div id="tbUrl" class="tb-url">${safeUrl}</div>
      </div>
    </div>
    <div class="right">
      <button class="tb-btn primary" onclick="act('confirm')">${confirmLabel}</button>
      <button class="tb-btn" onclick="act('cancel')">${cancelLabel}</button>
    </div>
  </div>
  <script>
    let seq = 0;
    function act(name) {
      seq++;
      document.title = '__TB_ACT__:' + name + ':' + seq;
    }
    window.__setMeta = function(title, url) {
      const t = document.getElementById('tbTitle');
      const u = document.getElementById('tbUrl');
      if (t && title) t.textContent = title;
      if (u && url !== undefined) u.textContent = url;
    };
  </script>
</body>
</html>`;
}

function normalizeDataUrl(url: string): string {
  if (/^data:text\/html;base64,/i.test(url)) {
    return url.replace(/^data:text\/html;base64,/i, 'data:text/html;charset=utf-8;base64,');
  }
  return url;
}

/**
 * 交互式内置浏览器窗口（1:1 对齐阅读C WebViewActivity / startBrowserAwait）：
 * - 顶部独立 48px 工具栏 WebContentsView（前进/后退/刷新/标题/「✓ 完成并保存」/「取消」），
 *   下方独立网页 WebContentsView，彻底杜绝按钮遮挡网页右上角内容！
 * - 支持加载外部 URL（网页登录、用户中心、真人验证）或 HTML / data:text/html（书源设置、段评设置、服务器设置）
 * - 点击确认或关闭时抓取纯净 DOM HTML 并双向同步 Cookie！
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
      width: 980,
      height: 780,
      minWidth: 560,
      minHeight: 460,
      title: opts.title || '阅读C 内置浏览器',
      autoHideMenuBar: true,
      backgroundColor: '#f5f7fb',
    });

    const toolbarView = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    const contentView = new WebContentsView({
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    win.contentView.addChildView(toolbarView);
    win.contentView.addChildView(contentView);

    const layoutViews = () => {
      if (win.isDestroyed()) return;
      const [w, h] = win.getContentSize();
      toolbarView.setBounds({ x: 0, y: 0, width: w, height: TOOLBAR_HEIGHT });
      contentView.setBounds({
        x: 0,
        y: TOOLBAR_HEIGHT,
        width: w,
        height: Math.max(100, h - TOOLBAR_HEIGHT),
      });
    };

    layoutViews();
    win.on('resize', layoutViews);
    win.on('maximize', () => setTimeout(layoutViews, 40));
    win.on('unmaximize', () => setTimeout(layoutViews, 40));

    const updateToolbarMeta = (title?: string, url?: string) => {
      if (win.isDestroyed()) return;
      const displayUrl = url && url.startsWith('data:') ? '内置页面' : url || '';
      toolbarView.webContents
        .executeJavaScript(
          `window.__setMeta && window.__setMeta(${JSON.stringify(title || '')}, ${JSON.stringify(displayUrl)});`,
        )
        .catch(() => undefined);
    };

    const snapshotDom = async () => {
      try {
        if (!win.isDestroyed()) {
          latestUrl = contentView.webContents.getURL() || latestUrl;
          const html = await contentView.webContents.executeJavaScript(
            'document.documentElement ? document.documentElement.outerHTML : ""',
          );
          if (typeof html === 'string' && html.length > 0) latestHtml = html;
        }
      } catch {
        // ignore snapshot errors
      }
    };

    // Toolbar actions
    toolbarView.webContents.on('page-title-updated', async (_ev, title) => {
      if (!title.startsWith('__TB_ACT__:')) return;
      const action = title.split(':')[1];
      if (action === 'confirm') {
        confirmed = true;
        await snapshotDom();
        settled = true;
        if (!win.isDestroyed()) win.destroy();
      } else if (action === 'cancel') {
        confirmed = false;
        settled = true;
        if (!win.isDestroyed()) win.destroy();
      } else if (action === 'back') {
        if (contentView.webContents.navigationHistory.canGoBack()) {
          contentView.webContents.navigationHistory.goBack();
        }
      } else if (action === 'forward') {
        if (contentView.webContents.navigationHistory.canGoForward()) {
          contentView.webContents.navigationHistory.goForward();
        }
      } else if (action === 'reload') {
        contentView.webContents.reload();
      }
    });

    contentView.webContents.on('did-finish-load', async () => {
      await snapshotDom();
      const curTitle = contentView.webContents.getTitle() || opts.title || '阅读C 内置浏览器';
      const curUrl = contentView.webContents.getURL() || targetUrl;
      updateToolbarMeta(curTitle, curUrl);
    });

    contentView.webContents.on('did-navigate', (_ev, url) => {
      latestUrl = url;
      updateToolbarMeta(contentView.webContents.getTitle() || opts.title, url);
    });

    contentView.webContents.on('did-navigate-in-page', (_ev, url) => {
      latestUrl = url;
      updateToolbarMeta(contentView.webContents.getTitle() || opts.title, url);
    });

    contentView.webContents.on('page-title-updated', (_ev, pageTitle) => {
      if (pageTitle && !pageTitle.startsWith('__')) {
        updateToolbarMeta(pageTitle, contentView.webContents.getURL());
      }
    });

    // Open target="_blank" links inside the same browser view
    contentView.webContents.setWindowOpenHandler(({ url }) => {
      if (url && /^https?:\/\//i.test(url)) {
        contentView.webContents.loadURL(url, { userAgent: DEFAULT_WEBVIEW_UA }).catch(() => undefined);
      }
      return { action: 'deny' };
    });

    win.on('close', async (ev) => {
      if (!settled) {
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

    // Load toolbar UI
    const tbHtml = buildToolbarHtml(
      opts.title || '阅读C 内置浏览器',
      targetUrl.startsWith('data:') ? '内置页面' : targetUrl,
      Boolean(opts.awaitConfirm),
    );
    const tbB64 = Buffer.from(tbHtml, 'utf8').toString('base64');
    toolbarView.webContents
      .loadURL(`data:text/html;charset=utf-8;base64,${tbB64}`)
      .catch((e) => log.warn('[browser] load toolbar failed:', e));

    // Load content: prefer live HTTP(S) URL so window.location.search, localStorage & relative APIs work!
    if (/^https?:\/\//i.test(targetUrl)) {
      contentView.webContents
        .loadURL(targetUrl, { userAgent: DEFAULT_WEBVIEW_UA })
        .catch((e) => log.warn('[browser] loadURL failed:', e));
    } else if (opts.html) {
      const b64 = Buffer.from(opts.html, 'utf8').toString('base64');
      contentView.webContents
        .loadURL(`data:text/html;charset=utf-8;base64,${b64}`)
        .catch((e) => log.warn('[browser] loadHTML failed:', e));
    } else if (targetUrl) {
      contentView.webContents
        .loadURL(normalizeDataUrl(targetUrl), { userAgent: DEFAULT_WEBVIEW_UA })
        .catch((e) => log.warn('[browser] loadURL failed:', e));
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
