<template>
  <div class="hub-page">
    <div class="sub-header lc-surface">
      <div class="sh-left">
        <button class="lc-icon-btn" @click="store.closeSubPage()">
          <ArrowLeft :size="18" />
        </button>
        <h2>{{ pageTitle }}</h2>
      </div>
    </div>

    <div class="hub-body lc-scroll">
      <!-- ==================== 1. 替换净化规则 ==================== -->
      <section v-if="store.subPage === 'replace'" class="hub-card lc-surface">
        <div class="row-head">
          <h3>替换净化规则 ({{ store.replaceRules.length }})</h3>
          <button class="lc-btn sm primary" @click="addReplaceRule">新增规则</button>
        </div>
        <div v-for="r in store.replaceRules" :key="r.id" class="item-row">
          <input type="checkbox" :checked="r.isEnabled" @change="toggleReplace(r)" />
          <div class="ir-main">
            <strong>{{ r.name }}</strong>
            <div class="ir-sub">匹配：<code>{{ r.pattern }}</code> → <code>{{ r.replacement || '(删除)' }}</code></div>
          </div>
          <button class="lc-btn sm danger" @click="deleteReplace(r.id)">删除</button>
        </div>
        <div v-if="store.replaceRules.length === 0" class="lc-empty" style="padding: 24px">
          暂无净化规则；可手动新增，或在阅读页点击「AI 净化」自动生成精确替换规则
        </div>
      </section>

      <!-- ==================== 2. 高亮规则（含 11 条阅读 Max/NG 预设） ==================== -->
      <section v-else-if="store.subPage === 'highlights'" class="hub-card lc-surface">
        <div class="row-head">
          <h3>正文高亮规则 ({{ store.highlightRules.length }})</h3>
          <div class="chip-row">
            <button class="lc-btn sm" @click="importPresetHighlights">一键导入 11 条预设规则</button>
            <button class="lc-btn sm primary" @click="addHighlightRule">新增高亮</button>
          </div>
        </div>
        <div v-for="h in store.highlightRules" :key="h.id" class="item-row">
          <input type="checkbox" :checked="h.enabled" @change="toggleHighlight(h)" />
          <div class="ir-main">
            <strong :style="{ color: h.textColor || 'var(--lc-accent)' }">{{ h.name }}</strong>
            <div class="ir-sub">规则：<code>{{ h.pattern }}</code></div>
          </div>
          <button class="lc-btn sm danger" @click="deleteHighlight(h.id)">删除</button>
        </div>
      </section>

      <!-- ==================== 2.5 离线缓存管理中心 ==================== -->
      <section v-else-if="store.subPage === 'cache'" class="hub-card lc-surface">
        <div class="row-head">
          <h3>离线缓存管理（正文 / 评论快照 / TTS 音频）</h3>
          <button class="lc-btn sm" @click="loadCacheStats">刷新统计</button>
        </div>
        <div v-if="cacheStats.length === 0" class="lc-empty" style="padding: 24px">
          书架暂无书籍可管理缓存
        </div>
        <div v-for="item in cacheStats" :key="item.bookUrl" class="item-row">
          <div class="ir-main">
            <strong>{{ item.bookName }}</strong>
            <div class="ir-sub">
              正文已缓存 {{ item.cachedChapters }} / {{ item.totalChapters || '?' }} 章 ·
              评论快照 {{ item.reviewSnapshots }} 份 ·
              TTS 音频 {{ item.ttsAudioFiles }} 段 ({{ Math.round(item.ttsSizeBytes / 1024) }} KB)
            </div>
          </div>
          <div class="chip-row">
            <button class="lc-btn sm" @click="batchCacheText(item.bookUrl)">缓存50章</button>
            <button class="lc-btn sm" @click="batchCacheReviews(item.bookUrl)">缓存段评</button>
            <button class="lc-btn sm" @click="batchCacheTts(item.bookUrl)">缓存TTS</button>
            <button class="lc-btn sm danger" @click="clearCacheForBook(item.bookUrl)">清空</button>
          </div>
        </div>
      </section>

      <!-- ==================== 3. 听书 TTS 引擎与 V2 脚本 / HTTP TTS ==================== -->
      <section v-else-if="store.subPage === 'tts'" class="hub-stack">
        <div class="hub-card lc-surface">
          <div class="row-head">
            <h3>默认听书引擎与音色</h3>
            <button class="lc-btn sm primary" @click="openTtsEngineDialog(null)">
              打开引擎管理 / V2 脚本 / 试听
            </button>
          </div>
          <div class="form-grid">
            <label>
              <span>朗读引擎</span>
              <select
                :value="store.settings.ttsEngine"
                class="lc-select"
                @change="store.saveSettings({ ttsEngine: ($event.target as HTMLSelectElement).value as TtsEngineKind })"
              >
                <option value="edge">Edge 神经语音（官方直连）</option>
                <option value="script">V2 脚本朗读引擎</option>
                <option value="http">自定义 HTTP TTS</option>
                <option value="openai">OpenAI 兼容 TTS</option>
                <option value="system">Windows 系统语音（离线）</option>
              </select>
            </label>
            <label v-if="store.settings.ttsEngine === 'edge'">
              <span>默认 Edge 发音人</span>
              <select
                :value="store.settings.ttsVoiceId"
                class="lc-select"
                @change="store.saveSettings({ ttsVoiceId: ($event.target as HTMLSelectElement).value })"
              >
                <option v-for="v in store.builtinTtsVoices" :key="v.id" :value="v.id">
                  {{ v.name }}
                </option>
              </select>
            </label>
            <label v-else-if="store.settings.ttsEngine === 'script'">
              <span>当前 V2 脚本引擎</span>
              <select
                :value="store.settings.ttsScriptEngineId || ''"
                class="lc-select"
                @change="store.saveSettings({ ttsScriptEngineId: ($event.target as HTMLSelectElement).value })"
              >
                <option value="">请选择 V2 脚本引擎</option>
                <option v-for="eng in store.ttsScriptEngines" :key="eng.id" :value="eng.id">
                  {{ eng.name }}{{ eng.enabled ? '' : '（未启用）' }}
                </option>
              </select>
            </label>
            <label>
              <span>语速 ({{ store.settings.ttsRate.toFixed(1) }}x)</span>
              <input
                type="range"
                min="0.5"
                max="5.0"
                step="0.1"
                :value="store.settings.ttsRate"
                @input="store.saveSettings({ ttsRate: Number(($event.target as HTMLInputElement).value) })"
              />
            </label>
            <label class="inline-check">
              <input
                type="checkbox"
                :checked="store.settings.ttsMultiRoleEnabled"
                @change="store.saveSettings({ ttsMultiRoleEnabled: ($event.target as HTMLInputElement).checked })"
              />
              <span>开启 AI 多角色分镜朗读（自动区分旁白 / 男女对白切换音色）</span>
            </label>
            <label class="inline-check">
              <input
                type="checkbox"
                :checked="store.settings.ttsDiskCacheEnabled"
                @change="store.saveSettings({ ttsDiskCacheEnabled: ($event.target as HTMLInputElement).checked })"
              />
              <span>开启 TTS 音频本地磁盘缓存（已朗读或预缓存段落离线秒播）</span>
            </label>
            <label class="inline-check">
              <input
                type="checkbox"
                :checked="store.settings.ttsFallbackToSystem"
                @change="store.saveSettings({ ttsFallbackToSystem: ($event.target as HTMLInputElement).checked })"
              />
              <span>在线合成失败时自动降级 Windows 系统语音（默认关闭，失败直接弹窗报错）</span>
            </label>
          </div>
        </div>

        <div class="hub-card lc-surface">
          <div class="row-head">
            <h3>V2 脚本朗读引擎 ({{ store.ttsScriptEngines.length }})</h3>
            <button class="lc-btn sm primary" @click="openTtsEngineDialog(null)">
              配置 / 导入 V2 脚本
            </button>
          </div>
          <div v-for="eng in store.ttsScriptEngines" :key="eng.id" class="item-row">
            <div class="ir-main">
              <strong>
                {{ eng.name }}
                <span class="lc-badge">{{ eng.enabled ? 'V2 · 已启用' : 'V2 · 未启用' }}</span>
              </strong>
              <div class="ir-sub">{{ eng.description || eng.url }}</div>
            </div>
            <button class="lc-btn sm" @click="openTtsEngineDialog(eng.id)">配置</button>
          </div>
        </div>

        <SpeakEngineDialog
          v-model:open="ttsEngineDialogOpen"
          :current-selection="globalTtsSelection"
          :initial-config-engine-id="ttsConfigEngineId"
          @applied="() => store.toast('全局朗读引擎配置已更新', 'success')"
        />

        <div class="hub-card lc-surface">
          <div class="row-head">
            <h3>自定义 HTTP TTS 接口 ({{ store.httpTts.length }})</h3>
            <button class="lc-btn sm primary" @click="addHttpTts">新增 HTTP TTS</button>
          </div>
          <div v-for="t in store.httpTts" :key="t.id" class="item-row">
            <div class="ir-main">
              <strong>{{ t.name }}</strong>
              <div class="ir-sub">{{ t.url }}</div>
            </div>
            <button
              class="lc-btn sm"
              :class="{ primary: store.settings.ttsHttpId === t.id }"
              @click="store.saveSettings({ ttsEngine: 'http', ttsHttpId: t.id })"
            >
              使用
            </button>
            <button class="lc-btn sm danger" @click="deleteHttpTtsItem(t.id)">删除</button>
          </div>
        </div>
      </section>

      <!-- ==================== 4. 主题与液态玻璃调校 ==================== -->
      <section v-else-if="store.subPage === 'theme'" class="hub-stack">
        <div class="hub-card lc-surface">
          <h3>外观模式与主题色（对齐阅读C ThemeStore）</h3>
          <div class="chip-row">
            <button
              v-for="m in THEME_MODES"
              :key="m.id"
              class="lc-chip"
              :class="{ active: store.settings.themeMode === m.id }"
              @click="store.saveSettings({ themeMode: m.id })"
            >
              {{ m.label }}
            </button>
          </div>
          <div class="form-grid" style="margin-top: 12px">
            <label>
              <span>强调色（Accent）</span>
              <input
                type="color"
                :value="store.settings.accentColor"
                style="height: 36px; width: 90px"
                @input="store.saveSettings({ accentColor: ($event.target as HTMLInputElement).value })"
              />
            </label>
            <label>
              <span>玻璃材质模式（bottomBarEffectMode）</span>
              <select
                :value="store.settings.bottomBarEffectMode"
                class="lc-select"
                @change="store.saveSettings({ bottomBarEffectMode: ($event.target as HTMLSelectElement).value as GlassEffectMode })"
              >
                <option value="glass">液态玻璃（Liquid Glass · 阅读C 默认）</option>
                <option value="frosted">高模糊磨砂玻璃（Frosted）</option>
                <option value="solid">纯色不透明（Solid）</option>
              </select>
            </label>
            <label>
              <span>全局界面透明度 uiLayoutAlpha ({{ store.settings.uiLayoutAlpha }}%)</span>
              <input
                type="range"
                min="0"
                max="70"
                :value="store.settings.uiLayoutAlpha"
                @input="store.saveSettings({ uiLayoutAlpha: Number(($event.target as HTMLInputElement).value) })"
              />
            </label>
            <label>
              <span>弹窗模糊度 dialogBlur ({{ store.settings.dialogBlur }}%)</span>
              <input
                type="range"
                min="0"
                max="100"
                :value="store.settings.dialogBlur"
                @input="store.saveSettings({ dialogBlur: Number(($event.target as HTMLInputElement).value) })"
              />
            </label>
            <label>
              <span>圆角缩放 uiCornerScale ({{ store.settings.uiCornerScale.toFixed(1) }}x)</span>
              <input
                type="range"
                min="0.4"
                max="1.8"
                step="0.1"
                :value="store.settings.uiCornerScale"
                @input="store.saveSettings({ uiCornerScale: Number(($event.target as HTMLInputElement).value) })"
              />
            </label>
          </div>
        </div>

        <div class="hub-card lc-surface">
          <h3>官方壁纸与自定义背景</h3>
          <div class="chip-row">
            <button class="lc-chip" :class="{ active: store.settings.dayWallpaper === 'builtin:dream' }" @click="store.saveSettings({ dayWallpaper: 'builtin:dream' })">
              梦幻多彩光晕（阅读C 官方）
            </button>
            <button class="lc-chip" :class="{ active: store.settings.dayWallpaper === 'builtin:day' }" @click="store.saveSettings({ dayWallpaper: 'builtin:day' })">
              日间柔光壁纸
            </button>
            <button class="lc-chip" :class="{ active: store.settings.dayWallpaper === '' }" @click="store.saveSettings({ dayWallpaper: '' })">
              无日间壁纸
            </button>
            <button class="lc-btn sm" @click="pickCustomWallpaper('day')">自选日间壁纸</button>
            <button class="lc-btn sm" @click="pickCustomWallpaper('night')">自选夜间壁纸</button>
          </div>
        </div>
      </section>

      <!-- ==================== 5. 备份与恢复（1:1 对齐原版阅读C pref_config_backup.xml） ==================== -->
      <section v-else-if="store.subPage === 'backup'" class="hub-stack">
        <!-- 分组一：WebDAV 设置 -->
        <div class="hub-card lc-surface">
          <h3>WebDAV 设置</h3>
          <div class="form-grid">
            <label>
              <span>WebDAV 服务器地址</span>
              <input v-model="wdUrl" class="lc-input" placeholder="https://dav.jianguoyun.com/dav/" @blur="saveWebDavSilent" />
            </label>
            <label>
              <span>WebDAV 账号</span>
              <input v-model="wdUser" class="lc-input" placeholder="邮箱 / 用户名" @blur="saveWebDavSilent" />
            </label>
            <label>
              <span>WebDAV 密码</span>
              <input v-model="wdPass" type="password" class="lc-input" placeholder="应用专用密码" @blur="saveWebDavSilent" />
            </label>
            <label>
              <span>WebDAV 子目录</span>
              <input v-model="wdSub" class="lc-input" placeholder="legado" @blur="saveWebDavSilent" />
            </label>
          </div>
          <div class="pref-switch-row" style="margin-top: 12px">
            <label class="inline-check">
              <input
                type="checkbox"
                :checked="store.settings.autoSyncProgress"
                @change="store.saveSettings({ autoSyncProgress: ($event.target as HTMLInputElement).checked })"
              />
              <span>同步阅读进度（与手机端阅读C 共用 bookProgress 目录）</span>
            </label>
            <button class="lc-btn sm" @click="saveWebDav">保存 WebDAV 配置</button>
          </div>
        </div>

        <!-- 分组二：备份与恢复（完全对齐原版「备份 / 恢复」双入口） -->
        <div class="hub-card lc-surface">
          <h3>备份与恢复</h3>
          <div class="backup-action-list">
            <button class="pref-action-row" :disabled="wdBusy" @click="uploadWebDav">
              <div class="par-text">
                <strong>备份（WebDAV 云端备份）</strong>
                <span>将书架、书源、分组、合集、替换规则、书签等打包上传至 WebDAV</span>
              </div>
              <span class="lc-btn sm primary">{{ wdBusy ? '处理中...' : '立即备份' }}</span>
            </button>

            <button class="pref-action-row" :disabled="wdBusy" @click="openWebDavRestoreDialog">
              <div class="par-text">
                <strong>恢复（从 WebDAV 恢复）</strong>
                <span>读取 WebDAV 云端备份列表（兼容手机端阅读C 备份包），选择任意版本一键恢复</span>
              </div>
              <span class="lc-btn sm primary">{{ wdBusy ? '读取中...' : '从 WebDAV 恢复' }}</span>
            </button>

            <button class="pref-action-row" @click="exportBackup">
              <div class="par-text">
                <strong>导出本地备份</strong>
                <span>导出兼容手机端阅读C 的 backupYYYY-MM-DD.zip 到本机</span>
              </div>
              <span class="lc-btn sm">导出 ZIP</span>
            </button>

            <button class="pref-action-row" @click="importBackup">
              <div class="par-text">
                <strong>从本地备份恢复</strong>
                <span>选择本机已有阅读C / 阅读 3.0 备份 ZIP 恢复全部数据</span>
              </div>
              <span class="lc-btn sm">选择文件恢复</span>
            </button>
          </div>
        </div>

        <!-- 分组三：局域网 Web 服务与手机端迁移 -->
        <div class="hub-card lc-surface">
          <h3>局域网 Web 服务 / 手机端互通</h3>
          <p class="ir-sub">从手机端阅读C Web 服务一键拉取书源与书架：</p>
          <div class="chip-row" style="margin-bottom: 14px">
            <input
              v-model="phoneUrl"
              class="lc-input"
              style="max-width: 340px"
              placeholder="http://192.168.1.10:1122"
            />
            <button class="lc-btn primary" @click="syncFromPhone">拉取手机端数据</button>
          </div>

          <p class="ir-sub">或者在 Windows 端启动 Web 服务，供手机端反向同步：</p>
          <div class="chip-row" style="margin-bottom: 10px">
            <input v-model.number="webPort" type="number" class="lc-input" style="width: 110px" placeholder="1122" />
            <button
              class="lc-btn"
              :class="{ primary: !webStatus.running, danger: webStatus.running }"
              @click="toggleWebServer"
            >
              {{ webStatus.running ? '停止 Web 服务' : '启动 Web 服务' }}
            </button>
            <label class="inline-check">
              <input
                type="checkbox"
                :checked="store.settings.webServerAutoStart"
                @change="store.saveSettings({ webServerAutoStart: ($event.target as HTMLInputElement).checked })"
              />
              <span>随软件启动自动开启</span>
            </label>
          </div>
          <div v-if="webStatus.running" class="upd-status-box">
            <div><strong>服务运行中</strong>，手机端可用以下地址连接：</div>
            <div v-for="u in webStatus.urls" :key="u"><code>{{ u }}</code></div>
          </div>
        </div>

        <!-- WebDAV 恢复选择弹窗（1:1 复刻阅读C 点击「恢复」后的备份文件选择器） -->
        <GlassDialog v-model:open="wdRestoreDialogOpen" title="从 WebDAV 恢复备份" width="520px">
          <div v-if="wdBusy" class="lc-empty" style="padding: 28px">正在拉取 WebDAV 云端备份列表...</div>
          <div v-else-if="wdError" class="lc-empty" style="padding: 20px; color: var(--lc-danger)">
            <div>{{ wdError }}</div>
          </div>
          <div v-else-if="wdFiles.length === 0" class="lc-empty" style="padding: 24px">
            云端目录（{{ wdSub || 'legado' }}）下未找到 `.zip` 备份文件，请先检查子目录名或执行一次备份
          </div>
          <div v-else class="wd-list">
            <div v-for="f in wdFiles" :key="f" class="item-row">
              <span class="ir-main"><strong>{{ f }}</strong></span>
              <button class="lc-btn sm primary" :disabled="wdBusy" @click="restoreWebDav(f)">
                恢复此备份
              </button>
            </div>
          </div>
          <template #footer>
            <button class="lc-btn" @click="importBackup">改用本地文件恢复</button>
            <button class="lc-btn" @click="wdRestoreDialogOpen = false">关闭</button>
          </template>
        </GlassDialog>
      </section>

      <!-- ==================== 6. 软件内自动更新 ==================== -->
      <section v-else-if="store.subPage === 'updater'" class="hub-card lc-surface">
        <h3>软件内自动更新（GitHub Releases · wio-ki/legadoC-win）</h3>
        <div class="upd-status-box">
          <div>当前版本：<strong>v{{ store.updateState.currentVersion }}</strong></div>
          <div>
            更新状态：
            <strong style="color: var(--lc-accent)">{{ updateStatusText }}</strong>
          </div>
          <div v-if="store.updateState.error" style="color: var(--lc-danger); font-size: 12.5px">
            {{ store.updateState.error }}
          </div>
          <div v-if="store.updateState.status === 'downloading'" class="upd-progress">
            <div class="upd-fill" :style="{ width: `${store.updateState.percent || 0}%` }" />
          </div>
          <div v-if="parsedReleaseNotes.length > 0" class="upd-notes">
            <template v-for="(blk, idx) in parsedReleaseNotes" :key="idx">
              <div v-if="blk.kind === 'h2'" class="upd-note-h2">{{ blk.text }}</div>
              <div v-else-if="blk.kind === 'h3'" class="upd-note-h3">{{ blk.text }}</div>
              <div v-else-if="blk.kind === 'li'" class="upd-note-li">
                <span class="upd-note-dot">•</span>
                <span>
                  <strong v-if="blk.lead">{{ blk.lead }}</strong>{{ blk.text }}
                </span>
              </div>
              <div v-else class="upd-note-p">{{ blk.text }}</div>
            </template>
          </div>
        </div>

        <div class="chip-row" style="margin: 14px 0">
          <button class="lc-btn primary" :disabled="store.updateState.status === 'checking'" @click="checkUpdate">
            检查更新
          </button>
          <button
            v-if="store.updateState.status === 'available'"
            class="lc-btn primary"
            @click="downloadUpdate"
          >
            软件内直接下载 v{{ store.updateState.latestVersion }}
          </button>
          <button
            v-if="store.updateState.status === 'downloaded'"
            class="lc-btn primary"
            @click="installUpdate"
          >
            立即重启并安装更新
          </button>
          <button class="lc-btn" @click="openRepo">打开 GitHub 仓库</button>
        </div>

        <div class="form-grid">
          <label>
            <span>GitHub 下载加速镜像（留空直连官方 GitHub）</span>
            <input
              v-model="mirrorUrl"
              class="lc-input"
              placeholder="例如 https://ghfast.top"
              @change="store.saveSettings({ updateMirrorUrl: mirrorUrl })"
            />
          </label>
          <label class="inline-check">
            <input
              type="checkbox"
              :checked="store.settings.updateAutoCheck"
              @change="store.saveSettings({ updateAutoCheck: ($event.target as HTMLInputElement).checked })"
            />
            <span>启动软件时自动检查新版本</span>
          </label>
        </div>
      </section>

      <!-- ==================== 7. 运行日志 ==================== -->
      <section v-else-if="store.subPage === 'logs'" class="hub-card lc-surface">
        <div class="row-head">
          <h3>运行日志（最近 {{ logs.length }} 条）</h3>
          <div class="chip-row">
            <button class="lc-btn sm" @click="loadLogs">刷新</button>
            <button class="lc-btn sm danger" @click="clearLogs">清空</button>
          </div>
        </div>
        <pre class="log-pre">{{ formattedLogs }}</pre>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ArrowLeft } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import { PRESET_HIGHLIGHT_RULES } from '../../shared/defaults';
