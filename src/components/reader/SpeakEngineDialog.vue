<template>
  <GlassDialog
    :open="open"
    :title="configEngine ? `配置 V2 引擎 · ${configEngine.name}` : '选择朗读引擎与音色'"
    width="620px"
    @update:open="$emit('update:open', $event)"
  >
    <!-- 子视图：V2 脚本引擎详情与配置（对齐 TtsEngineManageActivity.kt） -->
    <div v-if="configEngine" class="sed-config">
      <div class="sed-cfg-head">
        <button class="lc-btn sm" @click="closeScriptConfig">← 返回引擎列表</button>
        <label class="sed-toggle">
          <input
            type="checkbox"
            :checked="configEnabled"
            @change="onConfigEnabledChange(($event.target as HTMLInputElement).checked)"
          />
          <span>启用此引擎</span>
        </label>
        <button class="lc-btn sm" :disabled="previewing" @click="previewScriptEngine(configEngine)">
          {{ previewing ? '试听中...' : '▶ 试听' }}
        </button>
        <button class="lc-btn sm" @click="exportScript(configEngine)">导出 .js</button>
        <button class="lc-btn sm danger" @click="deleteScript(configEngine)">删除</button>
      </div>

      <p v-if="configEngine.description" class="sed-desc">{{ configEngine.description }}</p>

      <!-- 动态选项表单 options() -->
      <div v-if="configOptions.length > 0" class="sed-section">
        <div class="sed-sec-title">引擎参数（options）</div>
        <div class="sed-opt-grid">
          <label v-for="opt in configOptions" :key="opt.key" class="sed-field">
            <span>{{ opt.label || opt.key }}</span>
            <template v-if="isEditableComboOption(opt)">
              <input
                class="lc-input"
                type="text"
                :list="`sed-opt-list-${opt.key}`"
                :placeholder="opt.hint || opt.defaultValue || '可直接选择或输入新模型/地址'"
                :value="configOptionValues[opt.key] ?? opt.defaultValue ?? ''"
                @input="setOptionValue(opt.key, ($event.target as HTMLInputElement).value)"
              />
              <datalist :id="`sed-opt-list-${opt.key}`">
                <option
                  v-for="(v, i) in opt.values || []"
                  :key="i"
                  :value="typeof v === 'string' ? v : v.value"
                >
                  {{ typeof v === 'string' ? v : v.label }}
                </option>
              </datalist>
            </template>
            <select
              v-else-if="opt.type === 'select' && opt.values?.length"
              class="lc-select"
              :value="configOptionValues[opt.key] ?? opt.defaultValue ?? ''"
              @change="setOptionValue(opt.key, ($event.target as HTMLSelectElement).value)"
            >
              <option
                v-for="(v, i) in opt.values"
                :key="i"
                :value="typeof v === 'string' ? v : v.value"
              >
                {{ typeof v === 'string' ? v : v.label }}
              </option>
            </select>
            <input
              v-else
              class="lc-input"
              :type="opt.type === 'password' ? 'password' : opt.type === 'number' ? 'number' : 'text'"
              :placeholder="opt.hint || opt.defaultValue || ''"
              :value="configOptionValues[opt.key] ?? opt.defaultValue ?? ''"
              @input="setOptionValue(opt.key, ($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>
      </div>

      <!-- 动态发音人目录 voices() + 风格 style（支持实时搜索 + 男女声筛选，告别 200+ 长下拉框） -->
      <div class="sed-section">
        <div class="sed-sec-head">
          <span class="sed-sec-title">
            发音人与情绪风格（{{ configVoices.length }}）
            <span v-if="activeConfigVoice" class="sed-cur-voice">· 当前：{{ activeConfigVoice.name }}</span>
          </span>
          <button type="button" class="lc-btn sm" :disabled="loadingVoices" @click="refreshConfigVoices(true)">
            {{ loadingVoices ? '获取中...' : '刷新发音人' }}
          </button>
        </div>

        <div v-if="configVoices.length === 0" class="sed-empty-voices">
          暂无发音人目录，请点击右上角「刷新发音人」拉取。
        </div>

        <template v-else>
          <search v-if="configVoices.length > 8" class="sed-voice-filter">
            <input
              v-model="configVoiceQuery"
              type="search"
              class="lc-input"
              placeholder="搜索发音人名称、风格或标签..."
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
            />
            <div v-if="configVoicesHasGender" class="sed-gender-bar">
              <button
                v-for="g in [
                  { id: 'all', label: '全部' },
                  { id: 'male', label: '男声' },
                  { id: 'female', label: '女声' },
                ]"
                :key="g.id"
                type="button"
                class="lc-chip sed-g-chip"
                :class="{ active: configVoiceGender === g.id }"
                @click="configVoiceGender = g.id as 'all' | 'male' | 'female'"
              >
                {{ g.label }}
              </button>
            </div>
          </search>

          <div class="sed-voice-grid lc-scroll">
            <button
              v-for="v in filteredConfigVoices"
              :key="v.id"
              type="button"
              class="sed-voice-chip"
              :class="{ active: configActiveVoiceId === v.id }"
              @click="onConfigVoiceChange(v.id)"
            >
              <span class="sed-vc-top">
                <strong>{{ v.name }}</strong>
                <span v-if="v.gender === 'male'" class="sed-vg male">男</span>
                <span v-else-if="v.gender === 'female'" class="sed-vg female">女</span>
              </span>
              <span v-if="v.style" class="sed-vc-sub">{{ v.style }}</span>
            </button>
            <div v-if="filteredConfigVoices.length === 0" class="sed-empty-voices">
              未找到匹配「{{ configVoiceQuery }}」的发音人
            </div>
          </div>

          <div v-if="activeConfigStyles.length > 0" class="sed-style-picker">
            <span class="sed-style-label">表达风格 / 情绪：</span>
            <div class="sed-style-chips lc-scroll">
              <button
                type="button"
                class="lc-chip sed-g-chip"
                :class="{ active: !configActiveStyleId }"
                @click="onConfigStyleChange('')"
              >
                默认 / 自动
              </button>
              <button
                v-for="st in activeConfigStyles"
                :key="st.id"
                type="button"
                class="lc-chip sed-g-chip"
                :class="{ active: configActiveStyleId === st.id }"
                @click="onConfigStyleChange(st.id)"
              >
                {{ st.name }}
              </button>
            </div>
          </div>
        </template>
      </div>

      <!-- 脚本源码折叠查看/编辑 -->
      <details class="sed-details">
        <summary>查看 / 编辑 JS 脚本源码（v{{ configEngine.version || '1.0.0' }}）</summary>
        <textarea
          class="lc-textarea sed-code"
          rows="10"
          :value="configScriptDraft"
          @input="configScriptDraft = ($event.target as HTMLTextAreaElement).value"
        />
        <div class="sed-code-actions">
          <button class="lc-btn sm primary" @click="saveScriptCode">保存脚本源码</button>
        </div>
      </details>
    </div>

    <!-- 主视图：引擎单选列表（1:1 SpeakEngineDialog.kt） -->
    <div v-else class="sed-main">
      <div class="sed-toolbar">
        <button class="lc-btn sm primary" :disabled="previewing" @click="previewSelected">
          {{ previewing ? '合成试听中...' : '▶ 试听当前声音' }}
        </button>
        <button v-if="previewAudioPlaying" class="lc-btn sm" @click="stopPreview">■ 停止试听</button>
        <button class="lc-btn sm" @click="importDialogOpen = !importDialogOpen">导入脚本/HTTP</button>
        <button class="lc-btn sm" @click="restoreBuiltins">恢复内置V2</button>
        <button v-if="bookUrl" class="lc-btn sm" @click="clearBookTtsCache">清缓存</button>
      </div>

      <!-- 导入区域 -->
      <div v-if="importDialogOpen" class="sed-import-box">
        <div class="sed-sec-head">
          <span class="sed-sec-title">粘贴 V2 脚本（.js）或 HTTP TTS / V2 JSON</span>
          <label class="lc-btn sm sed-file-btn">
            选择本地文件
            <input type="file" accept=".js,.json,.txt" hidden @change="onImportFilePicked" />
          </label>
        </div>
        <textarea
          v-model="importDraft"
          class="lc-textarea sed-code"
          rows="4"
          placeholder="支持阅读C V2 JS 脚本（含 // @name 与 function synthesize）或 HTTP TTS JSON"
        />
        <div class="sed-code-actions">
          <button class="lc-btn sm" @click="importDialogOpen = false">取消</button>
          <button class="lc-btn sm primary" @click="doImportText">确认导入</button>
        </div>
      </div>

      <div class="sed-list lc-scroll">
        <!-- 1. Edge 神经语音（官方直连） -->
        <div class="sed-group-label">内置在线神经语音</div>
        <div
          class="sed-row"
          :class="{ active: draftEngine === 'edge' }"
          @click="selectEngine('edge')"
        >
          <input type="radio" :checked="draftEngine === 'edge'" @change.stop="selectEngine('edge')" />
          <div class="sed-row-body">
            <div class="sed-row-title">Edge 神经语音（微软官方直连 · 免费）</div>
            <div v-if="draftEngine === 'edge'" class="sed-inline-ctrl" @click.stop>
              <select v-model="draftEdgeVoiceId" class="lc-select sed-inline-select">
                <option v-for="v in store.builtinTtsVoices" :key="v.id" :value="v.id">
                  {{ v.name }}
                </option>
              </select>
            </div>
          </div>
          <span class="sed-badge edge">EDGE</span>
        </div>

        <!-- 2. Windows 系统语音（离线） -->
        <div class="sed-group-label">系统离线语音</div>
        <div
          class="sed-row"
          :class="{ active: draftEngine === 'system' }"
          @click="selectEngine('system')"
        >
          <input type="radio" :checked="draftEngine === 'system'" @change.stop="selectEngine('system')" />
          <div class="sed-row-body">
            <div class="sed-row-title">Windows 系统语音（离线）</div>
            <div v-if="draftEngine === 'system'" class="sed-inline-ctrl" @click.stop>
              <select v-model="draftSystemVoiceName" class="lc-select sed-inline-select">
                <option value="">系统默认中文语音</option>
                <option v-for="sv in systemVoices" :key="sv.voiceURI" :value="sv.name">
                  {{ sv.name }} ({{ sv.lang }})
                </option>
              </select>
            </div>
          </div>
          <span class="sed-badge sys">SYS</span>
        </div>

        <!-- 3. OpenAI TTS -->
        <div
          class="sed-row"
          :class="{ active: draftEngine === 'openai' }"
          @click="selectEngine('openai')"
        >
          <input type="radio" :checked="draftEngine === 'openai'" @change.stop="selectEngine('openai')" />
          <div class="sed-row-body">
            <div class="sed-row-title">OpenAI 兼容 TTS（复用 AI 接口密钥 · 模型/音色自由输入）</div>
            <div v-if="draftEngine === 'openai'" class="sed-inline-ctrl sed-openai-pair" @click.stop>
              <input
                v-model="draftOpenAiModel"
                class="lc-input"
                list="sed-openai-models"
                placeholder="模型名（如 tts-1 / gpt-4o-mini-tts）"
              />
              <datalist id="sed-openai-models">
                <option value="tts-1" />
                <option value="tts-1-hd" />
                <option value="gpt-4o-mini-tts" />
                <option value="FunAudioLLM/CosyVoice2-0.5B" />
                <option value="kokoro" />
              </datalist>
              <input
                v-model="draftOpenAiVoice"
                class="lc-input"
                list="sed-openai-voices"
                placeholder="音色名（如 alloy / nova）"
              />
              <datalist id="sed-openai-voices">
                <option v-for="ov in ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer', 'verse']" :key="ov" :value="ov" />
              </datalist>
            </div>
          </div>
          <span class="sed-badge ai">AI</span>
        </div>

        <!-- 4. 经典 HTTP TTS -->
        <div v-if="store.httpTts.length > 0" class="sed-group-label">HTTP TTS 接口</div>
        <div
          v-for="item in store.httpTts"
          :key="item.id"
          class="sed-row"
          :class="{ active: draftEngine === 'http' && draftHttpId === item.id }"
          @click="selectHttpEngine(item.id)"
        >
          <input
            type="radio"
            :checked="draftEngine === 'http' && draftHttpId === item.id"
            @change.stop="selectHttpEngine(item.id)"
          />
          <div class="sed-row-body">
            <div class="sed-row-title">{{ item.name }}</div>
            <div class="sed-row-sub">{{ item.url.slice(0, 56) }}</div>
          </div>
          <button class="lc-btn sm danger" @click.stop="deleteHttpItem(item.id)">删</button>
          <span class="sed-badge http">HTTP</span>
        </div>

        <!-- 5. V2 脚本引擎（对齐 App 端 SpeakEngineDialog footer V2 行） -->
        <div class="sed-group-label">V2 脚本朗读引擎（对齐阅读C App 端 · 点击右侧配置音色与密钥）</div>
        <div
          v-for="eng in store.ttsScriptEngines"
          :key="eng.id"
          class="sed-row"
          :class="{
            active: draftEngine === 'script' && draftScriptEngineId === eng.id,
            disabled: !eng.enabled,
          }"
          @click="selectScriptEngine(eng)"
        >
          <input
            type="radio"
            :checked="draftEngine === 'script' && draftScriptEngineId === eng.id"
            :disabled="!eng.enabled"
            @change.stop="selectScriptEngine(eng)"
          />
          <div class="sed-row-body">
            <div class="sed-row-title">
              {{ eng.name }}
              <span v-if="!eng.enabled" class="sed-dim-tag">（未启用 · 点配置填写密钥）</span>
            </div>
            <div class="sed-row-sub">
              {{ eng.activeVoiceId ? `当前音色：${voiceNameFor(eng)}` : eng.description || eng.url }}
            </div>
          </div>
          <button class="lc-btn sm" @click.stop="openScriptConfig(eng)">配置</button>
          <span class="sed-badge v2">V2</span>
        </div>
      </div>

      <!-- 底部错误兜底开关提示 -->
      <label class="sed-fallback-row">
        <input
          type="checkbox"
          :checked="store.settings.ttsFallbackToSystem"
          @change="store.saveSettings({ ttsFallbackToSystem: ($event.target as HTMLInputElement).checked })"
        />
        <span>在线合成失败时自动降级 Windows 系统语音（默认关闭，失败直接报错提示）</span>
      </label>
    </div>

    <template #footer>
      <template v-if="configEngine">
        <button class="lc-btn primary" @click="closeScriptConfig">完成配置</button>
      </template>
      <template v-else>
        <button v-if="bookUrl" class="lc-btn" title="仅应用于当前书籍" @click="applyToBook">
          本书
        </button>
        <div style="flex: 1" />
        <button class="lc-btn" @click="closeDialog">取消</button>
        <button class="lc-btn primary" title="设为全局默认并清除本书单独配置" @click="applyGlobal">
          通用
        </button>
      </template>
    </template>
  </GlassDialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import GlassDialog from '@/components/GlassDialog.vue';
