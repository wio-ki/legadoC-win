<template>
  <GlassDialog
    :open="open"
    :title="pickingSlot ? `选择音色 · ${pickingSlot.label}` : `AI 角色配音表 · ${bookName}`"
    width="680px"
    @update:open="onDialogOpenChange"
  >
    <!-- ==================== 子视图：两段式分级音色选择器（先选引擎 → 再搜/选音色与风格） ==================== -->
    <div v-if="pickingSlot" class="vp-wrap">
      <div class="vp-top-bar">
        <button type="button" class="lc-btn sm" @click="cancelPicker">← 返回配音表</button>
        <span class="vp-slot-hint">当前槽位：<strong>{{ pickingSlot.label }}</strong></span>
        <button
          v-if="getBinding(pickingSlot.targetType, pickingSlot.targetKey)"
          type="button"
          class="lc-btn sm danger"
          @click="clearAndReturn"
        >
          恢复跟随默认
        </button>
      </div>

      <!-- 第 1 级：按引擎分类切换（绝不把所有模型混进一个下拉框） -->
      <div class="vp-engine-tabs" role="tablist" aria-label="选择语音引擎">
        <button
          v-for="tab in engineTabs"
          :key="tab.key"
          type="button"
          role="tab"
          class="vp-eng-tab"
          :class="{ active: activeEngineTabKey === tab.key }"
          :aria-selected="activeEngineTabKey === tab.key"
          @click="selectEngineTab(tab.key)"
        >
          <span class="vp-eng-badge" :class="tab.badgeClass">{{ tab.badge }}</span>
          <span class="vp-eng-name">{{ tab.label }}</span>
          <span class="vp-eng-count">{{ tab.count }}</span>
        </button>
      </div>

      <!-- 第 2 级：实时关键词搜索 + 性别筛选 -->
      <search class="vp-filter-bar">
        <div class="vp-search-box">
          <SearchIcon :size="14" class="vp-search-ico" />
          <input
            ref="searchInputRef"
            v-model="voiceQuery"
            type="search"
            class="lc-input vp-search-input"
            placeholder="搜索音色名、风格、方言或标签（如：晓晓 / 磁性 / 旁白 / 少女）..."
            autocorrect="off"
            autocapitalize="none"
            spellcheck="false"
          />
        </div>
        <div v-if="activeTabHasGender" class="vp-gender-chips" role="group" aria-label="按性别筛选">
          <button
            v-for="g in genderOptions"
            :key="g.id"
            type="button"
            class="lc-chip vp-g-chip"
            :class="{ active: genderFilter === g.id }"
            @click="genderFilter = g.id"
          >
            {{ g.label }}
          </button>
        </div>
        <button
          v-if="activeScriptEngine"
          type="button"
          class="lc-btn sm"
          :disabled="refreshingEngineId === activeScriptEngine.id"
          title="重新拉取该 V2 引擎发音人列表"
          @click="refreshScriptEngineVoices(activeScriptEngine.id)"
        >
          <RefreshCw :size="13" :class="{ spin: refreshingEngineId === activeScriptEngine.id }" />
          <span>刷新</span>
        </button>
      </search>

      <div class="vp-meta-bar">
        <span>共 {{ filteredVoices.length }} / {{ activeVoices.length }} 个音色（双击条目可直接应用）</span>
        <button v-if="previewAudioPlaying" type="button" class="lc-btn sm" @click="stopPreview">
          ■ 停止试听
        </button>
      </div>

      <!-- 第 3 级：当前引擎音色可视化列表 -->
      <div
        class="vp-voice-list lc-scroll"
        :class="{ 'has-styles': Boolean(selectedDraftItem && selectedDraftItem.styles.length > 0) }"
      >
        <div v-if="filteredVoices.length === 0" class="lc-empty vp-empty">
          <template v-if="activeScriptEngine && activeVoices.length === 0">
            <div>该 V2 引擎暂未缓存发音人目录</div>
            <button
              type="button"
              class="lc-btn sm primary"
              :disabled="refreshingEngineId === activeScriptEngine.id"
              @click="refreshScriptEngineVoices(activeScriptEngine.id)"
            >
              {{ refreshingEngineId === activeScriptEngine.id ? '正在拉取...' : '立即拉取发音人目录' }}
            </button>
          </template>
          <template v-else>
            <div>未找到匹配「{{ voiceQuery }}」的音色</div>
            <button
              v-if="voiceQuery || genderFilter !== 'all'"
              type="button"
              class="lc-btn sm"
              @click="voiceQuery = ''; genderFilter = 'all'"
            >
              清空筛选
            </button>
          </template>
        </div>

        <div
          v-for="item in filteredVoices"
          :key="item.uid"
          class="vp-voice-item"
          :class="{ selected: isDraftSelected(item) }"
          @click="pickDraftVoice(item)"
          @dblclick="pickAndCommitVoice(item)"
        >
          <div class="vp-voice-main">
            <div class="vp-voice-head">
              <strong class="vp-voice-name">{{ item.name }}</strong>
              <span v-if="item.gender === 'male'" class="vp-gender-tag male">男</span>
              <span v-else-if="item.gender === 'female'" class="vp-gender-tag female">女</span>
              <span v-if="item.styles.length > 0" class="vp-style-cnt">
                {{ item.styles.length }} 种风格
              </span>
            </div>
            <div v-if="item.subtitle" class="vp-voice-sub">{{ item.subtitle }}</div>
          </div>

          <div class="vp-voice-actions" @click.stop>
            <button
              type="button"
              class="lc-btn sm vp-preview-btn"
              :disabled="previewingUid === item.uid"
              :title="`试听 ${item.name}`"
              @click="previewCandidate(item)"
            >
              <Loader2 v-if="previewingUid === item.uid" :size="13" class="spin" />
              <Square v-else-if="playingUid === item.uid && previewAudioPlaying" :size="12" />
              <Play v-else :size="12" />
              <span>{{ playingUid === item.uid && previewAudioPlaying ? '停止' : '试听' }}</span>
            </button>
            <span class="vp-check-slot">
              <Check v-if="isDraftSelected(item)" :size="16" class="vp-check-icon" />
            </span>
          </div>
        </div>
      </div>

      <!-- 可选：选中音色带多种风格/情绪时展示风格胶囊条 -->
      <div v-if="selectedDraftItem && selectedDraftItem.styles.length > 0" class="vp-styles-box">
        <div class="vp-styles-title">
          表达风格 / 情绪（{{ selectedDraftItem.name }}）：
          <span class="vp-styles-cur">{{ draftStyleLabel }}</span>
        </div>
        <div class="vp-styles-chips lc-scroll">
          <button
            type="button"
            class="lc-chip vp-st-chip"
            :class="{ active: !draftStyleId }"
            @click="draftStyleId = ''"
          >
            默认 / 自动
          </button>
          <button
            v-for="st in selectedDraftItem.styles"
            :key="st.id"
            type="button"
            class="lc-chip vp-st-chip"
            :class="{ active: draftStyleId === st.id }"
            @click="draftStyleId = st.id"
          >
            {{ st.name }}
          </button>
        </div>
      </div>
    </div>

    <!-- ==================== 主视图：角色配音表 ==================== -->
    <div v-else class="rc-body">
      <div class="rc-top-row">
        <label class="rc-switch">
          <input
            type="checkbox"
            :checked="store.settings.ttsMultiRoleEnabled"
            @change="store.saveSettings({ ttsMultiRoleEnabled: ($event.target as HTMLInputElement).checked })"
          />
          <span>启用多角色演播</span>
        </label>
        <div class="rc-top-actions">
          <button type="button" class="lc-btn sm" @click="toggleAddRole">
            <Plus :size="14" />
            <span>添加角色</span>
          </button>
          <button
            type="button"
            class="lc-btn sm primary"
            :disabled="analyzingRoles"
            @click="$emit('analyze-roles')"
          >
            {{ analyzingRoles ? '正在分析本章角色...' : '分析本章说话人' }}
          </button>
        </div>
      </div>

      <!-- 手动添加角色输入框 -->
      <div v-if="addRoleOpen" class="rc-add-bar">
        <input
          ref="newRoleInputRef"
          v-model="newRoleName"
          type="text"
          class="lc-input"
          placeholder="输入本书角色名（如：杨过 / 小龙女 / 王重阳）..."
          @keydown.enter="onAddRoleEnter"
        />
        <button type="button" class="lc-btn sm primary" @click="confirmAddRole">添加</button>
        <button type="button" class="lc-btn sm" @click="addRoleOpen = false; newRoleName = ''">取消</button>
      </div>

      <p class="rc-tip">
        点击右侧音色按钮可按引擎分类搜索、筛选男女声并试听；未单独绑定时将自动跟随当前默认引擎（{{ defaultEngineLabel }}）。
      </p>

      <!-- 默认演播池 -->
      <div class="rc-group-label">默认演播池</div>
      <div class="rc-slot-list">
        <div
          v-for="slot in poolSlots"
          :key="`${slot.targetType}_${slot.targetKey}`"
          class="rc-row"
        >
          <div class="rc-info">
            <strong class="rc-name">{{ slot.label }}</strong>
            <span class="lc-badge">默认池</span>
          </div>

          <div class="rc-ctrl">
            <button
              type="button"
              class="rc-picker-trigger"
              :class="{ bound: Boolean(getBinding(slot.targetType, slot.targetKey)) }"
              @click="openPickerFor(slot)"
            >
              <template v-if="describeBinding(slot.targetType, slot.targetKey) as BindingDisplay">
                <span
                  class="vp-eng-badge"
                  :class="describeBinding(slot.targetType, slot.targetKey)!.badgeClass"
                >
                  {{ describeBinding(slot.targetType, slot.targetKey)!.engineShort }}
                </span>
                <span class="rc-trigger-text">
                  {{ describeBinding(slot.targetType, slot.targetKey)!.voiceText }}
                </span>
              </template>
              <span v-else class="rc-trigger-placeholder">跟随默认引擎音色</span>
              <ChevronRight :size="15" class="rc-trigger-chevron" />
            </button>

            <button
              v-if="getBinding(slot.targetType, slot.targetKey)"
              type="button"
              class="lc-icon-btn rc-mini-btn"
              title="试听该角色音色"
              @click="previewExistingBinding(getBinding(slot.targetType, slot.targetKey)!)"
            >
              <Square
                v-if="playingUid === `bind_${getBinding(slot.targetType, slot.targetKey)!.id}` && previewAudioPlaying"
                :size="13"
              />
              <Play v-else :size="14" />
            </button>
            <button
              v-if="getBinding(slot.targetType, slot.targetKey)"
              type="button"
              class="lc-icon-btn rc-mini-btn danger"
              title="清除绑定（恢复跟随默认）"
              @click="clearSlotBinding(slot)"
            >
              <X :size="14" />
            </button>
          </div>
        </div>
      </div>

      <!-- 角色专属配音 -->
      <div class="rc-group-label">
        <span>本书角色专属配音（{{ characterSlots.length }}）</span>
      </div>
      <div v-if="characterSlots.length === 0" class="rc-empty-chars">
        暂无指定角色；可点击上方「分析本章说话人」自动识别，或点「+ 添加角色」手动建角。
      </div>
      <div v-else class="rc-slot-list">
        <div
          v-for="slot in characterSlots"
          :key="`${slot.targetType}_${slot.targetKey}`"
          class="rc-row"
        >
          <div class="rc-info">
            <strong class="rc-name">{{ slot.label }}</strong>
            <span class="lc-badge">角色</span>
          </div>

          <div class="rc-ctrl">
            <button
              type="button"
              class="rc-picker-trigger"
              :class="{ bound: Boolean(getBinding(slot.targetType, slot.targetKey)) }"
              @click="openPickerFor(slot)"
            >
              <template v-if="describeBinding(slot.targetType, slot.targetKey)">
                <span
                  class="vp-eng-badge"
                  :class="describeBinding(slot.targetType, slot.targetKey)!.badgeClass"
                >
                  {{ describeBinding(slot.targetType, slot.targetKey)!.engineShort }}
                </span>
                <span class="rc-trigger-text">
                  {{ describeBinding(slot.targetType, slot.targetKey)!.voiceText }}
                </span>
              </template>
              <span v-else class="rc-trigger-placeholder">跟随默认对白池</span>
              <ChevronRight :size="15" class="rc-trigger-chevron" />
            </button>

            <button
              v-if="getBinding(slot.targetType, slot.targetKey)"
              type="button"
              class="lc-icon-btn rc-mini-btn"
              title="试听该角色音色"
              @click="previewExistingBinding(getBinding(slot.targetType, slot.targetKey)!)"
            >
              <Square
                v-if="playingUid === `bind_${getBinding(slot.targetType, slot.targetKey)!.id}` && previewAudioPlaying"
                :size="13"
              />
              <Play v-else :size="14" />
            </button>
            <button
              type="button"
              class="lc-icon-btn rc-mini-btn danger"
              :title="getBinding(slot.targetType, slot.targetKey) ? '清除该角色音色绑定' : '移除角色'"
              @click="removeOrClearCharacter(slot)"
            >
              <X :size="14" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <template v-if="pickingSlot">
        <button type="button" class="lc-btn" @click="cancelPicker">取消</button>
        <button
          type="button"
          class="lc-btn primary"
          :disabled="!selectedDraftItem"
          @click="commitDraftSelection"
        >
          确认应用音色
        </button>
      </template>
      <template v-else>
        <button
          v-if="previewAudioPlaying"
          type="button"
          class="lc-btn"
          style="margin-right: auto"
          @click="stopPreview"
        >
          ■ 停止试听
        </button>
        <button type="button" class="lc-btn primary" @click="closeDialog">完成</button>
      </template>
    </template>
  </GlassDialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  Check,
  ChevronRight,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search as SearchIcon,
  Square,
  X,
} from 'lucide-vue-next';
import GlassDialog from '@/components/GlassDialog.vue';
import { useAppStore } from '@/stores/appStore';
import { DEFAULT_TTS_PREVIEW_TEXT } from '../../../shared/defaults';
import { cleanIpcErrorMessage } from '../../../shared/ttsText';
import type { BookTtsVoiceBinding, TtsEngineKind, TtsVoiceStyle } from '../../../shared/types';