import GlassDialog from '@/components/GlassDialog.vue';
import SpeakEngineDialog, { type EffectiveTtsSelection } from '@/components/reader/SpeakEngineDialog.vue';
import type {
  GlassEffectMode,
  HighlightRule,
  ReplaceRule,
  ThemeMode,
  TtsEngineKind,
} from '../../shared/types';

const store = useAppStore();
const ttsEngineDialogOpen = ref(false);
const ttsConfigEngineId = ref<string | null>(null);

function openTtsEngineDialog(engineId: string | null) {
  ttsConfigEngineId.value = engineId;
  ttsEngineDialogOpen.value = true;
}

const globalTtsSelection = computed<EffectiveTtsSelection>(() => ({
  engine: store.settings.ttsEngine,
  voiceId: store.settings.ttsVoiceId,
  httpTtsId: store.settings.ttsHttpId,
  scriptEngineId: store.settings.ttsScriptEngineId,
  styleId: store.settings.ttsStyleId,
}));

const THEME_MODES: Array<{ id: ThemeMode; label: string }> = [
  { id: 'auto', label: '跟随系统' },
  { id: 'light', label: '日间模式' },
  { id: 'dark', label: '夜间模式' },
  { id: 'eink', label: '墨水屏 E-Ink' },
];

const wdUrl = ref(store.settings.webdavUrl);
const wdSub = ref(store.settings.webdavSubDir || 'legado');
const wdUser = ref(store.settings.webdavUsername);
const wdPass = ref(store.settings.webdavPassword);
const wdFiles = ref<string[]>([]);
const wdRestoreDialogOpen = ref(false);
const wdBusy = ref(false);
const wdError = ref('');
const phoneUrl = ref(store.settings.phoneSyncUrl);
const mirrorUrl = ref(store.settings.updateMirrorUrl);
const webPort = ref(store.settings.webServerPort || 1122);
const webStatus = ref<{ running: boolean; port: number; urls: string[] }>({
  running: false,
  port: 1122,
  urls: [],
});
const cacheStats = ref<
  Array<{
    bookUrl: string;
    bookName: string;
    totalChapters: number;
    cachedChapters: number;
    ttsAudioFiles: number;
    ttsSizeBytes: number;
    reviewSnapshots: number;
  }>
