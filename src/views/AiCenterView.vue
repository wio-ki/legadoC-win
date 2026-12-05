<template>
  <div class="ai-page">
    <div class="sub-header lc-surface">
      <div class="sh-left">
        <button class="lc-icon-btn" @click="store.closeSubPage()">
          <ArrowLeft :size="18" />
        </button>
        <h2>AI 伴读 & 创作中心</h2>
      </div>
      <div class="ai-tabs">
        <button class="lc-chip" :class="{ active: mode === 'chat' }" @click="mode = 'chat'">
          AI 伴读对话
        </button>
        <button class="lc-chip" :class="{ active: mode === 'creation' }" @click="mode = 'creation'">
          AI 创作 & 生图
        </button>
        <button class="lc-chip" :class="{ active: mode === 'config' }" @click="mode = 'config'">
          AI 供应商 & 净化设置
        </button>
      </div>
    </div>

    <!-- 1. AI 伴读对话（共用会话 + 实时思考横条 + 用量统计） -->
    <div v-if="mode === 'chat'" class="ai-chat-layout">
      <aside class="chat-sidebar lc-surface lc-scroll">
        <button class="lc-btn primary" style="width: 100%; margin-bottom: 10px" @click="createNewSession">
          <Plus :size="15" />
          <span>新对话</span>
        </button>
        <div
          v-for="s in store.aiSessions"
          :key="s.id"
          class="sess-item"
          :class="{ active: activeSessionId === s.id }"
          @click="activeSessionId = s.id"
        >
          <div class="sess-title">{{ s.title }}</div>
          <button class="sess-del" @click.stop="deleteSession(s.id)">×</button>
        </div>
      </aside>

      <section class="chat-main lc-surface">
        <div class="chat-messages lc-scroll" ref="chatListRef">
          <div v-if="!currentSession || currentSession.messages.length === 0" class="lc-empty">
            <Bot :size="44" stroke-width="1.4" />
            <div>阅读C 伴读 AI：分析伏笔、人物关系、剧情推理，或自由提问</div>
          </div>

          <div
            v-for="m in currentSession?.messages || []"
            :key="m.id"
            class="msg-bubble"
            :class="m.role"
          >
            <div v-if="m.reasoning" class="think-bar">
              <details>
                <summary>思考过程（点击展开）</summary>
                <pre class="think-text">{{ m.reasoning }}</pre>
              </details>
            </div>
            <div class="msg-content">{{ m.content || (streaming ? '思考中...' : '') }}</div>
            <div v-if="m.usage" class="msg-usage">
              耗时 {{ ((m.usage.durationMs || 0) / 1000).toFixed(1) }}s
              <span v-if="m.usage.totalTokens"> · Tokens {{ m.usage.totalTokens }}</span>
            </div>
          </div>
        </div>

        <div class="chat-input-bar">
          <textarea
            v-model="chatInput"
            class="lc-textarea"
            style="min-height: 54px; max-height: 140px"
            placeholder="输入问题（Ctrl+Enter 发送）..."
            @keydown.ctrl.enter.prevent="sendChat"
          />
          <button class="lc-btn primary" :disabled="streaming || !chatInput.trim()" @click="sendChat">
            <Send :size="15" />
            <span>{{ streaming ? '回复中' : '发送' }}</span>
          </button>
        </div>
      </section>
    </div>

    <!-- 2. AI 创作 5 分区素材卡片 + 生图画廊（对齐阅读C 截图20） -->
    <div v-else-if="mode === 'creation'" class="creation-layout">
      <section class="cards-pane lc-surface lc-scroll">
        <div class="pane-head">
          <h3>组合素材卡片（5 分区）</h3>
          <button class="lc-btn sm primary" @click="composePromptFromCards">生成提示词</button>
        </div>
        <div v-for="z in ZONES" :key="z.id" class="zone-block">
          <div class="zone-head">
            <span class="zone-title">{{ z.label }}</span>
            <button class="lc-btn sm ghost" @click="openAddCard(z.id)">+ 添加卡片</button>
          </div>
          <div class="zone-cards">
            <div
              v-for="card in store.creationCards.filter((c) => c.zone === z.id)"
              :key="card.id"
              class="c-card"
              :class="{ disabled: !card.enabled }"
              @click="toggleCard(card)"
            >
              <div class="cc-top">
                <strong>{{ card.title }}</strong>
                <button class="cc-del" @click.stop="deleteCard(card.id)">×</button>
              </div>
              <div class="cc-body">{{ card.content }}</div>
            </div>
            <div
              v-if="store.creationCards.filter((c) => c.zone === z.id).length === 0"
              class="zone-empty"
            >
              暂无卡片
            </div>
          </div>
        </div>
      </section>

      <section class="gen-pane lc-surface lc-scroll">
        <h3>AI 生图工坊（支持硅基流动 / OpenAI / Local Dream 本地画图）</h3>
        <div class="gen-controls">
          <select v-model="selectedCreationProvider" class="lc-select">
            <option v-for="p in store.aiCreationProviders" :key="p.id" :value="p.id">
              {{ p.name }} ({{ p.model }})
            </option>
          </select>
          <select v-model="genSize" class="lc-select" style="width: 150px">
            <option value="1024x1024">1:1 (1024×1024)</option>
            <option value="768x1024">3:4 竖版插图</option>
            <option value="1024x768">4:3 横版场景</option>
          </select>
        </div>
        <textarea
          v-model="genPrompt"
          class="lc-textarea"
          style="min-height: 110px"
          placeholder="点击左侧「生成提示词」自动组合素材，或直接输入生图画面描述..."
        />
        <div class="gen-btn-row">
          <button class="lc-btn primary" :disabled="generating || !genPrompt.trim()" @click="runGenerateImage">
            <ImagePlus :size="16" />
            <span>{{ generating ? '正在绘制中...' : '生成插画' }}</span>
          </button>
          <button class="lc-btn" :disabled="generatingVideo || !genPrompt.trim()" @click="runGenerateVideo">
            <span>{{ generatingVideo ? '视频生成中(约1分钟)...' : '生成视频 (智谱 CogVideoX)' }}</span>
          </button>
        </div>

        <div class="gallery-head">
          <h4 style="margin: 0">生成画廊 ({{ store.creationResults.length }})</h4>
          <div class="gal-grid-switch">
            <button
              v-for="cols in [1, 2, 4]"
              :key="cols"
              class="lc-chip"
              :class="{ active: galleryCols === cols }"
              @click="galleryCols = cols"
            >
              {{ cols }}宫格
            </button>
          </div>
        </div>
        <div class="gallery-grid" :style="{ gridTemplateColumns: `repeat(${galleryCols}, minmax(0, 1fr))` }">
          <div v-for="res in store.creationResults" :key="res.id" class="gal-item lc-surface">
            <video v-if="res.mediaKind === 'video'" :src="res.imageUrl" controls class="gal-img" />
            <img v-else :src="res.imageUrl" :alt="res.prompt" class="gal-img" />
            <div class="gal-foot">
              <span class="gal-prompt" :title="res.prompt">{{ res.prompt }}</span>
              <div style="display: flex; gap: 4px">
                <button
                  v-if="res.mediaKind !== 'video' && store.activeBook"
                  class="lc-btn sm ghost"
                  title="一键插入当前阅读章节"
                  @click="insertResultToCurrentBook(res)"
                >
                  插章
                </button>
                <button class="lc-btn sm ghost danger" @click="deleteResult(res.id)">删除</button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- 3. AI 供应商与净化配置（对齐阅读C 截图10） -->
    <div v-else class="config-pane lc-scroll">
      <section class="cfg-section lc-surface">
        <h3>AI 章节净化设置</h3>
        <div class="cfg-checks">
          <label class="cfg-row">
            <div>
              <strong>去除广告</strong>
              <div class="cfg-sub">只删除明确无关的完整广告、求票、引流段落</div>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.aiPurify.removeAds"
              @change="patchPurify({ removeAds: ($event.target as HTMLInputElement).checked })"
            />
          </label>
          <label class="cfg-row">
            <div>
              <strong>清理噪声（反劫持）</strong>
              <div class="cfg-sub">处理防盗乱码、异常符号、插播网址</div>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.aiPurify.cleanNoise"
              @change="patchPurify({ cleanNoise: ($event.target as HTMLInputElement).checked })"
            />
          </label>
          <label class="cfg-row">
            <div>
              <strong>修正明显错别字</strong>
              <div class="cfg-sub">生成精确替换规则，不改写正常剧情</div>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.aiPurify.fixTypos"
              @change="patchPurify({ fixTypos: ($event.target as HTMLInputElement).checked })"
            />
          </label>
        </div>
      </section>

      <section class="cfg-section lc-surface">
        <h3>对话模型供应商（OpenAI 兼容 / 本地 Ollama）</h3>
        <div v-for="p in editableProviders" :key="p.id" class="prov-card lc-surface">
          <div class="prov-grid">
            <label>
              <span>名称</span>
              <input v-model="p.name" class="lc-input" />
            </label>
            <label>
              <span>Base URL</span>
              <input v-model="p.baseUrl" class="lc-input" />
            </label>
            <label>
              <span>API Key</span>
              <input v-model="p.apiKey" type="password" class="lc-input" placeholder="sk-..." />
            </label>
            <label>
              <span>默认模型</span>
              <input v-model="p.defaultModel" class="lc-input" />
            </label>
          </div>
          <div class="prov-foot">
            <button
              class="lc-btn sm"
              :class="{ primary: store.settings.aiActiveProviderId === p.id }"
              @click="setActiveProvider(p)"
            >
              {{ store.settings.aiActiveProviderId === p.id ? '当前已启用' : '设为默认' }}
            </button>
          </div>
        </div>
        <button class="lc-btn primary" @click="saveAllProviders">保存 AI 供应商配置</button>
      </section>

      <section class="cfg-section lc-surface">
        <h3>AI 生图供应商（含 Local Dream 本地画图）</h3>
        <div v-for="cp in editableCreationProviders" :key="cp.id" class="prov-card lc-surface">
          <div class="prov-grid">
            <label>
              <span>名称</span>
              <input v-model="cp.name" class="lc-input" />
            </label>
            <label>
              <span>接口地址</span>
              <input v-model="cp.baseUrl" class="lc-input" />
            </label>
            <label>
              <span>API Key（Local Dream 可留空）</span>
              <input v-model="cp.apiKey" type="password" class="lc-input" />
            </label>
            <label>
              <span>模型名</span>
              <input v-model="cp.model" class="lc-input" />
            </label>
          </div>
        </div>
        <button class="lc-btn primary" @click="saveCreationProviders">保存生图配置</button>
      </section>
    </div>

    <GlassDialog v-model:open="cardDialogOpen" title="新建素材卡片" width="440px">
      <div class="form-stack">
        <label>
          <span>标题</span>
          <input v-model="cardTitle" class="lc-input" placeholder="如：主角外貌 / 古风庭院" />
        </label>
        <label>
          <span>内容描述</span>
          <textarea v-model="cardContent" class="lc-textarea" placeholder="描述细节..." />
        </label>
      </div>
      <template #footer>
        <button class="lc-btn" @click="cardDialogOpen = false">取消</button>
        <button class="lc-btn primary" @click="saveNewCard">保存卡片</button>
      </template>
    </GlassDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { ArrowLeft, Bot, ImagePlus, Plus, Send } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type {
  AiChapterPurifyConfig,
  AiChatMessage,
  AiChatSession,
  AiCreationProviderConfig,
  AiProviderConfig,
  CreationCard,
  CreationCardZone,
} from '../../shared/types';
import GlassDialog from '@/components/GlassDialog.vue';