export interface RoleVoiceSavePayload {
  targetType: BookTtsVoiceBinding['targetType'];
  targetKey: string;
  engine: TtsEngineKind;
  scriptEngineId?: string;
  httpTtsId?: number;
  voiceId: string;
  styleId?: string;
}

interface RoleSlot {
  targetType: BookTtsVoiceBinding['targetType'];
  targetKey: string;
  label: string;
}

interface VoiceCandidate {
  uid: string;
  engine: TtsEngineKind;
  scriptEngineId?: string;
  httpTtsId?: number;
  voiceId: string;
  name: string;
  subtitle: string;
  gender: 'male' | 'female' | 'unknown';
  styles: TtsVoiceStyle[];
  sampleText?: string;
  searchHaystack: string;
}

interface EngineTab {
  key: string;
  label: string;
  badge: string;
  badgeClass: string;
  count: number;
}

interface BindingDisplay {
  engineShort: string;
  badgeClass: string;
  voiceText: string;
}

const OPENAI_VOICES: Array<{ id: string; gender: 'male' | 'female' | 'unknown'; desc: string }> = [
  { id: 'alloy', gender: 'unknown', desc: '中性均衡' },
  { id: 'ash', gender: 'male', desc: '沉稳清朗' },
  { id: 'ballad', gender: 'female', desc: '抒情叙事' },
  { id: 'coral', gender: 'female', desc: '温暖明亮' },
  { id: 'echo', gender: 'male', desc: '低沉磁性' },
  { id: 'fable', gender: 'unknown', desc: '英伦叙事' },
  { id: 'nova', gender: 'female', desc: '自然明快' },
  { id: 'onyx', gender: 'male', desc: '厚重播音' },
  { id: 'sage', gender: 'female', desc: '知性冷静' },
  { id: 'shimmer', gender: 'female', desc: '轻柔清亮' },
  { id: 'verse', gender: 'male', desc: '富有表现力' },
];

