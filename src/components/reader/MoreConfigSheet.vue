<template>
  <div class="sheet-backdrop" @click.self="$emit('close')">
    <section class="more-sheet">
      <div class="sheet-inner">
        <div class="ms-list lc-scroll">
          <!-- 1:1 对齐 legadoC MoreConfigDialog / pref_config_read.xml -->
          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">最大化阅读时自动隐藏顶栏</span>
              <span class="ms-sub">最大化或全屏阅读时隐藏上方窗口栏，鼠标移至顶部边缘自动浮现</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.hideTitleBarOnMaximize !== false"
              @change="save({ hideTitleBarOnMaximize: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">正文两端对齐</span>
              <span class="ms-sub">对齐安卓阅读C 排版，使左右页边齐整如纸质书</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.textFullJustify !== false"
              @change="save({ textFullJustify: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">页眉页脚分隔线</span>
              <span class="ms-sub">在页眉下方与页脚上方显示极细分隔线</span>
            </div>
            <input
              type="checkbox"
              :checked="Boolean(store.settings.showHeaderFooterDivider)"
              @change="save({ showHeaderFooterDivider: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">平板 / 横屏双页</span>
              <span class="ms-sub">宽屏下左右两栏并排阅读</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.doublePageHorizontal"
              @change="toggleDouble(($event.target as HTMLInputElement).checked)"
            />
          </label>

          <div class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">进度条行为</span>
              <span class="ms-sub">阅读菜单顶部滑条按页或按章拖动</span>
            </div>
            <select
              class="lc-select ms-select"
              :value="store.settings.progressBarBehavior"
              @change="save({ progressBarBehavior: ($event.target as HTMLSelectElement).value as 'page' | 'chapter' })"
            >
              <option value="chapter">切章</option>
              <option value="page">翻页</option>
            </select>
          </div>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">鼠标滚轮翻页</span>
              <span class="ms-sub">分页模式下滚动鼠标滚轮直接上下翻页</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.mouseWheelPage"
              @change="save({ mouseWheelPage: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <div class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">翻页动画速度</span>
              <span class="ms-sub">当前 {{ store.settings.pageAnimSpeed }} ms</span>
            </div>
            <input
              type="range"
              min="0"
              max="1000"
              step="50"
              :value="store.settings.pageAnimSpeed"
              @input="save({ pageAnimSpeed: Number(($event.target as HTMLInputElement).value) })"
            />
          </div>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">保持屏幕常亮</span>
              <span class="ms-sub">阅读与自动翻页期间阻止系统息屏</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.keepScreenOn"
              @change="save({ keepScreenOn: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">显示亮度调节控件</span>
              <span class="ms-sub">在阅读菜单底部显示亮度条与自动按钮</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.showBrightnessView"
              @change="save({ showBrightnessView: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">展示顶部工具栏附加区域</span>
              <span class="ms-sub">在顶栏下方显示当前章节名与书源按钮</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.showReadTitleAddition"
              @change="save({ showReadTitleAddition: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">自动换源</span>
              <span class="ms-sub">正文加载失败时尝试自动切换其他书源</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.autoChangeSource"
              @change="save({ autoChangeSource: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <div class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">整页书签样式</span>
              <span class="ms-sub">右上角整页书签标签形状</span>
            </div>
            <select
              class="lc-select ms-select"
              :value="store.settings.pageBookmarkStyle"
              @change="save({ pageBookmarkStyle: ($event.target as HTMLSelectElement).value as 'pointed' | 'notched' })"
            >
              <option value="notched">底部凹口</option>
              <option value="pointed">尖角朝下</option>
            </select>
          </div>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">显示段评气泡</span>
              <span class="ms-sub">在段落末尾显示阅读C段评数字气泡</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.showReviewBubbles"
              @change="save({ showReviewBubbles: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">夜间评论气泡反色</span>
              <span class="ms-sub">深色阅读背景自动反色以保持清晰</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.reviewBubbleInvert"
              @change="save({ reviewBubbleInvert: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">缓存评论</span>
              <span class="ms-sub">离线缓存章节时同步拉取段评快照</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.autoDownloadReviews"
              @change="save({ autoDownloadReviews: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">自动滚轮暂停自动翻页</span>
              <span class="ms-sub">手动滚动或翻页时短暂暂停自动阅读</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.autoReadPauseOnWheel"
              @change="save({ autoReadPauseOnWheel: ($event.target as HTMLInputElement).checked })"
            />
          </label>

          <label class="ms-item">
            <div class="ms-meta">
              <span class="ms-title">AI 章节净化默认开启</span>
              <span class="ms-sub">自动清理正文广告与防盗乱码</span>
            </div>
            <input
              type="checkbox"
              :checked="store.settings.aiPurify.enabled"
              @change="
                save({
                  aiPurify: { ...store.settings.aiPurify, enabled: ($event.target as HTMLInputElement).checked },
                })
              "
            />
          </label>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { useAppStore } from '@/stores/appStore';
import type { AppSettings } from '../../../shared/types';

defineEmits<{ (e: 'close'): void }>();

const store = useAppStore();

function save(patch: Partial<AppSettings>) {
  void store.saveSettings(patch);
}

function toggleDouble(checked: boolean) {
  const pageMode: AppSettings['pageMode'] =
    store.settings.pageAnim === 'scroll' ? 'scroll' : checked ? 'double' : 'paged';
  save({ doublePageHorizontal: checked, pageMode });
}
</script>

<style scoped>
.sheet-backdrop {
  position: fixed;
  inset: var(--lc-titlebar-h, 40px) 0 0 0;
  z-index: 65;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background: rgba(0, 0, 0, 0.12);
}

.more-sheet {
  background: rgba(var(--lc-surface-rgb), var(--rd-panel-alpha, 0.94));
  backdrop-filter: blur(24px) saturate(1.45);
  -webkit-backdrop-filter: blur(24px) saturate(1.45);
  border-top: 1px solid var(--lc-border);
  border-top-left-radius: 18px;
  border-top-right-radius: 18px;
  box-shadow: 0 -10px 32px rgba(0, 0, 0, 0.18);
  color: var(--lc-text);
}

.sheet-inner {
  max-width: 760px;
  margin: 0 auto;
  padding: 12px 16px 18px;
}

.ms-list {
  max-height: 54vh;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ms-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 11px 10px;
  border-radius: 10px;
  cursor: pointer;
}

.ms-item:hover {
  background: rgba(var(--lc-glass-bar-rgb), 0.35);
}

.ms-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ms-title {
  font-size: 13.5px;
  font-weight: 600;
}

.ms-sub {
  font-size: 12px;
  color: var(--lc-text-secondary);
}

.ms-select {
  width: 116px;
}
</style>