import { useAppStore } from '@/stores/appStore';
import { DEFAULT_TTS_PREVIEW_TEXT } from '../../../shared/defaults';
import { cleanIpcErrorMessage } from '../../../shared/ttsText';
import type {
  TtsEngineKind,
  TtsScriptEngine,
  TtsScriptOption,
  TtsScriptVoice,
} from '../../../shared/types';

export interface EffectiveTtsSelection {
  engine: TtsEngineKind;
  voiceId: string;
  httpTtsId?: number;
  scriptEngineId?: string;
  styleId?: string;
}

const props = defineProps<{
  open: boolean;
  bookUrl?: string;
  currentSelection: EffectiveTtsSelection;
  initialConfigEngineId?: string | null;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'applied', scope: 'book' | 'global', selection: EffectiveTtsSelection): void;
}>();

const store = useAppStore();

const draftEngine = ref<TtsEngineKind>('edge');
const draftEdgeVoiceId = ref('zh-CN-XiaoxiaoNeural');
const draftOpenAiVoice = ref('alloy');
const draftOpenAiModel = ref('tts-1');
const draftHttpId = ref<number | undefined>(undefined);
const draftScriptEngineId = ref<string>('');
const draftSystemVoiceName = ref<string>('');

const systemVoices = ref<SpeechSynthesisVoice[]>([]);
const importDialogOpen = ref(false);
const importDraft = ref('');

