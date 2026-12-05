<template>
  <div class="sources-page">
    <div class="sub-header lc-surface">
      <div class="sh-left">
        <button class="lc-icon-btn" @click="store.closeSubPage()">
          <ArrowLeft :size="18" />
        </button>
        <h2>书源管理</h2>
        <span class="lc-badge">共 {{ store.bookSources.length }} 个 · 已启用 {{ enabledCount }}</span>
      </div>
      <div class="sh-right">
        <input v-model="query" class="lc-input" style="width: 200px" placeholder="搜索书源名 / 分组 / 网址" />
        <button class="lc-btn sm" @click="importUrlOpen = true">网址导入</button>
        <button class="lc-btn sm" @click="importLocalFile">文件导入</button>
        <button class="lc-btn sm" @click="pasteOpen = true">粘贴 JSON</button>
        <button class="lc-btn sm" @click="exportSources">导出 JSON</button>
        <button class="lc-btn sm primary" @click="openNewSource">新建书源</button>
      </div>
    </div>

    <div class="src-list lc-scroll">
      <div v-if="filtered.length === 0" class="lc-empty lc-surface">
        <Database :size="40" stroke-width="1.4" />
        <div>还没有书源，请点击上方「网址导入 / 文件导入 / 粘贴 JSON」导入阅读 3.0 或阅读C 书源</div>
      </div>

      <div v-for="src in filtered" :key="src.bookSourceUrl" class="src-row lc-surface">
        <input type="checkbox" :checked="src.enabled" @change="toggleEnabled(src)" />
        <div class="src-info">
          <div class="src-name-line">
            <span class="src-name">{{ src.bookSourceName }}</span>
            <span class="lc-badge">{{ TYPE_NAMES[src.bookSourceType] || '文本' }}</span>
            <span v-if="src.bookSourceGroup" class="src-grp">{{ src.bookSourceGroup }}</span>
          </div>
          <div class="src-url">{{ src.bookSourceUrl }}</div>
        </div>
        <div class="src-ops">
          <button class="lc-btn sm" @click="openDebugger(src)">调试</button>
          <button v-if="src.loginUrl || src.loginUi" class="lc-btn sm" @click="openLogin(src)">
            登录
          </button>
          <button class="lc-btn sm" @click="openEditor(src)">编辑</button>
          <button class="lc-btn sm danger" @click="removeSource(src.bookSourceUrl)">删除</button>
        </div>
      </div>
    </div>

    <!-- 网址导入 -->
    <GlassDialog v-model:open="importUrlOpen" title="从网址订阅导入书源" width="480px">
      <input
        v-model="sourceUrlInput"
        class="lc-input"
        placeholder="输入书源 JSON 订阅网址（https://...）"
        autofocus
      />
      <template #footer>
        <button class="lc-btn" @click="importUrlOpen = false">取消</button>
        <button class="lc-btn primary" :disabled="importing" @click="confirmImportUrl">
          {{ importing ? '导入中...' : '立即导入' }}
        </button>
      </template>
    </GlassDialog>

    <!-- 粘贴 JSON -->
    <GlassDialog v-model:open="pasteOpen" title="粘贴阅读 3.0 / 阅读C 书源 JSON" width="600px">
      <textarea
        v-model="pasteJsonInput"
        class="lc-textarea"
        style="min-height: 220px; font-family: Consolas, monospace; font-size: 12px"
        placeholder="粘贴单个书源对象 {...} 或书源数组 [...] ..."
      />
      <template #footer>
        <button class="lc-btn" @click="pasteOpen = false">取消</button>
        <button class="lc-btn primary" @click="confirmPasteJson">解析并导入</button>
      </template>
    </GlassDialog>

    <!-- 书源 JSON 编辑器 -->
    <GlassDialog v-model:open="editorOpen" title="编辑书源规则（JSON）" width="680px">
      <textarea
        v-model="editorJson"
        class="lc-textarea"
        style="min-height: 380px; font-family: Consolas, monospace; font-size: 12px"
      />
      <template #footer>
        <button class="lc-btn" @click="editorOpen = false">取消</button>
        <button class="lc-btn primary" @click="saveEditedSource">保存书源</button>
      </template>
    </GlassDialog>

    <!-- 书源登录（支持 WebView 浏览器登录 + loginUi 动态表单） -->
    <GlassDialog v-model:open="loginOpen" :title="`书源登录 · ${loginSource?.bookSourceName || ''}`" width="480px">
      <div v-if="loginSource" class="login-body">
        <p class="login-tip">
          支持在内置 Chromium 窗口完成网页登录并自动保存 Cookie，或直接填写书源自定义 loginUi 表单。
        </p>
        <button v-if="loginSource.loginUrl" class="lc-btn primary" @click="openLoginBrowser">
          打开内置浏览器登录（自动持久化 Cookie）
        </button>

        <div v-if="loginUiRows.length > 0" class="login-ui-list">
          <div v-for="row in loginUiRows" :key="row.name" class="lui-row">
            <template v-if="row.type === 'button'">
              <button class="lc-btn" @click="runLoginUiAction(row.action || '')">{{ row.name }}</button>
            </template>
            <template v-else>
              <label class="lui-field">
                <span>{{ row.name }}</span>
                <input
                  v-model="loginFormValues[row.name]"
                  :type="row.type === 'password' ? 'password' : 'text'"
                  class="lc-input"
                />
              </label>
            </template>
          </div>
        </div>
      </div>
      <template #footer>
        <button class="lc-btn" @click="loginOpen = false">关闭</button>
      </template>
    </GlassDialog>

    <!-- 书源全链路调试器（搜索 -> 详情 -> 目录 -> 首章正文实测） -->
    <GlassDialog v-model:open="debugOpen" :title="`书源调试 · ${debugSource?.bookSourceName || ''}`" width="600px">
      <div class="debug-body">
        <div class="debug-bar">
          <input
            v-model="debugKeyword"
            class="lc-input"
            placeholder="输入测试书名（如：剑来 / 诡秘之主）"
            @keydown.enter="runSourceDebug"
          />
          <button class="lc-btn primary" :disabled="debugging" @click="runSourceDebug">
            {{ debugging ? '测试中...' : '开始全链路测试' }}
          </button>
        </div>
        <div v-for="s in debugSteps" :key="s.stage" class="debug-step lc-surface">
          <div class="ds-head">
            <strong>{{ s.stage }}</strong>
            <span class="lc-badge" :style="{ color: s.ok ? 'var(--lc-success)' : 'var(--lc-danger)' }">
              {{ s.ok ? '通过' : '失败' }} · {{ s.ms }}ms
            </span>
          </div>
          <div class="ds-detail">{{ s.detail }}</div>
        </div>
      </div>
      <template #footer>
        <button class="lc-btn" @click="debugOpen = false">关闭</button>
      </template>
    </GlassDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { ArrowLeft, Database } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { BookSource, RowUi } from '../../shared/types';
