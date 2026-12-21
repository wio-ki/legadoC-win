import { Worker } from 'node:worker_threads';
import crypto from 'node:crypto';
import type { BrowserWindow } from 'electron';
import type { Book, BookChapter, BookSource } from '../../shared/types';
import type { LegadoStore } from '../store';
import {
  DEFAULT_WEBVIEW_UA,
  getCookiesForUrl,
  openInteractiveBrowserWindow,
  removeCookiesForUrl,
  setCookieForUrl,
} from './webViewFetcher';
import { decodeBuffer } from './ruleParser';
import log from '../logger';

export interface JsExecutionOptions {
  source: BookSource;
  code: string;
  includeLoginJs?: boolean;
  result?: unknown;
  baseUrl?: string;
  book?: Partial<Book>;
  chapter?: Partial<BookChapter>;
  variables?: Record<string, string>;
  extraGlobals?: Record<string, unknown>;
  timeoutMs?: number;
  mainWindow?: BrowserWindow | null;
  /** 静默模式（后台 N+1 预加载 / 批量缓存等）：仅记录日志，不向主窗口弹出 java.toast */
  silent?: boolean;
  mangaContent?: boolean;
}

export interface JsBatchExecutionOptions {
  source: BookSource;
  itemCode: string;
  items: unknown[];
  includeLoginJs?: boolean;
  baseUrl?: string;
  book?: Partial<Book>;
  variables?: Record<string, string>;
  mainWindow?: BrowserWindow | null;
  silent?: boolean;
}

// 光遇聚合等书源会在正文脚本内删除所有图片。漫画只在读取时开启图片，
// 脚本写回整份变量（如切换线路）时保留用户的小说插图偏好。
function mangaSourceVariables(stored: string, updated?: string): string {
  try {
    const variables = JSON.parse(stored);
    const showImages = variables?.['更多设置']?.['显示图片'];
    if (showImages !== 'false' && showImages !== false) return updated ?? stored;

    if (updated === undefined) {
      variables['更多设置']['显示图片'] = showImages === 'false' ? 'true' : true;
      return JSON.stringify(variables);
    }

    const next = JSON.parse(updated);
    const nextShowImages = next?.['更多设置']?.['显示图片'];
    if (nextShowImages !== 'true' && nextShowImages !== true) return updated;
    next['更多设置']['显示图片'] = showImages;
    return JSON.stringify(next);
  } catch {
    // 书源变量也可以是普通字符串。
    return updated ?? stored;
  }
}