// V2 Script Engine config view
const configEngineId = ref<string | null>(null);
const configEnabled = ref(false);
const configActiveVoiceId = ref('');
const configActiveStyleId = ref('');
const configOptions = ref<TtsScriptOption[]>([]);
const configOptionValues = ref<Record<string, string>>({});
const configVoices = ref<TtsScriptVoice[]>([]);
const configVoiceQuery = ref('');
const configVoiceGender = ref<'all' | 'male' | 'female'>('all');
const configScriptDraft = ref('');
const loadingVoices = ref(false);
let configSaveChain: Promise<void> = Promise.resolve();

// Live preview audio
const previewing = ref(false);
const previewAudioPlaying = ref(false);
let previewAudio: HTMLAudioElement | null = null;

const configEngine = computed(() =>
  configEngineId.value
    ? store.ttsScriptEngines.find((e) => e.id === configEngineId.value) || null
    : null,
);

const activeConfigVoice = computed(
  () => configVoices.value.find((x) => x.id === configActiveVoiceId.value) || null,
);

const activeConfigStyles = computed(() => activeConfigVoice.value?.styles || []);

const configVoicesHasGender = computed(() =>
  configVoices.value.some((v) => v.gender === 'male' || v.gender === 'female'),
);

const filteredConfigVoices = computed(() => {
  const q = configVoiceQuery.value.trim().toLowerCase();
  return configVoices.value.filter((v) => {
    if (configVoiceGender.value !== 'all' && (v.gender || '').toLowerCase() !== configVoiceGender.value) {
      return false;
    }
    if (!q) return true;
    const hay = `${v.name} ${v.id} ${v.style || ''} ${(v.tags || []).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });
});

function refreshSystemVoices() {
  if (!('speechSynthesis' in window)) return;
  const list = window.speechSynthesis.getVoices();
  if (list.length > 0) {
    systemVoices.value = [...list].sort((a, b) => {
      const aZh = a.lang.toLowerCase().startsWith('zh') ? 0 : 1;
      const bZh = b.lang.toLowerCase().startsWith('zh') ? 0 : 1;
      return aZh - bZh || a.name.localeCompare(b.name);
    });
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) {
      stopPreview();
      configEngineId.value = null;
      importDialogOpen.value = false;
      return;
    }
    refreshSystemVoices();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = refreshSystemVoices;
    }
    const sel = props.currentSelection;
    draftEngine.value = sel.engine === 'source_audio' ? 'edge' : sel.engine;
    draftEdgeVoiceId.value =
      sel.engine === 'edge' && sel.voiceId
        ? sel.voiceId
        : store.settings.ttsVoiceId || 'zh-CN-XiaoxiaoNeural';
    draftOpenAiVoice.value = sel.engine === 'openai' && sel.voiceId ? sel.voiceId : 'alloy';
    draftOpenAiModel.value = store.settings.ttsOpenAiModel || 'tts-1';
    draftHttpId.value = sel.httpTtsId ?? store.settings.ttsHttpId ?? store.httpTts[0]?.id;
    draftScriptEngineId.value =
      sel.scriptEngineId ?? store.settings.ttsScriptEngineId ?? '';
    draftSystemVoiceName.value = store.settings.ttsSystemVoiceName || '';
    if (props.initialConfigEngineId) {
      const target = store.ttsScriptEngines.find((e) => e.id === props.initialConfigEngineId);
      if (target) void openScriptConfig(target);
    }
  },
  { immediate: true },
);

function isEditableComboOption(opt: TtsScriptOption): boolean {
  if (opt.type !== 'select' || !opt.values?.length) return false;
  if (/(model|version|api|url|endpoint)/i.test(opt.key)) return true;
  return opt.values.length <= 1;
}

function voiceNameFor(eng: TtsScriptEngine): string {
  const v = eng.voices?.find((x) => x.id === eng.activeVoiceId);
  return v ? v.name : eng.activeVoiceId || '';
}

function selectEngine(kind: TtsEngineKind) {
  draftEngine.value = kind;
}

function selectHttpEngine(id: number) {
  draftEngine.value = 'http';
  draftHttpId.value = id;
}

function selectScriptEngine(eng: TtsScriptEngine) {
  if (!eng.enabled) {
    store.toast(`「${eng.name}」尚未启用，请点击右侧「配置」启用并设置参数`, 'info');
    void openScriptConfig(eng);
    return;
  }
  draftEngine.value = 'script';
  draftScriptEngineId.value = eng.id;
}

async function openScriptConfig(eng: TtsScriptEngine) {
  configEngineId.value = eng.id;
  configEnabled.value = Boolean(eng.enabled);
  configActiveVoiceId.value = eng.activeVoiceId || '';
  configActiveStyleId.value = eng.activeStyleId || '';
  configVoiceQuery.value = '';
  configVoiceGender.value = 'all';
  configScriptDraft.value = eng.script;
  configOptionValues.value = { ...(eng.optionValues || {}) };
  configVoices.value = eng.voices ? JSON.parse(JSON.stringify(eng.voices)) : [];
  try {
    configOptions.value = await window.legado.getTtsScriptOptions(eng.id);
    for (const o of configOptions.value) {
      if (configOptionValues.value[o.key] === undefined && o.defaultValue !== undefined) {
        configOptionValues.value[o.key] = o.defaultValue;
      }
    }
  } catch {
    configOptions.value = [];
  }
  if (configVoices.value.length === 0) {
    await refreshConfigVoices(false);
  }
}

function persistConfigDraft(showToast = false): Promise<void> {
  const run = configSaveChain.then(async () => {
    const eng = configEngine.value;
    if (!eng) return;
    try {
      const plain: TtsScriptEngine = JSON.parse(
        JSON.stringify({
          ...eng,
          enabled: configEnabled.value,
          optionValues: { ...configOptionValues.value },
          activeVoiceId: configActiveVoiceId.value || configVoices.value[0]?.id || '',
          activeStyleId: configActiveStyleId.value || '',
          voices: configVoices.value,
          script: configScriptDraft.value || eng.script,
        }),
      );
      store.ttsScriptEngines = await window.legado.saveTtsScriptEngine(plain);
      if (showToast) {
        store.toast(
          plain.enabled ? `已保存并启用「${plain.name}」` : `已保存「${plain.name}」配置`,
          'success',
        );
      }
    } catch (e) {
      store.toast(`保存引擎配置失败：${cleanIpcErrorMessage(e)}`, 'error', 4200);
    }
  });
  configSaveChain = run.catch(() => undefined);
  return run;
}

async function closeScriptConfig() {
  const targetId = configEngineId.value;
  const wasEnabled = configEnabled.value;
  await persistConfigDraft(true);
  if (wasEnabled && targetId) {
    draftEngine.value = 'script';
    draftScriptEngineId.value = targetId;
  }
  configEngineId.value = null;
}

function onConfigEnabledChange(checked: boolean) {
  configEnabled.value = checked;
  void persistConfigDraft(false);
}

function setOptionValue(key: string, value: string) {
  configOptionValues.value = { ...configOptionValues.value, [key]: value };
  void persistConfigDraft(false);
}

function onConfigVoiceChange(voiceId: string) {
  configActiveVoiceId.value = voiceId;
  configActiveStyleId.value = '';
  void persistConfigDraft(false);
}

function onConfigStyleChange(styleId: string) {
  configActiveStyleId.value = styleId;
  void persistConfigDraft(false);
}

async function refreshConfigVoices(force: boolean) {
  const eng = configEngine.value;
  if (!eng) return;
  loadingVoices.value = true;
  try {
    await persistConfigDraft(false);
    const list = await window.legado.fetchTtsScriptVoices(eng.id, force);
    configVoices.value = JSON.parse(JSON.stringify(list));
    if (!configActiveVoiceId.value && list.length > 0) {
      configActiveVoiceId.value = list[0].id;
    }
    await persistConfigDraft(false);
    if (force) store.toast(`已获取 ${list.length} 个发音人`, 'success');
  } catch (e) {
    if (force) store.toast(`获取发音人失败：${cleanIpcErrorMessage(e)}`, 'error');
  } finally {
    loadingVoices.value = false;
  }
}

async function saveScriptCode() {
  const eng = configEngine.value;
  if (!eng) return;
  await persistConfigDraft(false);
  configOptions.value = await window.legado.getTtsScriptOptions(eng.id);
  store.toast('脚本源码已保存', 'success');
}

function exportScript(eng: TtsScriptEngine) {
  const blob = new Blob([eng.script], { type: 'application/javascript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${eng.id || eng.name}.js`;
  a.click();
  URL.revokeObjectURL(url);
}

async function deleteScript(eng: TtsScriptEngine) {
  store.ttsScriptEngines = await window.legado.deleteTtsScriptEngine(eng.id);
  if (draftScriptEngineId.value === eng.id) {
    draftScriptEngineId.value = '';
    if (draftEngine.value === 'script') draftEngine.value = 'edge';
  }
  configEngineId.value = null;
  store.toast(`已删除引擎「${eng.name}」`, 'info');
}

async function deleteHttpItem(id: number) {
  store.httpTts = await window.legado.deleteHttpTts(id);
  if (draftHttpId.value === id) draftHttpId.value = store.httpTts[0]?.id;
}

async function restoreBuiltins() {
  store.ttsScriptEngines = await window.legado.restoreBuiltinTtsScripts();
  store.toast('已恢复全部内置 V2 脚本引擎', 'success');
}

async function onImportFilePicked(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0];
  if (!file) return;
  importDraft.value = await file.text();
}

async function doImportText() {
  if (!importDraft.value.trim()) {
    store.toast('请先粘贴或选择脚本文件', 'info');
    return;
  }
  try {
    const res = await window.legado.importTtsScriptText(importDraft.value);
    if (res.kind === 'script' && res.engines) {
      store.ttsScriptEngines = res.engines;
      store.toast(`已导入 ${res.count} 个 V2 脚本朗读引擎`, 'success');
    } else if (res.kind === 'http' && res.httpTts) {
      store.httpTts = res.httpTts;
      store.toast(`已导入 ${res.count} 个 HTTP TTS 配置`, 'success');
    }
    importDraft.value = '';
    importDialogOpen.value = false;
  } catch (e) {
    store.toast(`导入失败：${cleanIpcErrorMessage(e)}`, 'error', 4000);
  }
}

async function clearBookTtsCache() {
  if (!props.bookUrl) return;
  await window.legado.clearBookCache(props.bookUrl, 'tts');
  store.toast('已清空本书 TTS 音频缓存', 'success');
}

function stopPreview() {
  if (previewAudio) {
    previewAudio.pause();
    previewAudio.src = '';
    previewAudio = null;
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  previewAudioPlaying.value = false;
}

function buildDraftSelection(): EffectiveTtsSelection {
  if (draftEngine.value === 'script') {
    const eng = store.ttsScriptEngines.find((e) => e.id === draftScriptEngineId.value);
    return {
      engine: 'script',
      scriptEngineId: draftScriptEngineId.value,
      voiceId: eng?.activeVoiceId || '',
      styleId: eng?.activeStyleId || '',
    };
  }
  if (draftEngine.value === 'http') {
    return { engine: 'http', voiceId: '', httpTtsId: draftHttpId.value };
  }
  if (draftEngine.value === 'openai') {
    return { engine: 'openai', voiceId: draftOpenAiVoice.value || 'alloy' };
  }
  if (draftEngine.value === 'system') {
    return { engine: 'system', voiceId: draftSystemVoiceName.value || '' };
  }
  return { engine: 'edge', voiceId: draftEdgeVoiceId.value || 'zh-CN-XiaoxiaoNeural' };
}

async function runPreview(sel: EffectiveTtsSelection, sampleText = DEFAULT_TTS_PREVIEW_TEXT) {
  stopPreview();
  if (sel.engine === 'system') {
    if (!('speechSynthesis' in window)) {
      store.toast('当前环境不支持系统语音', 'error');
      return;
    }
    const utt = new SpeechSynthesisUtterance(sampleText);
    utt.lang = 'zh-CN';
    utt.rate = store.settings.ttsRate;
    const found = systemVoices.value.find((v) => v.name === draftSystemVoiceName.value);
    if (found) utt.voice = found;
    previewAudioPlaying.value = true;
    utt.onend = () => {
      previewAudioPlaying.value = false;
    };
    window.speechSynthesis.speak(utt);
    return;
  }

  previewing.value = true;
  try {
    const res = await window.legado.synthesizeTts({
      text: sampleText,
      engine: sel.engine,
      voiceId: sel.voiceId,
      rate: store.settings.ttsRate,
      volume: store.settings.ttsVolume,
      httpTtsId: sel.httpTtsId,
      scriptEngineId: sel.scriptEngineId,
      styleId: sel.styleId,
      model: sel.engine === 'openai' ? draftOpenAiModel.value.trim() || 'tts-1' : undefined,
      skipCache: true,
    });
    const el = new Audio(`data:${res.mimeType || 'audio/mpeg'};base64,${res.audioBase64}`);
    el.volume = Math.max(0, Math.min(1, store.settings.ttsVolume));
    previewAudio = el;
    previewAudioPlaying.value = true;
    el.onended = () => {
      previewAudioPlaying.value = false;
    };
    el.onerror = () => {
      previewAudioPlaying.value = false;
      store.toast('试听音频解码失败', 'error');
    };
    await el.play();
  } catch (e) {
    store.toast(`试听失败：${cleanIpcErrorMessage(e)}`, 'error', 4200);
  } finally {
    previewing.value = false;
  }
}

function previewSelected() {
  void runPreview(buildDraftSelection());
}

async function previewScriptEngine(eng: TtsScriptEngine) {
  await persistConfigDraft(false);
  if (!configEnabled.value) {
    store.toast('请先勾选「启用此引擎」后再试听', 'info');
    return;
  }
  const activeVoice = configVoices.value.find((v) => v.id === configActiveVoiceId.value);
  const sample = activeVoice?.sampleText || eng.sampleText || DEFAULT_TTS_PREVIEW_TEXT;
  void runPreview(
    {
      engine: 'script',
      scriptEngineId: eng.id,
      voiceId: configActiveVoiceId.value || '',
      styleId: configActiveStyleId.value || '',
    },
    sample,
  );
}

async function applyToBook() {
  const sel = buildDraftSelection();
  if (sel.engine === 'system') {
    await store.saveSettings({ ttsSystemVoiceName: draftSystemVoiceName.value });
  } else if (sel.engine === 'openai') {
    await store.saveSettings({ ttsOpenAiModel: draftOpenAiModel.value.trim() || 'tts-1' });
  }
  stopPreview();
  emit('applied', 'book', sel);
  emit('update:open', false);
}

async function applyGlobal() {
  const sel = buildDraftSelection();
  await store.saveSettings({
    ttsEngine: sel.engine,
    ttsVoiceId:
      sel.engine === 'edge' || sel.engine === 'openai' ? sel.voiceId : store.settings.ttsVoiceId,
    ttsOpenAiModel:
      sel.engine === 'openai'
        ? draftOpenAiModel.value.trim() || 'tts-1'
        : store.settings.ttsOpenAiModel,
    ttsHttpId: sel.engine === 'http' ? sel.httpTtsId : store.settings.ttsHttpId,
    ttsScriptEngineId:
      sel.engine === 'script' ? sel.scriptEngineId : store.settings.ttsScriptEngineId,
    ttsStyleId: sel.engine === 'script' ? sel.styleId : store.settings.ttsStyleId,
    ttsSystemVoiceName:
      sel.engine === 'system' ? draftSystemVoiceName.value : store.settings.ttsSystemVoiceName,
  });
  stopPreview();
  emit('applied', 'global', sel);
  emit('update:open', false);
}

function closeDialog() {
  stopPreview();
  emit('update:open', false);
}

onBeforeUnmount(stopPreview);
</script>

<style scoped>
.sed-main,
.sed-config {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sed-toolbar,
.sed-cfg-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.sed-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  cursor: pointer;
  margin-right: auto;
}

.sed-desc {
  margin: 0;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
  line-height: 1.5;
}

.sed-list {
  max-height: 360px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-right: 4px;
}

.sed-group-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--lc-text-secondary);
  padding: 6px 4px 2px;
}

.sed-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 11px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.55);
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.sed-row:hover {
  background: var(--lc-accent-soft);
}

