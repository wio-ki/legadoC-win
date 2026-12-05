<template>
  <GlassDialog
    :open="open"
    :title="source ? `登录 · ${source.bookSourceName}` : '书源登录'"
    width="560px"
    @update:open="(v) => emit('update:open', v)"
  >
    <div v-if="loadingUi" class="lc-empty" style="padding: 28px">正在加载书源登录界面...</div>

    <div v-else-if="uiData" class="login-wrap">
      <!-- 若为纯网址登录 -->
      <div v-if="uiData.isUrlLogin" class="url-login-box">
        <p class="tip">该书源使用网页登录，点击下方按钮在内置浏览器中完成登录，Cookie 将自动保存。</p>
        <button class="lc-btn primary" @click="openBrowserDirectly">打开内置浏览器登录</button>
      </div>

      <!-- 原版 RowUi Flexbox 表单与按钮网格（按 layout_flexBasisPercent 精确排版） -->
      <div v-else class="rowui-flex">
        <div
          v-for="(row, idx) in uiData.rows"
          :key="`${row.name}_${idx}`"
          class="rowui-cell"
          :style="cellFlexStyle(row)"
        >
          <!-- text / password -->
          <label v-if="row.type === 'text' || row.type === 'password'" class="rowui-field">
            <span class="rowui-label">{{ cleanViewName(row) }}</span>
            <input
              v-model="formValues[row.name]"
              :type="row.type === 'password' ? 'password' : 'text'"
              class="lc-input"
              :placeholder="row.default || `请输入${row.name}`"
            />
          </label>

          <!-- select -->
          <label v-else-if="row.type === 'select'" class="rowui-field">
            <span class="rowui-label">{{ cleanViewName(row) }}</span>
            <select
              v-model="formValues[row.name]"
              class="lc-select"
              @change="row.action && execAction(row.action, row.name)"
            >
              <option v-for="c in row.chars || []" :key="c" :value="c">{{ c }}</option>
            </select>
          </label>

          <!-- toggle -->
          <button
            v-else-if="row.type === 'toggle'"
            class="lc-btn rowui-btn"
            :disabled="runningAction !== null"
            @click="toggleRow(row)"
          >
            {{ formValues[row.name] || row.default || (row.chars?.[0] ?? '') }} {{ cleanViewName(row) }}
          </button>

          <!-- button -->
          <button
            v-else
            class="lc-btn rowui-btn"
            :class="{ primary: row.name.includes('登录账号') || row.action === 'login(true)' }"
            :disabled="runningAction !== null"
            @click="execAction(row.action || '', row.name)"
          >
            {{ runningAction === row.name ? '执行中...' : cleanViewName(row) }}
          </button>
        </div>
      </div>

      <!-- 实时回显书源输出 / Toast 消息框（如查看用户信息、登录反馈、错误堆栈，绝不静默） -->
      <div v-if="lastOutput" class="output-box" :class="{ err: lastOutputIsError }">
        <div class="out-head">
          <strong>{{ lastOutputIsError ? '执行错误' : '书源返回信息' }}</strong>
          <button class="lc-btn sm ghost" @click="lastOutput = ''">清除</button>
        </div>
        <pre class="out-pre">{{ lastOutput }}</pre>
      </div>

      <!-- 源变量快速查看/编辑区 -->
      <details v-if="showVarEditor" open class="var-panel">
        <summary>源变量 (source.getVariable)</summary>
        <textarea
          v-model="sourceVarText"
          class="lc-textarea"
          style="min-height: 110px; font-family: Consolas, monospace; font-size: 12px; margin-top: 6px"
        />
        <div style="margin-top: 6px; display: flex; justify-content: flex-end">
          <button class="lc-btn sm primary" @click="saveSourceVar">保存源变量</button>
        </div>
      </details>
    </div>

    <template #footer>
      <button class="lc-btn sm ghost" @click="showVarEditor = !showVarEditor">源变量</button>
      <button class="lc-btn sm ghost" @click="clearHeader">清除登录头</button>
      <button class="lc-btn" @click="emit('update:open', false)">关闭</button>
      <button
        v-if="uiData && !uiData.isUrlLogin"
        class="lc-btn primary"
        :disabled="runningAction !== null"
        @click="submitOk"
      >
        {{ runningAction === '__ok__' ? '登录中...' : '确定 (登录)' }}
      </button>
    </template>
  </GlassDialog>