import GlassDialog from '@/components/GlassDialog.vue';

const store = useAppStore();
const TYPE_NAMES: Record<number, string> = { 0: '文本', 1: '有声', 2: '漫画', 3: '文件', 4: '视频' };

const query = ref('');
const importUrlOpen = ref(false);
const sourceUrlInput = ref('');
const importing = ref(false);
const pasteOpen = ref(false);
const pasteJsonInput = ref('');
const editorOpen = ref(false);
const editorJson = ref('');

const loginOpen = ref(false);
const loginSource = ref<BookSource | null>(null);
const loginUiRows = ref<RowUi[]>([]);
const loginFormValues = reactive<Record<string, string>>({});

const debugOpen = ref(false);
const debugSource = ref<BookSource | null>(null);
const debugKeyword = ref('剑来');
const debugging = ref(false);
const debugSteps = ref<Array<{ stage: string; ok: boolean; ms: number; detail: string }>>([]);

const enabledCount = computed(() => store.bookSources.filter((s) => s.enabled).length);
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return store.bookSources;
  return store.bookSources.filter(
    (s) =>
      s.bookSourceName.toLowerCase().includes(q) ||
      s.bookSourceUrl.toLowerCase().includes(q) ||
      (s.bookSourceGroup || '').toLowerCase().includes(q),
  );
});

async function toggleEnabled(src: BookSource) {
  await window.legado.saveBookSources([{ ...src, enabled: !src.enabled }]);
  await store.reloadSources();
}

async function removeSource(url: string) {
  await window.legado.deleteBookSources([url]);
  await store.reloadSources();
  store.toast('已删除书源');
}

async function importLocalFile() {
  const files = await window.legado.pickFiles({
    title: '选择书源 JSON 文件',
    filters: [{ name: '书源 JSON', extensions: ['json', 'txt'] }],
  });
  if (!files.length) return;
  try {
    const res = await window.legado.importSourcesFromFile(files[0]);
    await store.reloadSources();
    store.toast(`导入成功：新增 ${res.added}，更新 ${res.updated}`, 'success');
  } catch (e) {
    store.toast(`导入失败: ${(e as Error).message}`, 'error');
  }
}

async function confirmImportUrl() {
  const url = sourceUrlInput.value.trim();
  if (!url) return;
  importing.value = true;
  try {
    const res = await window.legado.importSourcesFromUrl(url);
    await store.reloadSources();
    importUrlOpen.value = false;
    sourceUrlInput.value = '';
    store.toast(`网址导入成功：新增 ${res.added}，更新 ${res.updated}`, 'success');
  } catch (e) {
    store.toast(`导入失败: ${(e as Error).message}`, 'error');
  } finally {
    importing.value = false;
  }
}

async function confirmPasteJson() {
  try {
    const parsed = JSON.parse(pasteJsonInput.value.trim());
    const list: BookSource[] = Array.isArray(parsed) ? parsed : [parsed];
    const res = await window.legado.saveBookSources(list);
    await store.reloadSources();
    pasteOpen.value = false;
    pasteJsonInput.value = '';
    store.toast(`导入成功：新增 ${res.added}，更新 ${res.updated}`, 'success');
  } catch (e) {
    store.toast(`JSON 解析失败: ${(e as Error).message}`, 'error');
  }
}