.sed-row.active {
  border-color: var(--lc-accent);
  background: var(--lc-accent-soft);
}

.sed-row.disabled {
  opacity: 0.62;
}

.sed-row-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sed-row-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--lc-text);
}

.sed-dim-tag {
  font-size: 11.5px;
  font-weight: 400;
  color: var(--lc-text-secondary);
}

.sed-row-sub {
  font-size: 11.5px;
  color: var(--lc-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sed-inline-ctrl {
  margin-top: 2px;
}

.sed-inline-select {
  width: 100%;
  max-width: 340px;
}

.sed-openai-pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  max-width: 420px;
}

.sed-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  letter-spacing: 0.4px;
  flex-shrink: 0;
}

.sed-badge.edge {
  background: rgba(10, 132, 255, 0.16);
  color: #0a84ff;
}

.sed-badge.sys {
  background: rgba(120, 120, 128, 0.18);
  color: var(--lc-text-secondary);
}

.sed-badge.http {
  background: rgba(255, 149, 0, 0.18);
  color: #d97706;
}

.sed-badge.ai {
  background: rgba(175, 82, 222, 0.18);
  color: #9333ea;
}

.sed-badge.v2 {
  background: rgba(239, 68, 68, 0.16);
  color: #dc2626;
}

.sed-fallback-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--lc-text-secondary);
  padding-top: 4px;
  cursor: pointer;
}