</template>

<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import type { BookSource } from '../../shared/types';
import type { SourceLoginUiDto } from '../../shared/ipcApi';
import { useAppStore } from '@/stores/appStore';
import GlassDialog from '@/components/GlassDialog.vue';

const props = defineProps<{
  open: boolean;
  source: BookSource | null;
}>();

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void;
  (e: 'refresh-explore'): void;
}>();

const store = useAppStore();
const loadingUi = ref(false);
const uiData = ref<SourceLoginUiDto | null>(null);
const formValues = reactive<Record<string, string>>({});
const runningAction = ref<string | null>(null);
const lastOutput = ref('');
const lastOutputIsError = ref(false);
const showVarEditor = ref(false);
const sourceVarText = ref('');

watch(
  () => [props.open, props.source?.bookSourceUrl] as const,
  async ([isOpen, url]) => {
    if (!isOpen || !url) return;
    await loadUi(url);
  },
  { immediate: true },
);

async function loadUi(sourceUrl: string) {
  loadingUi.value = true;
  lastOutput.value = '';
  lastOutputIsError.value = false;
  showVarEditor.value = false;
  try {
    const data = await window.legado.resolveSourceLoginUi(sourceUrl);
    uiData.value = data;
    sourceVarText.value = data.variable || '';

    // Reset and populate formValues with saved loginInfo or row defaults
    for (const k of Object.keys(formValues)) delete formValues[k];
    for (const row of data.rows) {
      formValues[row.name] =
        data.loginInfo[row.name] ?? row.default ?? (row.chars?.[0] ?? '');
    }
    for (const [k, v] of Object.entries(data.loginInfo)) {
      if (formValues[k] === undefined) formValues[k] = v;
    }

    // If pure URL login (e.g. website login with no loginUi), open browser immediately
    if (data.isUrlLogin && data.loginUrl) {
      await openBrowserDirectly();
    }
  } catch (e) {
    lastOutputIsError.value = true;
    lastOutput.value = `加载登录界面失败：${(e as Error).message}`;
  } finally {
    loadingUi.value = false;
  }
}

function cleanViewName(row: SourceLoginUiDto['rows'][number]): string {
  const vn = row.viewName?.trim();
  if (!vn) return row.name;
  if (vn.startsWith("'") && vn.endsWith("'")) return vn.slice(1, -1);
  return vn;
}

function cellFlexStyle(row: SourceLoginUiDto['rows'][number]): Record<string, string> {
  if (row.type === 'text' || row.type === 'password') {
    return { flex: '1 1 100%' };
  }
  const pct = row.style?.layout_flexBasisPercent;
  if (pct && pct >= 0.85) return { flex: '1 1 100%' };
  if (pct && pct >= 0.35) return { flex: '1 1 46%' };
  if (pct && pct > 0) return { flex: `1 1 ${Math.max(22, Math.round(pct * 100))}%` };
  return { flex: '1 1 46%' };
}

async function openBrowserDirectly() {
  if (!uiData.value?.loginUrl) return;
  const res = await window.legado.openSourceLoginBrowser(
    uiData.value.loginUrl,
    `登录 - ${props.source?.bookSourceName || ''}`,
  );
  store.toast(res.cookies ? '网页登录完成，Cookie 已保存' : '浏览器已关闭', 'success');
}