const store = useAppStore();
const mode = ref<'chat' | 'creation' | 'config'>('chat');

const ZONES: Array<{ id: CreationCardZone; label: string }> = [
  { id: 'selectedText', label: '选中文本' },
  { id: 'background', label: '背景' },
  { id: 'scene', label: '场景' },
  { id: 'character', label: '人设' },
  { id: 'notes', label: '描述与备注' },
];

const activeSessionId = ref(store.aiSessions[0]?.id || '');
const chatInput = ref(store.aiInitialPrefill || '');
const streaming = ref(false);
const chatListRef = ref<HTMLElement | null>(null);

const selectedCreationProvider = ref(
  store.settings.aiCreationActiveProviderId || store.aiCreationProviders[0]?.id || '',
);
const genSize = ref('1024x1024');
const genPrompt = ref('');
const generating = ref(false);
const generatingVideo = ref(false);
const galleryCols = ref(2);

const cardDialogOpen = ref(false);
const cardZone = ref<CreationCardZone>('selectedText');
const cardTitle = ref('');
const cardContent = ref('');

const editableProviders = ref<AiProviderConfig[]>(
  JSON.parse(JSON.stringify(store.aiProviders)),
);
const editableCreationProviders = ref<AiCreationProviderConfig[]>(
  JSON.parse(JSON.stringify(store.aiCreationProviders)),
);