.sed-import-box,
.sed-section {
  border: 1px solid var(--lc-border);
  border-radius: 12px;
  padding: 10px 12px;
  background: rgba(var(--lc-surface-rgb), 0.45);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sed-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sed-sec-title {
  font-size: 12.5px;
  font-weight: 600;
}

.sed-opt-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px;
}

.sed-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--lc-text-secondary);
}

.sed-details {
  font-size: 12.5px;
}

.sed-details summary {
  cursor: pointer;
  color: var(--lc-accent);
  font-weight: 600;
  margin-bottom: 6px;
}

.sed-code {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  width: 100%;
}

.sed-code-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}

.sed-file-btn {
  cursor: pointer;
}

.sed-cur-voice {
  color: var(--lc-accent);
  font-weight: 600;
}

.sed-empty-voices {
  font-size: 12px;
  color: var(--lc-text-muted);
  text-align: center;
  padding: 14px 8px;
}

.sed-voice-filter {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sed-voice-filter .lc-input {
  flex: 1;
  min-width: 180px;
  height: 32px;
  padding: 0 10px;
}

.sed-gender-bar {
  display: inline-flex;
  gap: 4px;
}

.sed-g-chip {
  height: 26px;
  padding: 0 9px;
  font-size: 11.5px;
}

.sed-voice-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(156px, 1fr));
  gap: 6px;
  max-height: 196px;
  overflow-y: auto;
  padding-right: 4px;
}

.sed-voice-chip {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 7px 9px;
  border-radius: 9px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.72);
  color: var(--lc-text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.14s ease, background 0.14s ease;
}

.sed-voice-chip:hover {
  border-color: color-mix(in srgb, var(--lc-accent) 48%, var(--lc-border));
  background: var(--lc-accent-soft);
}

.sed-voice-chip.active {
  border-color: var(--lc-accent);
  background: var(--lc-accent-soft);
}

.sed-vc-top {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  font-size: 12.5px;
}

.sed-vc-top strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sed-vg {
  font-size: 10px;
  font-weight: 700;
  padding: 0 4px;
  border-radius: 4px;
  flex-shrink: 0;
}

.sed-vg.male {
  background: rgba(59, 130, 246, 0.16);
  color: #3b82f6;
}

.sed-vg.female {
  background: rgba(236, 72, 153, 0.16);
  color: #ec4899;
}

.sed-vc-sub {
  font-size: 11px;
  color: var(--lc-text-secondary);
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sed-style-picker {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--lc-border);
}

.sed-style-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--lc-text-secondary);
}

.sed-style-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  max-height: 72px;
  overflow-y: auto;
}
</style>