const props = defineProps<{
  open: boolean;
  bookName: string;
  bindings: BookTtsVoiceBinding[];
  detectedSpeakers: string[];
  analyzingRoles: boolean;
  defaultEngineLabel: string;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'analyze-roles'): void;
  (e: 'save-binding', payload: RoleVoiceSavePayload): void;
  (e: 'delete-binding', bindingId: string): void;
}>();

const store = useAppStore();

const systemVoices = ref<SpeechSynthesisVoice[]>([]);
const manualCharacters = ref<string[]>([]);
const addRoleOpen = ref(false);
const newRoleName = ref('');
const newRoleInputRef = ref<HTMLInputElement | null>(null);
const searchInputRef = ref<HTMLInputElement | null>(null);

// Picker sub-view state
const pickingSlot = ref<RoleSlot | null>(null);
const activeEngineTabKey = ref('edge');
const voiceQuery = ref('');
const genderFilter = ref<'all' | 'male' | 'female'>('all');
const draftSelectionUid = ref('');
const draftStyleId = ref('');
const refreshingEngineId = ref<string | null>(null);

// Preview state
const previewingUid = ref<string | null>(null);
const playingUid = ref<string | null>(null);
const previewAudioPlaying = ref(false);
let previewAudio: HTMLAudioElement | null = null;