const currentSession = computed(() =>
  store.aiSessions.find((s) => s.id === activeSessionId.value) || null,
);

let offChunk: (() => void) | null = null;

onMounted(() => {
  if (!activeSessionId.value) createNewSession();
  offChunk = window.legado.onAiStreamChunk((ev) => {
    const sess = store.aiSessions.find((s) => s.id === ev.sessionId);
    if (!sess) return;
    const last = sess.messages[sess.messages.length - 1];
    if (last && last.role === 'assistant') {
      last.content = ev.content;
      last.reasoning = ev.reasoning;
      nextTick(() => {
        if (chatListRef.value) chatListRef.value.scrollTop = chatListRef.value.scrollHeight;
      });
    }
  });
});

onBeforeUnmount(() => {
  offChunk?.();
});

async function createNewSession() {
  const ctx = store.aiInitialContext;
  const sess: AiChatSession = {
    id: `sess_${Date.now()}`,
    title: ctx?.bookName ? `伴读 · ${ctx.bookName}` : `新对话 ${store.aiSessions.length + 1}`,
    bookUrl: ctx?.bookUrl,
    bookName: ctx?.bookName,
    chapterTitle: ctx?.chapterTitle,
    messages: [],
    updatedAt: Date.now(),
  };
  store.aiSessions = await window.legado.saveAiSession(sess);
  activeSessionId.value = sess.id;
}

