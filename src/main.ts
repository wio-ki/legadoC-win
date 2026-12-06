import { createApp, toRaw } from 'vue';
import { createPinia } from 'pinia';
import type { LegadoApi } from '../shared/ipcApi';
import App from './App.vue';
import './styles/theme.css';

/**
 * 递归剥离 Vue 3 响应式 Proxy，彻底杜绝 Electron contextBridge / ipcRenderer.invoke
 * 报 `DataCloneError: An object could not be cloned`（覆盖 V2 TTS、AI 配置、书源、书籍等全应用 IPC）
 */
function toPlainIpcArg(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t !== 'object') return value; // primitives & callback functions pass through untouched

  const raw = toRaw(value as object);
  if (raw instanceof Date) return new Date(raw.getTime());
  if (raw instanceof RegExp) return new RegExp(raw.source, raw.flags);
  if (ArrayBuffer.isView(raw) || raw instanceof ArrayBuffer) return raw;
  if (seen.has(raw)) return undefined;
  seen.add(raw);

  if (Array.isArray(raw)) {
    return raw.map((item) => toPlainIpcArg(item, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'function') continue;
    out[k] = toPlainIpcArg(v, seen);
  }
  return out;
}

const rawBridge = (window as unknown as { __legadoRaw?: LegadoApi }).__legadoRaw;
if (rawBridge) {
  const safeApi: Record<string, unknown> = {};
  for (const key of Object.keys(rawBridge)) {
    const val = (rawBridge as unknown as Record<string, unknown>)[key];
    if (typeof val === 'function') {
      safeApi[key] = (...args: unknown[]) =>
        (val as (...a: unknown[]) => unknown)(...args.map((a) => toPlainIpcArg(a)));
    } else {
      safeApi[key] = val;
    }
  }
  Object.defineProperty(window, 'legado', {
    value: Object.freeze(safeApi),
    writable: false,
    configurable: false,
  });
}

const app = createApp(App);
app.use(createPinia());
app.mount('#app');