const genderOptions = [
  { id: 'all' as const, label: '全部' },
  { id: 'male' as const, label: '男声' },
  { id: 'female' as const, label: '女声' },
];

const enabledScriptEngines = computed(() => store.ttsScriptEngines.filter((e) => e.enabled));

const poolSlots: RoleSlot[] = [
  { targetType: 'narrator', targetKey: 'narrator', label: '旁白默认音色' },
  { targetType: 'dialogue_male', targetKey: 'dialogue_male', label: '男性对白默认池' },
  { targetType: 'dialogue_female', targetKey: 'dialogue_female', label: '女性对白默认池' },
];

const characterSlots = computed<RoleSlot[]>(() => {
  const seen = new Set<string>();
  const list: RoleSlot[] = [];
  const push = (name: string) => {
    const clean = name.trim();
    if (!clean || clean === '旁白' || seen.has(clean)) return;
    seen.add(clean);
    list.push({ targetType: 'character', targetKey: clean, label: clean });
  };
  for (const b of props.bindings) {
    if (b.targetType === 'character') push(b.targetKey);
  }
  for (const sp of props.detectedSpeakers) push(sp);
  for (const mc of manualCharacters.value) push(mc);
  return list;
});

function loadSystemVoices() {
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
  async (isOpen) => {
    if (!isOpen) {
      stopPreview();
      pickingSlot.value = null;
      addRoleOpen.value = false;
      newRoleName.value = '';
      return;
    }
    loadSystemVoices();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = loadSystemVoices;
    }
    // 后台补齐已启用但未缓存音色的 V2 脚本引擎目录
    let fetchedAny = false;
    for (const eng of enabledScriptEngines.value) {
      if (!eng.voices || eng.voices.length === 0) {
        try {
          await window.legado.fetchTtsScriptVoices(eng.id, false);
          fetchedAny = true;
        } catch {
          // ignore best-effort
        }
      }
    }
    if (fetchedAny) {
      store.ttsScriptEngines = await window.legado.getTtsScriptEngines();
    }
  },
);

function normalizeGender(raw?: string, fallbackName = ''): 'male' | 'female' | 'unknown' {
  const g = (raw || '').toLowerCase();
  if (g === 'male' || g === 'm' || g === '男') return 'male';
  if (g === 'female' || g === 'f' || g === '女') return 'female';
  if (/（男|男声|少年|青年男|大叔|老者|先生/.test(fallbackName)) return 'male';
  if (/（女|女声|少女|小姐|女士|御姐|萝莉/.test(fallbackName)) return 'female';
  return 'unknown';
}

const engineTabs = computed<EngineTab[]>(() => {
  const tabs: EngineTab[] = [];
  for (const eng of enabledScriptEngines.value) {
    tabs.push({
      key: `script:${eng.id}`,
      label: eng.name,
      badge: 'V2',
      badgeClass: 'v2',
      count: eng.voices?.length || 0,
    });
  }
  tabs.push({
    key: 'edge',
    label: 'Edge 神经语音',
    badge: 'EDGE',
    badgeClass: 'edge',
    count: store.builtinTtsVoices.length,
  });
  tabs.push({
    key: 'openai',
    label: 'OpenAI TTS',
    badge: 'AI',
    badgeClass: 'ai',
    count: OPENAI_VOICES.length,
  });
  if (store.httpTts.length > 0) {
    tabs.push({
      key: 'http',
      label: 'HTTP TTS',
      badge: 'HTTP',
      badgeClass: 'http',
      count: store.httpTts.length,
    });
  }
  tabs.push({
    key: 'system',
    label: 'Windows 系统',
    badge: 'SYS',
    badgeClass: 'sys',
    count: systemVoices.value.length + 1,
  });
  return tabs;
});