async function deleteSession(id: string) {
  store.aiSessions = await window.legado.deleteAiSession(id);
  if (activeSessionId.value === id) {
    activeSessionId.value = store.aiSessions[0]?.id || '';
  }
}

async function sendChat() {
  const text = chatInput.value.trim();
  if (!text || streaming.value) return;
  if (!currentSession.value) await createNewSession();
  const sess = currentSession.value!;

  sess.messages.push({
    id: `u_${Date.now()}`,
    role: 'user',
    content: text,
    createdAt: Date.now(),
  });
  const assistantMsg: AiChatMessage = {
    id: `a_${Date.now() + 1}`,
    role: 'assistant',
    content: '',
    reasoning: '',
    createdAt: Date.now(),
  };
  sess.messages.push(assistantMsg);
  if (sess.messages.length === 2) sess.title = text.slice(0, 18);
  chatInput.value = '';
  streaming.value = true;

  try {
    const history = [
      { role: 'system' as const, content: store.settings.aiSystemPrompt },
      ...sess.messages
        .slice(0, -1)
        .slice(-16)
        .map((m) => ({ role: m.role, content: m.content })),
    ];
    const res = await window.legado.streamAiChat({
      sessionId: sess.id,
      messages: history,
    });
    assistantMsg.content = res.content;
    assistantMsg.reasoning = res.reasoning;
    assistantMsg.usage = res.usage;
    sess.updatedAt = Date.now();
    store.aiSessions = await window.legado.saveAiSession(JSON.parse(JSON.stringify(sess)));
  } catch (e) {
    assistantMsg.content = `请求出错：${(e as Error).message}`;
    store.toast((e as Error).message, 'error');
  } finally {
    streaming.value = false;
  }
}