>([]);
const logs = ref<Array<{ time: number; level: string; message: string }>>([]);

const pageTitle = computed(() => {
  const map: Record<string, string> = {
    replace: '替换净化规则',
    highlights: '正文高亮规则',
    cache: '离线缓存管理中心',
    tts: '听书引擎 & 多角色配音',
    theme: '主题与液态玻璃调校',
    backup: '备份恢复 / WebDAV / 手机互通',
    updater: '软件内自动更新',
    logs: '运行日志与诊断',
  };
  return map[store.subPage || ''] || '设置';
});

const updateStatusText = computed(() => {
  const s = store.updateState;
  switch (s.status) {
    case 'checking':
      return '正在检查 GitHub 新版本...';
    case 'available':
      return `发现新版本 v${s.latestVersion}`;
    case 'not-available':
      return '当前已是最新版本';
    case 'downloading':
      return `正在下载 v${s.latestVersion} (${s.percent || 0}%)`;
    case 'downloaded':
      return `v${s.latestVersion} 已下载就绪，可立即重启安装`;
    case 'error':
      return '检查/下载遇到异常';
    default:
      return '就绪';
  }
});

interface ReleaseNoteBlock {
  kind: 'h2' | 'h3' | 'li' | 'p';
  lead?: string;
  text: string;
}