function openNewSource() {
  const tpl: BookSource = {
    bookSourceUrl: 'https://example.com',
    bookSourceName: '自定义新书源',
    bookSourceGroup: '自建',
    bookSourceType: 0,
    customOrder: 0,
    enabled: true,
    enabledExplore: true,
    enabledCookieJar: true,
    lastUpdateTime: Date.now(),
    respondTime: 180000,
    weight: 0,
    searchUrl: '/search?q={{key}}&page={{page}}',
    ruleSearch: {
      bookList: '.book-item',
      name: '.title@text',
      author: '.author@text',
      bookUrl: 'a@href',
    },
    ruleToc: {
      chapterList: '.chapter-list a',
      chapterName: 'text',
      chapterUrl: 'href',
    },
    ruleContent: {
      content: '#content@html',
    },
  };
  editorJson.value = JSON.stringify(tpl, null, 2);
  editorOpen.value = true;
}

function openEditor(src: BookSource) {
  editorJson.value = JSON.stringify(src, null, 2);
  editorOpen.value = true;
}

async function saveEditedSource() {
  try {
    const parsed = JSON.parse(editorJson.value);
    const list: BookSource[] = Array.isArray(parsed) ? parsed : [parsed];
    await window.legado.saveBookSources(list);
    await store.reloadSources();
    editorOpen.value = false;
    store.toast('书源已保存', 'success');
  } catch (e) {
    store.toast(`JSON 格式错误: ${(e as Error).message}`, 'error');
  }
}

function openLogin(src: BookSource) {
  loginSource.value = src;
  loginUiRows.value = [];
  if (src.loginUi) {
    try {
      loginUiRows.value = JSON.parse(src.loginUi) as RowUi[];
    } catch {
      loginUiRows.value = [];
    }
  }
  loginOpen.value = true;
}

async function openLoginBrowser() {
  if (!loginSource.value?.loginUrl) return;
  const res = await window.legado.openSourceLoginBrowser(
    loginSource.value.loginUrl,
    `登录 - ${loginSource.value.bookSourceName}`,
  );
  store.toast(res.cookies ? '登录窗口已关闭，Cookie 已持久化' : '登录窗口已关闭', 'success');
}

async function runLoginUiAction(actionJs: string) {
  if (!loginSource.value || !actionJs) return;
  const res = await window.legado.runSourceLoginAction(
    loginSource.value.bookSourceUrl,
    actionJs,
    { ...loginFormValues },
  );
  store.toast(res.output || (res.ok ? '执行完成' : '执行失败'), res.ok ? 'success' : 'error');
}

function openDebugger(src: BookSource) {
  debugSource.value = src;
  debugKeyword.value = src.ruleSearch?.checkKeyWord || '剑来';
  debugSteps.value = [];
  debugOpen.value = true;
}

async function runSourceDebug() {
  if (!debugSource.value) return;
  debugging.value = true;
  debugSteps.value = [];
  try {
    const res = await window.legado.debugBookSource(
      debugSource.value.bookSourceUrl,
      debugKeyword.value.trim(),
    );
    debugSteps.value = res.steps;
  } catch (e) {
    store.toast(`调试出错: ${(e as Error).message}`, 'error');
  } finally {
    debugging.value = false;
  }
}

async function exportSources() {
  const dest = await window.legado.pickSaveFile({
    title: '导出全部书源 JSON',
    defaultName: `legadoC-bookSources-${new Date().toISOString().slice(0, 10)}.json`,
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (!dest) return;
  const res = await window.legado.exportBookSourcesJson(dest);
  store.toast(`已导出 ${res.count} 个书源`, 'success');
}
</script>

<style scoped>
.sources-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 18px 20px;
}

.sub-header {
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.sh-left,
.sh-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sh-left h2 {
  margin: 0;
  font-size: 16.5px;
}

.src-list {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.src-row {
  padding: 11px 14px;
  display: flex;
  align-items: center;
  gap: 12px;
}

.src-info {
  flex: 1;
  min-width: 0;
}

.src-name-line {
  display: flex;
  align-items: center;
  gap: 8px;
}

.src-name {
  font-weight: 700;
  font-size: 14px;
}

.src-grp {
  font-size: 11.5px;
  color: var(--lc-text-muted);
}

.src-url {
  font-size: 12px;
  color: var(--lc-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.src-ops {
  display: flex;
  gap: 6px;
}

.login-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.login-tip {
  margin: 0;
  font-size: 13px;
  color: var(--lc-text-secondary);
}

.login-ui-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.lui-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
}

.debug-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.debug-bar {
  display: flex;
  gap: 8px;
}

.debug-step {
  padding: 10px 12px;
}

.ds-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 4px;
  font-size: 13px;
}

.ds-detail {
  font-size: 12px;
  color: var(--lc-text-secondary);
  word-break: break-all;
  user-select: text;
}
</style>