function openAddCard(zone: CreationCardZone) {
  cardZone.value = zone;
  cardTitle.value = '';
  cardContent.value = '';
  cardDialogOpen.value = true;
}

async function saveNewCard() {
  if (!cardContent.value.trim()) return;
  const card: CreationCard = {
    id: `card_${Date.now()}`,
    zone: cardZone.value,
    title: cardTitle.value.trim() || '素材',
    content: cardContent.value.trim(),
    enabled: true,
    createdAt: Date.now(),
  };
  store.creationCards = await window.legado.saveCreationCard(card);
  cardDialogOpen.value = false;
}

async function toggleCard(card: CreationCard) {
  store.creationCards = await window.legado.saveCreationCard({ ...card, enabled: !card.enabled });
}

async function deleteCard(id: string) {
  store.creationCards = await window.legado.deleteCreationCard(id);
}

async function composePromptFromCards() {
  genPrompt.value = await window.legado.composeCreationPrompt(
    JSON.parse(JSON.stringify(store.creationCards)),
  );
  if (!genPrompt.value) store.toast('请先启用至少一张素材卡片');
}

async function runGenerateImage() {
  generating.value = true;
  try {
    await window.legado.generateCreationImage({
      prompt: genPrompt.value.trim(),
      providerId: selectedCreationProvider.value,
      size: genSize.value,
    });
    store.creationResults = await window.legado.getCreationResults();
    store.toast('插画生成完成', 'success');
  } catch (e) {
    store.toast(`生图失败: ${(e as Error).message}`, 'error');
  } finally {
    generating.value = false;
  }
}

async function runGenerateVideo() {
  generatingVideo.value = true;
  try {
    await window.legado.generateCreationVideo({ prompt: genPrompt.value.trim() });
    store.creationResults = await window.legado.getCreationResults();
    store.toast('AI 视频生成完成', 'success');
  } catch (e) {
    store.toast(`视频生成失败: ${(e as Error).message}`, 'error');
  } finally {
    generatingVideo.value = false;
  }
}

async function insertResultToCurrentBook(res: { imageUrl: string; prompt: string }) {
  const b = store.activeBook;
  if (!b) return;
  await window.legado.saveIllustration({
    id: `ill_ai_${Date.now()}`,
    bookUrl: b.bookUrl,
    chapterIndex: b.durChapterIndex || 0,
    paragraphIndex: 0,
    anchorType: 'between_paragraphs',
    layoutType: 'single',
    images: [res.imageUrl],
    note: `AI 创作：${res.prompt.slice(0, 32)}`,
    createdAt: Date.now(),
  });
  store.toast(`已插入《${b.name}》第 ${(b.durChapterIndex || 0) + 1} 章`, 'success');
}

async function deleteResult(id: string) {
  store.creationResults = await window.legado.deleteCreationResult(id);
}

function patchPurify(patch: Partial<AiChapterPurifyConfig>) {
  store.saveSettings({ aiPurify: { ...store.settings.aiPurify, ...patch } });
}

async function setActiveProvider(p: AiProviderConfig) {
  await store.saveSettings({ aiActiveProviderId: p.id, aiActiveModel: p.defaultModel });
  store.toast(`已切换默认模型为 ${p.defaultModel}`, 'success');
}