function stripHtmlNotes(raw: string): string {
  let s = raw.replace(/\r\n?/g, '\n');
  if (/<\/?(h[1-6]|ul|ol|li|p|div|br|strong|b|em|code|a)\b/i.test(s)) {
    s = s
      .replace(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi, '\n## $1\n')
      .replace(/<h[3-6][^>]*>([\s\S]*?)<\/h[3-6]>/gi, '\n### $1\n')
      .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
      .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '$1')
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => `\n- ${inner.replace(/<\/?p[^>]*>/gi, ' ').replace(/\s*\n\s*/g, ' ').trim()}`)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|ul|ol)>/gi, '\n')
      .replace(/<[^>]+>/g, '');
  }
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

const parsedReleaseNotes = computed<ReleaseNoteBlock[]>(() => {
  const raw = store.updateState.releaseNotes;
  if (!raw || !raw.trim()) return [];
  const cleaned = stripHtmlNotes(raw);
  const blocks: ReleaseNoteBlock[] = [];
  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('### ')) {
      blocks.push({ kind: 'h3', text: line.slice(4).replace(/\*\*/g, '').trim() });
    } else if (line.startsWith('## ')) {
      blocks.push({ kind: 'h2', text: line.slice(3).replace(/\*\*/g, '').trim() });
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      const body = line.slice(2).trim();
      const boldLead = body.match(/^\*\*(.+?)\*\*([\s\S]*)$/);
      if (boldLead) {
        blocks.push({
          kind: 'li',
          lead: boldLead[1].trim(),
          text: boldLead[2].replace(/\*\*/g, '').replace(/`([^`]+)`/g, '$1'),
        });
      } else {
        blocks.push({
          kind: 'li',
          text: body.replace(/\*\*/g, '').replace(/`([^`]+)`/g, '$1'),
        });
      }
    } else {
      blocks.push({
        kind: 'p',
        text: line.replace(/\*\*/g, '').replace(/`([^`]+)`/g, '$1'),
      });
    }
  }
  return blocks;
});

const formattedLogs = computed(() =>
  logs.value
    .map((l) => `[${new Date(l.time).toLocaleTimeString()}] [${l.level.toUpperCase()}] ${l.message}`)
    .join('\n') || '暂无日志',
);

// Replace rules
async function addReplaceRule() {
  const pattern = window.prompt('输入要匹配替换的文本或正则表达式：');
  if (!pattern) return;
  const replacement = window.prompt('输入替换后的内容（留空则删除匹配项）：') ?? '';
  const rule: ReplaceRule = {
    id: Date.now(),
    name: `净化: ${pattern.slice(0, 14)}`,
    pattern,
    replacement,
    scopeTitle: false,
    scopeContent: true,
    isEnabled: true,
    isRegex: true,
    timeoutMillisecond: 3000,
    order: store.replaceRules.length,
  };
  store.replaceRules = await window.legado.saveReplaceRules([rule]);
}

async function toggleReplace(r: ReplaceRule) {
  store.replaceRules = await window.legado.saveReplaceRules([{ ...r, isEnabled: !r.isEnabled }]);
}

async function deleteReplace(id: number) {
  store.replaceRules = await window.legado.deleteReplaceRule(id);
}

// Highlight rules
async function addHighlightRule() {
  const pattern = window.prompt('输入要高亮的关键词或正则：');
  if (!pattern) return;
  const rule: HighlightRule = {
    id: `hl_${Date.now()}`,
    name: pattern.slice(0, 16),
    pattern,
    isRegex: false,
    textColor: '#D97706',
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    bold: true,
    enabled: true,
  };
  store.highlightRules = await window.legado.saveHighlightRule(rule);
}

async function toggleHighlight(h: HighlightRule) {
  store.highlightRules = await window.legado.saveHighlightRule({ ...h, enabled: !h.enabled });
}

async function deleteHighlight(id: string) {
  store.highlightRules = await window.legado.deleteHighlightRule(id);
}

async function importPresetHighlights() {
  let added = 0;
  for (const preset of PRESET_HIGHLIGHT_RULES) {
    if (!store.highlightRules.some((r) => r.id === preset.id)) {
      store.highlightRules = await window.legado.saveHighlightRule(preset);
      added++;
    }
  }
  store.toast(added > 0 ? `已导入 ${added} 条阅读 NG/Max 经典高亮规则` : '预设高亮规则均已存在', 'success');
}

// Cache Manager
async function loadCacheStats() {
  cacheStats.value = await window.legado.getAllCacheStats();
}

async function batchCacheText(bookUrl: string) {
  store.toast('正在批量缓存后 50 章正文...');
  const book = store.books.find((b) => b.bookUrl === bookUrl);
  const start = book?.durChapterIndex || 0;
  const res = await window.legado.cacheChaptersBatch(bookUrl, start, start + 49);
  await loadCacheStats();
  store.toast(`正文缓存完成：成功 ${res.done} 章，失败 ${res.failed} 章`, 'success');
}

async function batchCacheReviews(bookUrl: string) {
  store.toast('正在批量抓取接下来 10 章段评快照...');
  const book = store.books.find((b) => b.bookUrl === bookUrl);
  const start = book?.durChapterIndex || 0;
  const res = await window.legado.cacheChapterReviews(bookUrl, start, start + 9);
  await loadCacheStats();
  store.toast(`段评缓存完成：处理 ${res.chaptersDone} 章，抓取 ${res.bubblesCached} 个气泡`, 'success');
}

async function batchCacheTts(bookUrl: string) {
  store.toast('正在后台预合成当前章及后续 2 章 TTS 音频...');
  const book = store.books.find((b) => b.bookUrl === bookUrl);
  const start = book?.durChapterIndex || 0;
  const res = await window.legado.cacheChapterTtsAudio(bookUrl, start, start + 2);
  await loadCacheStats();
  store.toast(`TTS 缓存完成：${res.chaptersDone} 章共 ${res.segmentsCached} 段音频`, 'success');
}

async function clearCacheForBook(bookUrl: string) {
  await window.legado.clearBookCache(bookUrl, 'all');
  await loadCacheStats();
  store.toast('已清空该书全部缓存');
}

async function toggleWebServer() {
  try {
    if (webStatus.value.running) {
      webStatus.value = await window.legado.stopWebServer();
      store.toast('本地 Web 服务已停止');
    } else {
      await store.saveSettings({ webServerPort: webPort.value || 1122 });
      webStatus.value = await window.legado.startWebServer(webPort.value || 1122);
      store.toast(`Web 服务已在端口 ${webStatus.value.port} 启动`, 'success');
    }
  } catch (e) {
    store.toast(`Web 服务操作失败: ${(e as Error).message}`, 'error');
  }
}

// HTTP TTS
async function addHttpTts() {
  const name = window.prompt('输入 HTTP TTS 名称：');
  if (!name) return;
  const url = window.prompt('输入接口 URL（支持 {{speakText}} 和 {{speakSpeed}}）：');
  if (!url) return;
  store.httpTts = await window.legado.saveHttpTts([
    { id: Date.now(), name, url, lastUpdateTime: Date.now() },
  ]);
}

async function deleteHttpTtsItem(id: number) {
  store.httpTts = await window.legado.deleteHttpTts(id);
}

// Theme Wallpaper
async function pickCustomWallpaper(which: 'day' | 'night') {
  const files = await window.legado.pickFiles({
    title: '选择壁纸图片',
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  });
  if (!files.length) return;
  if (which === 'day') await store.saveSettings({ dayWallpaper: files[0] });
  else await store.saveSettings({ nightWallpaper: files[0] });
}

// Backup & WebDAV & Phone Sync
async function exportBackup() {
  const today = new Date().toISOString().slice(0, 10);
  const dest = await window.legado.pickSaveFile({
    title: '导出阅读C 备份包',
    defaultName: `backup${today}-Windows.zip`,
    filters: [{ name: 'ZIP 备份包', extensions: ['zip'] }],
  });
  if (!dest) return;
  const res = await window.legado.exportBackupZip(dest);
  store.toast(`备份已导出 (${Math.round(res.size / 1024)} KB)`, 'success');
}

async function importBackup() {
  const files = await window.legado.pickFiles({
    title: '选择阅读C / 阅读 3.0 备份 ZIP',
    filters: [{ name: 'ZIP 备份包', extensions: ['zip'] }],
  });
  if (!files.length) return;
  try {
    const res = await window.legado.restoreBackupZip(files[0]);
    await store.bootstrap();
    store.toast(res.summary, 'success');
  } catch (e) {
    store.toast(`恢复失败: ${(e as Error).message}`, 'error');
  }
}

async function saveWebDavSilent() {
  await store.saveSettings({
    webdavUrl: wdUrl.value.trim(),
    webdavSubDir: wdSub.value.trim() || 'legado',
    webdavUsername: wdUser.value.trim(),
    webdavPassword: wdPass.value,
  });
}

async function saveWebDav() {
  await saveWebDavSilent();
  store.toast('WebDAV 配置已保存', 'success');
}

async function uploadWebDav() {
  wdBusy.value = true;
  await saveWebDavSilent();
  try {
    const res = await window.legado.webdavUploadBackup();
    store.toast(`WebDAV 备份成功：${res.fileName}`, 'success');
  } catch (e) {
    store.toast((e as Error).message, 'error');
  } finally {
    wdBusy.value = false;
  }
}

async function openWebDavRestoreDialog() {
  wdRestoreDialogOpen.value = true;
  wdBusy.value = true;
  wdError.value = '';
  wdFiles.value = [];
  await saveWebDavSilent();
  try {
    wdFiles.value = await window.legado.webdavListBackups();
  } catch (e) {
    wdError.value = (e as Error).message;
  } finally {
    wdBusy.value = false;
  }
}

async function restoreWebDav(fileName: string) {
  wdBusy.value = true;
  try {
    const res = await window.legado.webdavRestoreBackup(fileName);
    await store.bootstrap();
    wdRestoreDialogOpen.value = false;
    store.toast(res.summary, 'success', 3600);
  } catch (e) {
    store.toast((e as Error).message, 'error');
  } finally {
    wdBusy.value = false;
  }
}

async function syncFromPhone() {
  await store.saveSettings({ phoneSyncUrl: phoneUrl.value.trim() });
  try {
    const res = await window.legado.syncFromPhoneWebService(phoneUrl.value.trim());
    await store.bootstrap();
    store.toast(`已从手机端同步 ${res.booksImported} 本书、${res.sourcesImported} 个书源`, 'success');
  } catch (e) {
    store.toast((e as Error).message, 'error');
  }
}

// Updater
function checkUpdate() {
  window.legado.checkForUpdates(true);
}
function downloadUpdate() {
  window.legado.downloadUpdate();
}
function installUpdate() {
  window.legado.quitAndInstallUpdate();
}
function openRepo() {
  window.legado.openExternal('https://github.com/wio-ki/legadoC-win');
}

// Logs
async function loadLogs() {
  logs.value = await window.legado.getLogs();
}
async function clearLogs() {
  await window.legado.clearLogs();
  logs.value = [];
}

onMounted(async () => {
  if (store.subPage === 'logs') loadLogs();
  if (store.subPage === 'cache') loadCacheStats();
  if (store.subPage === 'backup') webStatus.value = await window.legado.getWebServerStatus();
});
</script>

<style scoped>
.hub-page {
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
}

.sh-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sh-left h2 {
  margin: 0;
  font-size: 16.5px;
}

.hub-body {
  flex: 1;
}

.hub-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.hub-card {
  padding: 16px 18px;
}

.hub-card h3 {
  margin: 0 0 12px;
  font-size: 15px;
}

.row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.row-head h3 {
  margin: 0;
}

.item-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 0;
  border-bottom: 1px solid var(--lc-border);
}

.ir-main {
  flex: 1;
  min-width: 0;
}

.ir-sub {
  font-size: 12px;
  color: var(--lc-text-muted);
  word-break: break-all;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 12px;
}

.form-grid label {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}

.inline-check {
  flex-direction: row !important;
  align-items: center;
  gap: 8px !important;
  color: var(--lc-text) !important;
}

.chip-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}

.wd-list {
  margin-top: 4px;
}

.pref-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.backup-action-list {
  display: flex;
  flex-direction: column;
}

.pref-action-row {
  border: none;
  border-bottom: 1px solid var(--lc-border);
  background: transparent;
  color: var(--lc-text);
  padding: 12px 4px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  text-align: left;
  cursor: pointer;
}

.pref-action-row:last-child {
  border-bottom: none;
}

.pref-action-row:hover {
  background: var(--lc-accent-soft);
  border-radius: 8px;
  padding-left: 10px;
  padding-right: 10px;
}

.par-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.par-text strong {
  font-size: 14px;
}

.par-text span {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.upd-status-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--lc-accent-soft);
  font-size: 13.5px;
}

.upd-progress {
  height: 7px;
  border-radius: 99px;
  background: var(--lc-border);
  overflow: hidden;
}

.upd-fill {
  height: 100%;
  background: var(--lc-accent);
  transition: width 0.2s linear;
}

.upd-notes {
  margin: 6px 0 0;
  padding-top: 6px;
  border-top: 1px solid var(--lc-border);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--lc-text-secondary);
  max-height: 260px;
  overflow-y: auto;
}

.upd-note-h2 {
  font-size: 14px;
  font-weight: 700;
  color: var(--lc-text);
  margin-top: 2px;
}

.upd-note-h3 {
  font-size: 13px;
  font-weight: 700;
  color: var(--lc-text);
  margin-top: 6px;
}

.upd-note-li {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.upd-note-li strong {
  color: var(--lc-text);
}

.upd-note-dot {
  color: var(--lc-accent);
  font-weight: 700;
  flex-shrink: 0;
}

.upd-note-p {
  color: var(--lc-text-secondary);
}

.log-pre {
  margin: 0;
  padding: 12px;
  border-radius: 10px;
  background: rgba(0, 0, 0, 0.06);
  font-family: Consolas, monospace;
  font-size: 12px;
  max-height: 62vh;
  overflow: auto;
  white-space: pre-wrap;
  user-select: text;
}
</style>