const activeScriptEngine = computed(() => {
  if (!activeEngineTabKey.value.startsWith('script:')) return null;
  const id = activeEngineTabKey.value.slice('script:'.length);
  return store.ttsScriptEngines.find((e) => e.id === id) || null;
});

const activeVoices = computed<VoiceCandidate[]>(() => {
  const key = activeEngineTabKey.value;
  if (key.startsWith('script:')) {
    const id = key.slice('script:'.length);
    const eng = store.ttsScriptEngines.find((e) => e.id === id);
    return (eng?.voices || []).map((v) => {
      const tagStr = [v.style, ...(v.tags || [])].filter(Boolean).join(' · ');
      const gender = normalizeGender(v.gender, `${v.name} ${tagStr}`);
      return {
        uid: `script::${id}::${v.id}`,
        engine: 'script' as const,
        scriptEngineId: id,
        voiceId: v.id,
        name: v.name || v.id,
        subtitle: tagStr,
        gender,
        styles: v.styles || [],
        sampleText: v.sampleText || eng?.sampleText,
        searchHaystack: `${v.name} ${v.id} ${tagStr} ${v.language || ''} ${gender}`.toLowerCase(),
      };
    });
  }
  if (key === 'edge') {
    return store.builtinTtsVoices.map((v) => {
      const m = v.name.match(/^([^（(]+)[（(](.+)[）)]$/);
      const shortName = m ? m[1].trim() : v.name;
      const sub = m ? m[2].trim() : v.locale || '';
      const gender = normalizeGender(v.gender, v.name);
      return {
        uid: `edge::::${v.id}`,
        engine: 'edge' as const,
        voiceId: v.id,
        name: shortName,
        subtitle: sub,
        gender,
        styles: [],
        searchHaystack: `${v.name} ${v.id} ${v.locale || ''} ${gender}`.toLowerCase(),
      };
    });
  }
  if (key === 'openai') {
    return OPENAI_VOICES.map((ov) => ({
      uid: `openai::::${ov.id}`,
      engine: 'openai' as const,
      voiceId: ov.id,
      name: ov.id,
      subtitle: `OpenAI 兼容音色 · ${ov.desc}`,
      gender: ov.gender,
      styles: [],
      searchHaystack: `${ov.id} ${ov.desc} openai ${ov.gender}`.toLowerCase(),
    }));
  }
  if (key === 'http') {
    return store.httpTts.map((h) => ({
      uid: `http::${h.id}::${h.name}`,
      engine: 'http' as const,
      httpTtsId: h.id,
      voiceId: h.name,
      name: h.name,
      subtitle: h.url.slice(0, 64),
      gender: 'unknown' as const,
      styles: [],
      searchHaystack: `${h.name} ${h.url}`.toLowerCase(),
    }));
  }
  // system
  const sysList: VoiceCandidate[] = [
    {
      uid: 'system::::',
      engine: 'system',
      voiceId: '',
      name: '系统默认中文语音',
      subtitle: '自动使用 Windows 默认语音包（完全离线）',
      gender: 'unknown',
      styles: [],
      searchHaystack: '系统默认中文语音 system default offline 离线',
    },
    ...systemVoices.value.map((sv) => ({
      uid: `system::::${sv.name}`,
      engine: 'system' as const,
      voiceId: sv.name,
      name: sv.name,
      subtitle: `${sv.lang}${sv.localService ? ' · 离线' : ''}`,
      gender: normalizeGender('', sv.name),
      styles: [],
      searchHaystack: `${sv.name} ${sv.lang}`.toLowerCase(),
    })),
  ];
  return sysList;
});

const activeTabHasGender = computed(() =>
  activeVoices.value.some((v) => v.gender === 'male' || v.gender === 'female'),
);

const filteredVoices = computed(() => {
  const q = voiceQuery.value.trim().toLowerCase();
  return activeVoices.value.filter((v) => {
    if (genderFilter.value !== 'all' && v.gender !== genderFilter.value) return false;
    if (!q) return true;
    return v.searchHaystack.includes(q);
  });
});

const selectedDraftItem = computed(
  () => activeVoices.value.find((v) => v.uid === draftSelectionUid.value) || null,
);

const draftStyleLabel = computed(() => {
  if (!draftStyleId.value) return '默认 / 自动';
  const st = selectedDraftItem.value?.styles.find((s) => s.id === draftStyleId.value);
  return st ? st.name : draftStyleId.value;
});

function getBinding(
  targetType: BookTtsVoiceBinding['targetType'],
  targetKey: string,
): BookTtsVoiceBinding | undefined {
  return props.bindings.find((b) => b.targetType === targetType && b.targetKey === targetKey);
}

function bindingToUid(b: BookTtsVoiceBinding): string {
  if (b.engine === 'script') return `script::${b.scriptEngineId || ''}::${b.voiceId}`;
  if (b.engine === 'http') return `http::${b.httpTtsId || ''}::${b.voiceId}`;
  if (b.engine === 'system') return `system::::${b.voiceId || ''}`;
  return `${b.engine}::::${b.voiceId}`;
}

function describeBinding(
  targetType: BookTtsVoiceBinding['targetType'],
  targetKey: string,
): BindingDisplay | null {
  const b = getBinding(targetType, targetKey);
  if (!b) return null;
  if (b.engine === 'script') {
    const eng = store.ttsScriptEngines.find((e) => e.id === b.scriptEngineId);
    const v = eng?.voices?.find((x) => x.id === b.voiceId);
    const st = b.styleId ? v?.styles?.find((s) => s.id === b.styleId) : undefined;
    const styleSuffix = st ? ` · ${st.name}` : b.styleId ? ` · ${b.styleId}` : '';
    return {
      engineShort: eng ? eng.name : 'V2',
      badgeClass: 'v2',
      voiceText: `${v ? v.name : b.voiceId}${styleSuffix}`,
    };
  }
  if (b.engine === 'edge') {
    const v = store.builtinTtsVoices.find((x) => x.id === b.voiceId);
    return {
      engineShort: 'Edge',
      badgeClass: 'edge',
      voiceText: v ? v.name : b.voiceId,
    };
  }
  if (b.engine === 'openai') {
    return {
      engineShort: 'OpenAI',
      badgeClass: 'ai',
      voiceText: b.voiceId || 'alloy',
    };
  }
  if (b.engine === 'http') {
    const h = store.httpTts.find((x) => x.id === b.httpTtsId);
    return {
      engineShort: 'HTTP',
      badgeClass: 'http',
      voiceText: h?.name || b.voiceId || 'HTTP TTS',
    };
  }
  return {
    engineShort: '系统',
    badgeClass: 'sys',
    voiceText: b.voiceId || '系统默认中文语音',
  };
}

function openPickerFor(slot: RoleSlot) {
  stopPreview();
  pickingSlot.value = slot;
  voiceQuery.value = '';
  // 按槽位语义预设筛选（仅默认男/女对白池预选对应性别，用户随时可点「全部」切换）
  genderFilter.value =
    slot.targetType === 'dialogue_male'
      ? 'male'
      : slot.targetType === 'dialogue_female'
        ? 'female'
        : 'all';

  const existing = getBinding(slot.targetType, slot.targetKey);
  if (existing) {
    if (existing.engine === 'script' && existing.scriptEngineId) {
      const tabKey = `script:${existing.scriptEngineId}`;
      activeEngineTabKey.value = engineTabs.value.some((t) => t.key === tabKey)
        ? tabKey
        : engineTabs.value[0]?.key || 'edge';
    } else if (engineTabs.value.some((t) => t.key === existing.engine)) {
      activeEngineTabKey.value = existing.engine;
    } else {
      activeEngineTabKey.value = 'edge';
    }
    draftSelectionUid.value = bindingToUid(existing);
    draftStyleId.value = existing.styleId || '';
    // 如果已绑定音色是未知性别或和预选性别不一致，重置为全部，确保当前已选音色立即可见
    genderFilter.value = 'all';
  } else {
    // 默认优先定位到用户当前正在使用的引擎
    if (
      store.settings.ttsEngine === 'script' &&
      store.settings.ttsScriptEngineId &&
      engineTabs.value.some((t) => t.key === `script:${store.settings.ttsScriptEngineId}`)
    ) {
      activeEngineTabKey.value = `script:${store.settings.ttsScriptEngineId}`;
    } else if (engineTabs.value.some((t) => t.key === store.settings.ttsEngine)) {
      activeEngineTabKey.value = store.settings.ttsEngine;
    } else {
      activeEngineTabKey.value = engineTabs.value[0]?.key || 'edge';
    }
    draftSelectionUid.value = '';
    draftStyleId.value = '';
  }

  nextTick(() => {
    searchInputRef.value?.focus();
  });
}

function selectEngineTab(key: string) {
  activeEngineTabKey.value = key;
  voiceQuery.value = '';
  if (!activeTabHasGender.value) genderFilter.value = 'all';
}

function isDraftSelected(item: VoiceCandidate): boolean {
  return draftSelectionUid.value === item.uid;
}

function pickDraftVoice(item: VoiceCandidate) {
  if (draftSelectionUid.value !== item.uid) {
    draftSelectionUid.value = item.uid;
    draftStyleId.value = '';
  }
}

function pickAndCommitVoice(item: VoiceCandidate) {
  pickDraftVoice(item);
  commitDraftSelection();
}

function commitDraftSelection() {
  if (!pickingSlot.value || !selectedDraftItem.value) return;
  const item = selectedDraftItem.value;
  stopPreview();
  emit('save-binding', {
    targetType: pickingSlot.value.targetType,
    targetKey: pickingSlot.value.targetKey,
    engine: item.engine,
    scriptEngineId: item.scriptEngineId,
    httpTtsId: item.httpTtsId,
    voiceId: item.voiceId,
    styleId: draftStyleId.value || undefined,
  });
  pickingSlot.value = null;
}

function cancelPicker() {
  stopPreview();
  pickingSlot.value = null;
}

function clearAndReturn() {
  if (!pickingSlot.value) return;
  clearSlotBinding(pickingSlot.value);
  stopPreview();
  pickingSlot.value = null;
}

function clearSlotBinding(slot: RoleSlot) {
  const existing = getBinding(slot.targetType, slot.targetKey);
  if (existing) emit('delete-binding', existing.id);
}

function removeOrClearCharacter(slot: RoleSlot) {
  const existing = getBinding(slot.targetType, slot.targetKey);
  if (existing) {
    emit('delete-binding', existing.id);
  }
  manualCharacters.value = manualCharacters.value.filter((x) => x !== slot.targetKey);
}

function toggleAddRole() {
  addRoleOpen.value = !addRoleOpen.value;
  if (addRoleOpen.value) {
    nextTick(() => newRoleInputRef.value?.focus());
  }
}

function onAddRoleEnter(ev: KeyboardEvent) {
  if (ev.isComposing) return;
  confirmAddRole();
}

function confirmAddRole() {
  const name = newRoleName.value.trim();
  if (!name) return;
  if (!manualCharacters.value.includes(name)) {
    manualCharacters.value = [...manualCharacters.value, name];
  }
  newRoleName.value = '';
  addRoleOpen.value = false;
  openPickerFor({ targetType: 'character', targetKey: name, label: name });
}

async function refreshScriptEngineVoices(engineId: string) {
  refreshingEngineId.value = engineId;
  try {
    const list = await window.legado.fetchTtsScriptVoices(engineId, true);
    store.ttsScriptEngines = await window.legado.getTtsScriptEngines();
    store.toast(`已刷新 ${list.length} 个发音人`, 'success');
  } catch (e) {
    store.toast(`刷新发音人失败：${cleanIpcErrorMessage(e)}`, 'error', 4000);
  } finally {
    refreshingEngineId.value = null;
  }
}

function stopPreview() {
  if (previewAudio) {
    previewAudio.pause();
    previewAudio.src = '';
    previewAudio = null;
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  previewAudioPlaying.value = false;
  playingUid.value = null;
}

async function runVoicePreview(
  uid: string,
  opts: {
    engine: TtsEngineKind;
    voiceId: string;
    scriptEngineId?: string;
    httpTtsId?: number;
    styleId?: string;
    sampleText?: string;
  },
) {
  if (playingUid.value === uid && previewAudioPlaying.value) {
    stopPreview();
    return;
  }
  stopPreview();
  const sampleText = opts.sampleText || DEFAULT_TTS_PREVIEW_TEXT;

  if (opts.engine === 'system') {
    if (!('speechSynthesis' in window)) {
      store.toast('当前环境不支持系统语音', 'error');
      return;
    }
    const utt = new SpeechSynthesisUtterance(sampleText);
    utt.lang = 'zh-CN';
    utt.rate = store.settings.ttsRate;
    const found = systemVoices.value.find((v) => v.name === opts.voiceId);
    if (found) utt.voice = found;
    playingUid.value = uid;
    previewAudioPlaying.value = true;
    utt.onend = () => {
      previewAudioPlaying.value = false;
      playingUid.value = null;
    };
    window.speechSynthesis.speak(utt);
    return;
  }

  previewingUid.value = uid;
  try {
    const res = await window.legado.synthesizeTts({
      text: sampleText,
      engine: opts.engine,
      voiceId: opts.voiceId,
      rate: store.settings.ttsRate,
      volume: store.settings.ttsVolume,
      httpTtsId: opts.httpTtsId,
      scriptEngineId: opts.scriptEngineId,
      styleId: opts.styleId,
      model: opts.engine === 'openai' ? store.settings.ttsOpenAiModel || 'tts-1' : undefined,
      skipCache: true,
    });
    const el = new Audio(`data:${res.mimeType || 'audio/mpeg'};base64,${res.audioBase64}`);
    el.volume = Math.max(0, Math.min(1, store.settings.ttsVolume));
    previewAudio = el;
    playingUid.value = uid;
    previewAudioPlaying.value = true;
    el.onended = () => {
      previewAudioPlaying.value = false;
      playingUid.value = null;
    };
    el.onerror = () => {
      previewAudioPlaying.value = false;
      playingUid.value = null;
      store.toast('试听音频解码失败', 'error');
    };
    await el.play();
  } catch (e) {
    store.toast(`试听失败：${cleanIpcErrorMessage(e)}`, 'error', 4200);
  } finally {
    previewingUid.value = null;
  }
}

function previewCandidate(item: VoiceCandidate) {
  const styleId = draftSelectionUid.value === item.uid ? draftStyleId.value : undefined;
  void runVoicePreview(item.uid, {
    engine: item.engine,
    voiceId: item.voiceId,
    scriptEngineId: item.scriptEngineId,
    httpTtsId: item.httpTtsId,
    styleId: styleId || undefined,
    sampleText: item.sampleText,
  });
}

function previewExistingBinding(b: BookTtsVoiceBinding) {
  void runVoicePreview(`bind_${b.id}`, {
    engine: b.engine,
    voiceId: b.voiceId,
    scriptEngineId: b.scriptEngineId,
    httpTtsId: b.httpTtsId,
    styleId: b.styleId,
  });
}

function onDialogOpenChange(val: boolean) {
  if (!val) stopPreview();
  emit('update:open', val);
}

function closeDialog() {
  stopPreview();
  emit('update:open', false);
}

onBeforeUnmount(stopPreview);
</script>

<style scoped>
.rc-body,
.vp-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rc-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.rc-top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.rc-switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
}

.rc-add-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.55);
}