async function toggleRow(row: SourceLoginUiDto['rows'][number]) {
  const chars = row.chars?.length ? row.chars : ['❌', '✅'];
  const cur = formValues[row.name] || chars[0];
  const next = chars[(chars.indexOf(cur) + 1) % chars.length];
  formValues[row.name] = next;
  if (row.action) await execAction(row.action, row.name);
}

async function execAction(actionJs: string, label: string) {
  if (!props.source || !actionJs.trim()) return;
  runningAction.value = label;
  lastOutputIsError.value = false;
  try {
    const res = await window.legado.runSourceLoginAction(
      props.source.bookSourceUrl,
      actionJs,
      { ...formValues },
      true,
    );
    if (res.updatedLoginInfo) {
      Object.assign(formValues, res.updatedLoginInfo);
    }
    if (!res.ok) {
      lastOutputIsError.value = true;
      lastOutput.value = res.error || '脚本执行失败';
      store.toast(`执行失败: ${res.error}`, 'error');
    } else {
      const msgs = [...res.toasts];
      if (msgs.length > 0) {
        lastOutput.value = msgs.join('\n');
      } else if (res.value !== null && res.value !== undefined && String(res.value).trim()) {
        lastOutput.value = typeof res.value === 'string' ? res.value : JSON.stringify(res.value, null, 2);
      }
      if (res.reLoginView) {
        await loadUi(props.source.bookSourceUrl);
      }
      if (res.refreshExplore) {
        emit('refresh-explore');
      }
      if (res.openSearchKey) {
        emit('update:open', false);
        store.openSearch(res.openSearchKey);
      }
    }
  } catch (e) {
    lastOutputIsError.value = true;
    lastOutput.value = (e as Error).message;
    store.toast((e as Error).message, 'error');
  } finally {
    runningAction.value = null;
  }
}

async function submitOk() {
  if (!props.source) return;
  runningAction.value = '__ok__';
  lastOutputIsError.value = false;
  try {
    const res = await window.legado.submitSourceLogin(props.source.bookSourceUrl, { ...formValues });
    if (!res.ok) {
      lastOutputIsError.value = true;
      lastOutput.value = res.error || '登录失败';
      store.toast(`登录出错: ${res.error}`, 'error');
    } else {
      if (res.toasts.length) lastOutput.value = res.toasts.join('\n');
      store.toast(res.toasts[res.toasts.length - 1] || '登录信息已保存', 'success');
      if (res.refreshExplore) emit('refresh-explore');
    }
  } catch (e) {
    lastOutputIsError.value = true;
    lastOutput.value = (e as Error).message;
  } finally {
    runningAction.value = null;
  }
}

async function clearHeader() {
  if (!props.source) return;
  await window.legado.clearSourceLoginHeader(props.source.bookSourceUrl);
  store.toast('已清除登录头');
}

async function saveSourceVar() {
  if (!props.source) return;
  await window.legado.saveSourceVariable(props.source.bookSourceUrl, sourceVarText.value);
  store.toast('源变量已保存', 'success');
}
</script>

<style scoped>
.login-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.url-login-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.tip {
  margin: 0;
  font-size: 13px;
  color: var(--lc-text-secondary);
}

.rowui-flex {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rowui-cell {
  min-width: 0;
  display: flex;
}

.rowui-field {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.rowui-label {
  font-size: 12px;
  color: var(--lc-text-secondary);
  font-weight: 600;
}

.rowui-btn {
  width: 100%;
  height: 36px;
  font-size: 13px;
}

.output-box {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--lc-accent-soft);
  border: 1px solid var(--lc-border);
}

.output-box.err {
  background: rgba(229, 57, 53, 0.12);
  border-color: rgba(229, 57, 53, 0.4);
}

.out-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  margin-bottom: 4px;
}

.out-pre {
  margin: 0;
  font-family: Consolas, 'Microsoft YaHei UI', monospace;
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 200px;
  overflow: auto;
  user-select: text;
}

.var-panel {
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}
</style>