function sanitizeSourceToastMessage(raw: string): { display: string; collapsed: boolean } {
  const normalized = raw.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return { display: '', collapsed: false };

  const isRawTransportError =
    /proxyconnect\s+tcp:|dial\s+tcp\s+[\d.:]+|connect:\s*connection\s+refused|i\/o\s+timeout|context\s+deadline\s+exceeded|unexpected\s+EOF|tls:\s+/i.test(
      normalized,
    ) ||
    (/^(?:Get|Post|Put|Delete|Head)\s+"https?:\/\//i.test(normalized) && normalized.length > 90);

  if (isRawTransportError) {
    if (/proxyconnect|dial\s+tcp|connection\s+refused/i.test(normalized)) {
      return {
        display: '书源服务端代理连接异常，建议切换书源线路或稍后重试',
        collapsed: true,
      };
    }
    if (/timeout|deadline\s+exceeded/i.test(normalized)) {
      return {
        display: '书源服务端请求超时，建议切换书源线路或重试',
        collapsed: true,
      };
    }
    return {
      display: '书源服务端网络异常，请稍后重试或切换线路',
      collapsed: true,
    };
  }

  if (normalized.length > 220) {
    return {
      display: `${normalized.slice(0, 220).trimEnd()}…`,
      collapsed: true,
    };
  }
  return { display: normalized, collapsed: false };
}

export interface JsExecutionOutcome {
  ok: boolean;
  value: unknown;
  error?: string;
  toasts: string[];
  logs: string[];
  refreshExplore: boolean;
  reLoginView: boolean;
  openSearchKey?: string;
  updatedLoginInfo?: Record<string, string>;
  variables?: Record<string, string>;
  updatedBookType?: number;
}

const memoryCache = new Map<string, unknown>();

const WORKER_SCRIPT = `
const { workerData, parentPort } = require('node:worker_threads');
const vm = require('node:vm');
const crypto = require('node:crypto');

const signal = new Int32Array(workerData.signalSab);
const dataView = new Uint8Array(workerData.dataSab);

function rpc(op, payload) {
  Atomics.store(signal, 0, 0);
  parentPort.postMessage({ type: 'rpc', op, payload });
  // Wait for main thread to write response into dataSab and set signal[0] = 1
  const status = Atomics.wait(signal, 0, 0, 120000);
  if (status === 'timed-out') {
    throw new Error('RPC timeout: ' + op);
  }
  const len = Atomics.load(signal, 1);
  const jsonStr = Buffer.from(dataView.slice(0, len)).toString('utf8');
  const resp = JSON.parse(jsonStr);
  if (resp.error) throw new Error(resp.error);
  return resp.value;
}

function makeSandbox() {
  const vars = Object.assign({}, workerData.variables || {});
  const extra = Object.assign({}, workerData.extraGlobals || {});
  const bookObj = Object.assign({ readConfig: {} }, workerData.book || {}, {
    getVariable: (k) => {
      try {
        const raw = workerData.book && workerData.book.variable;
        if (!raw) return '';
        if (!k) return String(raw);
        const obj = JSON.parse(String(raw));
        return obj[k] !== undefined && obj[k] !== null ? String(obj[k]) : '';
      } catch {
        return '';
      }
    },
    putVariable: (k, v) => {
      try {
        const cur = workerData.book && workerData.book.variable ? JSON.parse(String(workerData.book.variable)) : {};
        cur[k] = v;
        if (workerData.book) workerData.book.variable = JSON.stringify(cur);
      } catch {}
    },
    setUseReplaceRule: (flag) => {
      bookObj.readConfig = bookObj.readConfig || {};
      bookObj.readConfig.useReplaceRule = Boolean(flag);
    },
    setImageStyle: (style) => {
      bookObj.readConfig = bookObj.readConfig || {};
      bookObj.readConfig.imageStyle = String(style || '');
    },
    setReverseToc: (flag) => {
      bookObj.readConfig = bookObj.readConfig || {};
      bookObj.readConfig.reverseToc = Boolean(flag);
    },
  });
  const chapterObj = Object.assign({}, workerData.chapter || {}, {
    getVariable: (k) => {
      try {
        const raw = workerData.chapter && workerData.chapter.variable;
        if (!raw) return '';
        if (!k) return String(raw);
        const obj = JSON.parse(String(raw));
        return obj[k] !== undefined && obj[k] !== null ? String(obj[k]) : '';
      } catch {
        return '';
      }
    },
  });
  const srcObj = Object.assign({}, workerData.source || {}, {
    getKey: () => workerData.source.bookSourceUrl || '',
    getTag: () => workerData.source.bookSourceName || workerData.source.bookSourceUrl || '',
    getVariable: () => rpc('source.getVariable', {}),
    setVariable: (v) => rpc('source.setVariable', { value: v === undefined || v === null ? '' : String(v) }),
    getLoginInfo: () => rpc('source.getLoginInfo', {}),
    getLoginInfoMap: () => {
      const raw = rpc('source.getLoginInfo', {});
      if (!raw) return {};
      try { return JSON.parse(raw); } catch { return {}; }
    },
    putLoginInfo: (info) => {
      const s = typeof info === 'string' ? info : JSON.stringify(info || {});
      return rpc('source.putLoginInfo', { value: s });
    },
    removeLoginInfo: () => rpc('source.removeLoginInfo', {}),
    getLoginHeader: () => rpc('source.getLoginHeader', {}),
    putLoginHeader: (h) => rpc('source.putLoginHeader', { value: typeof h === 'string' ? h : JSON.stringify(h || {}) }),
    removeLoginHeader: () => rpc('source.removeLoginHeader', {}),
  });

  const cookie = {
    getCookie: (url) => rpc('cookie.get', { url: String(url || '') }),
    setCookie: (url, ck) => rpc('cookie.set', { url: String(url || ''), cookie: String(ck || '') }),
    removeCookie: (url) => rpc('cookie.remove', { url: String(url || '') }),
  };

  const cache = {
    get: (k) => rpc('cache.get', { key: String(k || '') }),
    put: (k, v, t) => rpc('cache.put', { key: String(k || ''), value: v === undefined || v === null ? '' : String(v), ttl: Number(t) || 0 }),
    delete: (k) => rpc('cache.delete', { key: String(k || '') }),
    getFromMemory: (k) => rpc('cache.getMem', { key: String(k || '') }),
    putMemory: (k, v) => rpc('cache.putMem', { key: String(k || ''), value: v }),
  };

  const java = {
    ajax: (url) => rpc('java.ajax', { url: String(url || '') }),
    ajaxAll: (urls) => (Array.isArray(urls) ? urls : []).map((u) => ({ body: () => rpc('java.ajax', { url: String(u || '') }) })),
    connect: (url, header) => {
      const text = rpc('java.ajax', { url: String(url || ''), header });
      return { body: () => text, url: () => String(url || '') };
    },
    get: (url, headers) => {
      const text = rpc('java.http', { method: 'GET', url: String(url || ''), headers });
      return { body: () => text };
    },
    post: (url, body, headers) => {
      const text = rpc('java.http', { method: 'POST', url: String(url || ''), body, headers });
      return { body: () => text };
    },
    toast: (msg) => rpc('java.toast', { message: String(msg ?? ''), long: false }),
    longToast: (msg) => rpc('java.toast', { message: String(msg ?? ''), long: true }),
    log: (msg) => rpc('java.log', { message: typeof msg === 'string' ? msg : JSON.stringify(msg) }),
    startBrowser: (url, title) => rpc('java.startBrowser', { url: String(url || ''), title: String(title || '') }),
    startBrowserDp: (url, title) => rpc('java.showBrowser', { url: String(url || ''), html: '', title: String(title || '段评') }),
    showReadingBrowser: (url, title) => rpc('java.showBrowser', { url: String(url || ''), html: '', title: String(title || '评论') }),
    startBrowserAwait: (url, title, reflow) => {
      const r = rpc('java.startBrowserAwait', { url: String(url || ''), title: String(title || ''), reflow: Boolean(reflow) });
      if (!r.confirmed) throw new Error('USER_CANCELLED');
      return { body: () => r.body || '', url: () => r.url || '' };
    },
    showBrowser: (url, html, preloadJs, config) =>
      rpc('java.showBrowser', { url: String(url || ''), html: html ? String(html) : '', preloadJs: preloadJs ? String(preloadJs) : '', config: config ? String(config) : '' }),
    reLoginView: () => rpc('java.reLoginView', {}),
    upLoginData: (data) => rpc('java.upLoginData', { data }),
    refreshExplore: () => rpc('java.refreshExplore', {}),
    searchBook: (key, origin) => rpc('java.searchBook', { key: String(key || ''), origin: origin ? String(origin) : '' }),
    open: (name, url) => rpc('java.open', { name: String(name || ''), url: url ? String(url) : '' }),
    getCookie: (url, key) => {
      const ck = rpc('cookie.get', { url: String(url || '') });
      if (!key) return ck;
      for (const p of String(ck).split(';')) {
        const [k, ...rest] = p.trim().split('=');
        if (k === key) return rest.join('=');
      }
      return '';
    },
    androidId: () => workerData.deviceId,
    deviceID: () => { throw new Error('not ios'); },
    getWebViewUA: () => workerData.ua,
    getAppVariant: () => 'legadoC',
    put: (k, v) => { vars[k] = v === undefined || v === null ? '' : String(v); return vars[k]; },
    get: (k) => vars[k] ?? '',
    base64Encode: (s) => Buffer.from(String(s ?? ''), 'utf8').toString('base64'),
    base64Decode: (s) => Buffer.from(String(s ?? ''), 'base64').toString('utf8'),
    hexEncodeToString: (s) => Buffer.from(String(s ?? ''), 'utf8').toString('hex'),
    hexDecodeToString: (h) => Buffer.from(String(h ?? ''), 'hex').toString('utf8'),
    md5Encode: (s) => crypto.createHash('md5').update(String(s ?? '')).digest('hex'),
    md5Encode16: (s) => crypto.createHash('md5').update(String(s ?? '')).digest('hex').slice(8, 24),
    encodeURI: (s) => encodeURIComponent(String(s ?? '')),
    timeFormat: (ts) => {
      const d = ts instanceof Date ? ts : new Date(Number(ts) || Date.now());
      const pad = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    },
  };

  const sandbox = {
    java,
    cookie,
    cache,
    source: srcObj,
    book: bookObj,
    chapter: chapterObj,
    result: workerData.result,
    src: workerData.result,
    baseUrl: workerData.baseUrl || workerData.source.bookSourceUrl || '',
    infoMap: workerData.result && typeof workerData.result === 'object' ? workerData.result : {},
    console: { log: (...a) => java.log(a.join(' ')), error: (...a) => java.log(a.join(' ')) },
    JSON, Math, Date, RegExp, Error, TypeError, RangeError,
    String, Number, Boolean, Array, Object, Map, Set,
    encodeURIComponent, decodeURIComponent, encodeURI, decodeURI, parseInt, parseFloat, isNaN, isFinite,
    ...extra,
  };
  sandbox.globalThis = sandbox;
  return { sandbox, vars, bookObj };
}

try {
  const { sandbox, vars, bookObj } = makeSandbox();
  const context = vm.createContext(sandbox);
  if (workerData.batchItems) {
    // Load preamble (jsLib + loginUrl) once, then evaluate itemCode per item inside single worker
    if (workerData.preambleCode) {
      vm.runInContext(workerData.preambleCode, context, { timeout: workerData.timeoutMs || 60000 });
    }
    const wrappedItemCode = '{\\n' + workerData.itemCode + '\\n}';
    const outList = [];
    for (const item of workerData.batchItems) {
      sandbox.result = item;
      sandbox.src = item;
      const val = vm.runInContext(wrappedItemCode, context, { timeout: 10000 });
      outList.push(val === undefined || val === null ? '' : typeof val === 'string' ? val : JSON.stringify(val));
    }
    parentPort.postMessage({
      type: 'done',
      ok: true,
      value: outList,
      variables: vars,
      updatedBookType: typeof bookObj.type === 'number' ? bookObj.type : undefined,
    });
  } else {
    const fullCode = workerData.fullCode;
    const output = vm.runInContext(fullCode, context, { timeout: workerData.timeoutMs || 90000 });
    parentPort.postMessage({
      type: 'done',
      ok: true,
      value: output === undefined ? null : output,
      variables: vars,
      updatedBookType: typeof bookObj.type === 'number' ? bookObj.type : undefined,
    });
  }
} catch (err) {
  parentPort.postMessage({
    type: 'done',
    ok: false,
    error: err && err.stack ? String(err.message || err) : String(err),
  });
}
`;

export class LegadoJsRuntime {
  constructor(private store: LegadoStore) {}

  async executeBatch(opts: JsBatchExecutionOptions): Promise<JsExecutionOutcome> {
    let cleanItemCode = opts.itemCode.trim();
    if (cleanItemCode.startsWith('@js:')) cleanItemCode = cleanItemCode.slice(4);
    const tagM = cleanItemCode.match(/^<js>([\s\S]*?)<\/js>$/i);
    if (tagM) cleanItemCode = tagM[1];
    return this.runWorker({
      source: opts.source,
      code: '',
      includeLoginJs: opts.includeLoginJs,
      baseUrl: opts.baseUrl,
      book: opts.book,
      variables: opts.variables,
      mainWindow: opts.mainWindow,
      silent: opts.silent,
      batchItems: opts.items,
      itemCode: cleanItemCode,
    });
  }

  async execute(opts: JsExecutionOptions): Promise<JsExecutionOutcome> {
    return this.runWorker(opts);
  }

  private async runWorker(
    opts: JsExecutionOptions & { batchItems?: unknown[]; itemCode?: string },
  ): Promise<JsExecutionOutcome> {
    const signalSab = new SharedArrayBuffer(16);
    const dataSab = new SharedArrayBuffer(16 * 1024 * 1024); // 16MB buffer for HTML / JSON responses
    const signal = new Int32Array(signalSab);
    const dataView = new Uint8Array(dataSab);

    const preamblePieces: string[] = [];
    if (opts.source.jsLib && opts.source.jsLib.trim()) {
      preamblePieces.push(opts.source.jsLib);
    }
    if (opts.includeLoginJs && opts.source.loginUrl && !/^https?:\/\//i.test(opts.source.loginUrl.trim())) {
      preamblePieces.push(opts.source.loginUrl);
    }
    let cleanCode = (opts.code || '').trim();
    if (cleanCode.startsWith('@js:')) cleanCode = cleanCode.slice(4);
    const tagM = cleanCode.match(/^<js>([\s\S]*?)<\/js>$/i);
    if (tagM) cleanCode = tagM[1];
    const preambleCode = preamblePieces.join('\n;\n');
    const fullCode = preambleCode ? `${preambleCode}\n;\n${cleanCode}` : cleanCode;

    const toasts: string[] = [];
    const logs: string[] = [];
    let refreshExplore = false;
    let reLoginView = false;
    let openSearchKey: string | undefined;
    let updatedLoginInfo: Record<string, string> | undefined;

    const sourceKey = opts.source.bookSourceUrl;

    const replyRpc = (payload: { value?: unknown; error?: string }) => {
      const encoded = Buffer.from(JSON.stringify(payload), 'utf8');
      if (encoded.length > dataView.length) {
        const errBuf = Buffer.from(JSON.stringify({ error: 'RPC payload too large' }), 'utf8');
        dataView.set(errBuf, 0);
        Atomics.store(signal, 1, errBuf.length);
      } else {
        dataView.set(encoded, 0);
        Atomics.store(signal, 1, encoded.length);
      }
      Atomics.store(signal, 0, 1);
      Atomics.notify(signal, 0, 1);
    };

    const handleRpc = async (op: string, payload: Record<string, unknown>) => {
      try {
        switch (op) {
          case 'source.getVariable': {
            const stored = this.store.getSourceVariable(sourceKey);
            return replyRpc({ value: opts.mangaContent ? mangaSourceVariables(stored) : stored });
          }
          case 'source.setVariable': {
            const updated = String(payload.value ?? '');
            const value = opts.mangaContent
              ? mangaSourceVariables(this.store.getSourceVariable(sourceKey), updated)
              : updated;
            this.store.setSourceVariable(sourceKey, value);
            return replyRpc({ value: true });
          }
          case 'source.getLoginInfo':
            return replyRpc({ value: this.store.getSourceLoginInfo(sourceKey) });
          case 'source.putLoginInfo':
            this.store.putSourceLoginInfo(sourceKey, String(payload.value ?? ''));
            try {
              updatedLoginInfo = JSON.parse(String(payload.value ?? '{}'));
            } catch {
              // ignore
            }
            return replyRpc({ value: true });
          case 'source.removeLoginInfo':
            this.store.removeSourceLoginInfo(sourceKey);
            return replyRpc({ value: true });
          case 'source.getLoginHeader':
            return replyRpc({ value: this.store.getSourceLoginHeader(sourceKey) });
          case 'source.putLoginHeader':
            this.store.putSourceLoginHeader(sourceKey, String(payload.value ?? ''));
            return replyRpc({ value: true });
          case 'source.removeLoginHeader':
            this.store.removeSourceLoginHeader(sourceKey);
            return replyRpc({ value: true });

          case 'cookie.get': {
            const url = String(payload.url || '');
            let ck = this.store.getSourceCookie(url);
            if (!ck && url) {
              ck = await getCookiesForUrl(url);
              if (ck) this.store.setSourceCookie(url, ck);
            }
            return replyRpc({ value: ck });
          }
          case 'cookie.set': {
            const url = String(payload.url || '');
            const ck = String(payload.cookie || '');
            this.store.setSourceCookie(url, ck);
            if (url) await setCookieForUrl(url, ck);
            return replyRpc({ value: true });
          }
          case 'cookie.remove': {
            const url = String(payload.url || '');
            this.store.removeSourceCookie(url);
            if (url) await removeCookiesForUrl(url);
            return replyRpc({ value: true });
          }

          case 'cache.get':
            return replyRpc({ value: this.store.getEngineCache(String(payload.key || '')) });
          case 'cache.put':
            this.store.putEngineCache(
              String(payload.key || ''),
              String(payload.value ?? ''),
              Number(payload.ttl) || 0,
            );
            return replyRpc({ value: true });
          case 'cache.delete':
            this.store.deleteEngineCache(String(payload.key || ''));
            return replyRpc({ value: true });
          case 'cache.getMem':
            return replyRpc({ value: memoryCache.get(String(payload.key || '')) ?? null });
          case 'cache.putMem':
            memoryCache.set(String(payload.key || ''), payload.value);
            return replyRpc({ value: true });

          case 'java.toast': {
            const msg = String(payload.message ?? '').trim();
            if (msg) {
              toasts.push(msg);
              const { display, collapsed } = sanitizeSourceToastMessage(msg);
              if (opts.silent) {
                log.info(`[source:${opts.source.bookSourceName}] (silent toast) ${msg.slice(0, 400)}`);
              } else {
                if (collapsed) {
                  log.warn(
                    `[source:${opts.source.bookSourceName}] 书源原始提示已收敛: ${msg.slice(0, 500)}`,
                  );
                }
                if (display && opts.mainWindow && !opts.mainWindow.isDestroyed()) {
                  opts.mainWindow.webContents.send('source:toast', {
                    message: display,
                    long: Boolean(payload.long),
                  });
                }
              }
            }
            return replyRpc({ value: true });
          }
          case 'java.log': {
            const m = String(payload.message ?? '');
            logs.push(m);
            log.info(`[source:${opts.source.bookSourceName}] ${m.slice(0, 300)}`);
            return replyRpc({ value: m });
          }
          case 'java.ajax': {
            const text = await this.performLegadoAjax(String(payload.url || ''), opts.source);
            return replyRpc({ value: text });
          }
          case 'java.http': {
            const text = await this.performRawHttp(
              String(payload.method || 'GET'),
              String(payload.url || ''),
              payload.body,
              payload.headers as Record<string, string> | undefined,
            );
            return replyRpc({ value: text });
          }
          case 'java.startBrowser': {
            openInteractiveBrowserWindow({
              url: String(payload.url || ''),
              title: String(payload.title || opts.source.bookSourceName),
              awaitConfirm: false,
              store: this.store,
            }).catch(() => undefined);
            return replyRpc({ value: true });
          }
          case 'java.startBrowserAwait': {
            const res = await openInteractiveBrowserWindow({
              url: String(payload.url || ''),
              title: String(payload.title || opts.source.bookSourceName),
              awaitConfirm: true,
              store: this.store,
            });
            return replyRpc({ value: res });
          }
          case 'java.showBrowser': {
            const bUrl = String(payload.url || '');
            const bHtml = String(payload.html || '');
            const bTitle = String(payload.title || opts.source.bookSourceName || '详情');
            if (opts.mainWindow && !opts.mainWindow.isDestroyed()) {
              // 1:1 Android BottomWebViewDialog: open sleek in-app WebView sheet without blocking worker!
              opts.mainWindow.webContents.send('source:show-browser', {
                url: bUrl,
                html: bHtml,
                title: bTitle,
                preloadJs: String(payload.preloadJs || ''),
                config: String(payload.config || ''),
                sourceUrl: opts.source.bookSourceUrl,
              });
            } else {
              openInteractiveBrowserWindow({
                url: bUrl,
                html: bHtml,
                title: bTitle,
                awaitConfirm: false,
                store: this.store,
              }).catch(() => undefined);
            }
            return replyRpc({ value: true });
          }
          case 'java.reLoginView':
            reLoginView = true;
            return replyRpc({ value: true });
          case 'java.upLoginData':
            if (payload.data && typeof payload.data === 'object') {
              updatedLoginInfo = payload.data as Record<string, string>;
            }
            return replyRpc({ value: true });
          case 'java.refreshExplore':
            refreshExplore = true;
            return replyRpc({ value: true });
          case 'java.searchBook':
            openSearchKey = String(payload.key || '');
            return replyRpc({ value: true });
          case 'java.open':
            if (payload.name === 'search' && payload.url) {
              openSearchKey = String(payload.url);
            }
            return replyRpc({ value: true });
          default:
            return replyRpc({ value: null });
        }
      } catch (e) {
        return replyRpc({ error: e instanceof Error ? e.message : String(e) });
      }
    };

    return new Promise<JsExecutionOutcome>((resolve) => {
      const worker = new Worker(WORKER_SCRIPT, {
        eval: true,
        workerData: {
          signalSab,
          dataSab,
          source: {
            bookSourceUrl: opts.source.bookSourceUrl,
            bookSourceName: opts.source.bookSourceName,
            bookSourceType: opts.source.bookSourceType,
            bookSourceGroup: opts.source.bookSourceGroup,
            header: opts.source.header,
          },
          book: opts.book || {},
          chapter: opts.chapter || {},
          result: opts.result,
          baseUrl: opts.baseUrl || opts.source.bookSourceUrl,
          variables: opts.variables || {},
          extraGlobals: opts.extraGlobals || {},
          fullCode,
          preambleCode,
          batchItems: opts.batchItems,
          itemCode: opts.itemCode,
          timeoutMs: opts.timeoutMs ?? 90000,
          deviceId: this.store.deviceId || crypto.randomBytes(8).toString('hex'),
          ua: DEFAULT_WEBVIEW_UA,
        },
      });

      let finished = false;
      const done = (outcome: JsExecutionOutcome) => {
        if (finished) return;
        finished = true;
        worker.terminate().catch(() => undefined);
        resolve(outcome);
      };

      worker.on('message', (msg: { type: string; op?: string; payload?: Record<string, unknown>; ok?: boolean; value?: unknown; error?: string; variables?: Record<string, string>; updatedBookType?: number }) => {
        if (msg.type === 'rpc' && msg.op) {
          handleRpc(msg.op, msg.payload || {});
          return;
        }
        if (msg.type === 'done') {
          done({
            ok: Boolean(msg.ok),
            value: msg.value,
            error: msg.error,
            toasts,
            logs,
            refreshExplore,
            reLoginView,
            openSearchKey,
            updatedLoginInfo,
            variables: msg.variables,
            updatedBookType: msg.updatedBookType,
          });
        }
      });

      worker.on('error', (err) => {
        done({
          ok: false,
          value: null,
          error: err.message,
          toasts,
          logs,
          refreshExplore,
          reLoginView,
        });
      });

      worker.on('exit', (code) => {
        if (!finished) {
          done({
            ok: false,
            value: null,
            error: `JS worker exited unexpectedly (code ${code})`,
            toasts,
            logs,
            refreshExplore,
            reLoginView,
          });
        }
      });
    });
  }

  private async performLegadoAjax(rawUrl: string, source: BookSource): Promise<string> {
    let urlPart = rawUrl.trim();
    let method = 'GET';
    let body: string | undefined;
    let headers: Record<string, string> = { 'User-Agent': DEFAULT_WEBVIEW_UA };
    let charset: string | undefined;

    if (source.header) {
      try {
        headers = { ...headers, ...(JSON.parse(source.header) as Record<string, string>) };
      } catch {
        // ignore
      }
    }

    const optMatch = urlPart.match(/,\s*(\{[\s\S]*\})\s*$/);
    if (optMatch && optMatch.index !== undefined) {
      urlPart = urlPart.slice(0, optMatch.index).trim();
      try {
        const opt = JSON.parse(optMatch[1]) as {
          method?: string;
          body?: unknown;
          headers?: Record<string, string>;
          charset?: string;
        };
        if (opt.method) method = String(opt.method).toUpperCase();
        if (opt.body !== undefined && opt.body !== null) {
          body = typeof opt.body === 'string' ? opt.body : JSON.stringify(opt.body);
        }
        if (opt.headers) {
          for (const [k, v] of Object.entries(opt.headers)) headers[k] = String(v);
        }
        if (opt.charset) charset = opt.charset;
      } catch {
        // ignore invalid opt json
      }
    }

    return this.performRawHttp(method, urlPart, body, headers, charset);
  }

  private async performRawHttp(
    method: string,
    url: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
    charset?: string,
  ): Promise<string> {
    const headers: Record<string, string> = {
      'User-Agent': DEFAULT_WEBVIEW_UA,
      ...(extraHeaders || {}),
    };
    const hasCookieHeader = Object.keys(headers).some((k) => k.toLowerCase() === 'cookie');
    if (!hasCookieHeader) {
      const ck = this.store.getSourceCookie(url);
      if (ck) headers.Cookie = ck;
    }

    let bodyStr: string | undefined;
    if (method.toUpperCase() === 'POST' && body !== undefined && body !== null) {
      bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
      const hasCt = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
      if (!hasCt) {
        headers['Content-Type'] = bodyStr.trim().startsWith('{')
          ? 'application/json; charset=utf-8'
          : 'application/x-www-form-urlencoded; charset=utf-8';
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch(url, {
        method: method.toUpperCase(),
        headers,
        body: method.toUpperCase() === 'POST' ? bodyStr : undefined,
        redirect: 'follow',
        signal: controller.signal,
      });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) {
        this.store.setSourceCookie(res.url || url, setCookie);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      return decodeBuffer(buf, charset || 'utf-8');
    } finally {
      clearTimeout(timer);
    }
  }
}