.rc-tip {
  margin: 0;
  font-size: 12px;
  color: var(--lc-text-secondary);
  line-height: 1.5;
}

.rc-group-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--lc-text-secondary);
  padding: 4px 2px 0;
}

.rc-slot-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rc-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 12px;
  border-radius: 12px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.56);
}

.rc-info {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-shrink: 0;
}

.rc-name {
  font-size: 13.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 150px;
}

.rc-ctrl {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  min-width: 0;
  justify-content: flex-end;
}

.rc-picker-trigger {
  flex: 1;
  max-width: 340px;
  min-width: 180px;
  height: 36px;
  padding: 0 10px;
  border-radius: var(--lc-radius-action);
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.8);
  color: var(--lc-text);
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.rc-picker-trigger:hover {
  border-color: var(--lc-accent);
  background: rgba(var(--lc-surface-rgb), 0.96);
}

.rc-picker-trigger.bound {
  border-color: color-mix(in srgb, var(--lc-accent) 42%, var(--lc-border));
}

.rc-trigger-text {
  flex: 1;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.rc-trigger-placeholder {
  flex: 1;
  text-align: left;
  color: var(--lc-text-muted);
}

.rc-trigger-chevron {
  color: var(--lc-text-muted);
  flex-shrink: 0;
}

.rc-mini-btn {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
}

.rc-mini-btn.danger:hover {
  color: var(--lc-danger);
  background: color-mix(in srgb, var(--lc-danger) 14%, transparent);
}

.rc-empty-chars {
  font-size: 12.5px;
  color: var(--lc-text-muted);
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px dashed var(--lc-border);
  text-align: center;
}

/* ==================== 两段式音色选择器样式 ==================== */

.vp-top-bar {
  display: flex;
  align-items: center;
  gap: 10px;
}

.vp-slot-hint {
  font-size: 12.5px;
  color: var(--lc-text-secondary);
  margin-right: auto;
}

.vp-engine-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.vp-eng-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 10px;
  border-radius: 10px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.58);
  color: var(--lc-text);
  font-size: 12.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: all 0.14s ease;
}