async function saveAllProviders() {
  store.aiProviders = await window.legado.saveAiProviders(
    JSON.parse(JSON.stringify(editableProviders.value)),
  );
  const active = editableProviders.value.find((p) => p.id === store.settings.aiActiveProviderId);
  if (active) await store.saveSettings({ aiActiveModel: active.defaultModel });
  store.toast('AI 对话供应商配置已保存', 'success');
}

async function saveCreationProviders() {
  store.aiCreationProviders = await window.legado.saveAiCreationProviders(
    JSON.parse(JSON.stringify(editableCreationProviders.value)),
  );
  store.toast('AI 生图供应商配置已保存', 'success');
}
</script>

<style scoped>
.ai-page {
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
}

.sh-left,
.ai-tabs {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sh-left h2 {
  margin: 0;
  font-size: 16.5px;
}

.ai-chat-layout {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 12px;
}

.chat-sidebar {
  width: 220px;
  padding: 10px;
  flex-shrink: 0;
}

.sess-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-radius: 9px;
  cursor: pointer;
  font-size: 13px;
  margin-bottom: 4px;
}

.sess-item:hover {
  background: var(--lc-accent-soft);
}

.sess-item.active {
  background: var(--lc-accent);
  color: #fff;
}

.sess-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sess-del {
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.chat-main {
  flex: 1;
  min-width: 0;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.chat-messages {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-right: 4px;
}

.msg-bubble {
  max-width: 84%;
  padding: 11px 14px;
  border-radius: 14px;
  font-size: 13.5px;
  line-height: 1.65;
  user-select: text;
}

.msg-bubble.user {
  align-self: flex-end;
  background: var(--lc-accent);
  color: #fff;
}

.msg-bubble.assistant {
  align-self: flex-start;
  background: rgba(var(--lc-surface-rgb), 0.82);
  border: 1px solid var(--lc-border);
}

.think-bar {
  margin-bottom: 8px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--lc-accent-soft);
  font-size: 12px;
}

.think-text {
  white-space: pre-wrap;
  margin: 6px 0 0;
  font-family: inherit;
  color: var(--lc-text-secondary);
}

.msg-content {
  white-space: pre-wrap;
}

.msg-usage {
  margin-top: 6px;
  font-size: 11px;
  color: var(--lc-text-muted);
}

.chat-input-bar {
  display: flex;
  gap: 10px;
  align-items: flex-end;
}

.creation-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 340px 1fr;
  gap: 12px;
}

.cards-pane,
.gen-pane {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pane-head h3,
.gen-pane h3 {
  margin: 0;
  font-size: 15px;
}

.zone-block {
  border-bottom: 1px solid var(--lc-border);
  padding-bottom: 10px;
}

.zone-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.zone-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--lc-accent);
}

.zone-cards {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.c-card {
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--lc-accent);
  background: var(--lc-accent-soft);
  cursor: pointer;
  max-width: 100%;
  font-size: 12px;
}

.c-card.disabled {
  opacity: 0.45;
  border-color: var(--lc-border);
  background: transparent;
}

.cc-top {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 2px;
}

.cc-del {
  border: none;
  background: transparent;
  cursor: pointer;
  color: inherit;
}

.cc-body {
  color: var(--lc-text-secondary);
}

.zone-empty {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.gen-controls,
.gen-btn-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.gallery-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 16px 0 10px;
}

.gal-grid-switch {
  display: flex;
  gap: 6px;
}

.gallery-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 12px;
}

.gal-item {
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.gal-img {
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
}

.gal-foot {
  padding: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.gal-prompt {
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.config-pane {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.cfg-section {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.cfg-section h3 {
  margin: 0;
  font-size: 15px;
}

.cfg-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
  border-bottom: 1px solid var(--lc-border);
}

.cfg-sub {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.prov-card {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.prov-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.prov-grid label,
.form-stack label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--lc-text-secondary);
}

.form-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
</style>