.vp-eng-tab:hover {
  border-color: color-mix(in srgb, var(--lc-accent) 55%, var(--lc-border));
  background: rgba(var(--lc-surface-rgb), 0.9);
}

.vp-eng-tab.active {
  border-color: var(--lc-accent);
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
  font-weight: 600;
}

.vp-eng-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
  letter-spacing: 0.3px;
  flex-shrink: 0;
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vp-eng-badge.edge {
  background: rgba(10, 132, 255, 0.16);
  color: #0a84ff;
}

.vp-eng-badge.v2 {
  background: rgba(239, 68, 68, 0.16);
  color: #ef4444;
}

.vp-eng-badge.ai {
  background: rgba(168, 85, 247, 0.18);
  color: #a855f7;
}

.vp-eng-badge.http {
  background: rgba(245, 158, 11, 0.18);
  color: #d97706;
}

.vp-eng-badge.sys {
  background: rgba(120, 120, 128, 0.18);
  color: var(--lc-text-secondary);
}

.vp-eng-count {
  font-size: 11px;
  color: var(--lc-text-muted);
}

.vp-eng-tab.active .vp-eng-count {
  color: var(--lc-accent);
}

.vp-filter-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.vp-search-box {
  position: relative;
  flex: 1;
  min-width: 210px;
}

.vp-search-ico {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--lc-text-muted);
  pointer-events: none;
}

.vp-search-input {
  padding-left: 30px;
  height: 34px;
}

.vp-gender-chips {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.vp-g-chip {
  height: 28px;
  padding: 0 10px;
  font-size: 12px;
}

.vp-meta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--lc-text-secondary);
  min-height: 24px;
}

.vp-voice-list {
  max-height: 256px;
  min-height: 136px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-right: 4px;
}

.vp-voice-list.has-styles {
  max-height: 176px;
}

.vp-empty {
  padding: 30px 16px;
}

.vp-voice-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 11px;
  border-radius: 10px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.56);
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}

.vp-voice-item:hover {
  background: var(--lc-accent-soft);
  border-color: color-mix(in srgb, var(--lc-accent) 45%, var(--lc-border));
}

.vp-voice-item.selected {
  border-color: var(--lc-accent);
  background: var(--lc-accent-soft);
}

.vp-voice-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.vp-voice-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.vp-voice-name {
  font-size: 13.5px;
  color: var(--lc-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vp-gender-tag {
  font-size: 10.5px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 5px;
  flex-shrink: 0;
}

.vp-gender-tag.male {
  background: rgba(59, 130, 246, 0.16);
  color: #3b82f6;
}

.vp-gender-tag.female {
  background: rgba(236, 72, 153, 0.16);
  color: #ec4899;
}

.vp-style-cnt {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(128, 128, 128, 0.14);
  color: var(--lc-text-secondary);
  flex-shrink: 0;
}

.vp-voice-sub {
  font-size: 11.5px;
  color: var(--lc-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vp-voice-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.vp-preview-btn {
  height: 26px;
  padding: 0 8px;
  font-size: 11.5px;
}

.vp-check-slot {
  width: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.vp-check-icon {
  color: var(--lc-accent);
}

.vp-styles-box {
  padding: 9px 11px;
  border-radius: 10px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.5);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.vp-styles-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--lc-text-secondary);
}

.vp-styles-cur {
  color: var(--lc-accent);
}

.vp-styles-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  max-height: 82px;
  overflow-y: auto;
}

.vp-st-chip {
  height: 26px;
  padding: 0 9px;
  font-size: 11.5px;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
