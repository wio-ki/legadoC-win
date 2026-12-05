<template>
  <dialog
    ref="dialogRef"
    class="lc-dialog"
    :style="{ width: width || '540px' }"
    closedby="any"
    :aria-labelledby="titleId"
    @close="onNativeClose"
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
  >
    <!-- 遵循阅读C 无头弹窗规范：无独立 Toolbar 顶栏，标题作为正文首行，动作置于标准底部操作区 -->
    <div class="lc-dialog-body lc-scroll">
      <h1 v-if="title" :id="titleId" class="lc-dialog-title">{{ title }}</h1>
      <slot />
    </div>
    <div v-if="$slots.footer" class="lc-dialog-footer">
      <slot name="footer" />
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, useId, watch } from 'vue';

const props = defineProps<{
  open: boolean;
  title?: string;
  width?: string;
}>();

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void;
  (e: 'close'): void;
}>();

const dialogRef = ref<HTMLDialogElement | null>(null);
const titleId = useId();
let pressedOutside = false;

watch(
  () => props.open,
  (val) => {
    const el = dialogRef.value;
    if (!el) return;
    if (val && !el.open) {
      el.showModal();
    } else if (!val && el.open) {
      el.close();
    }
  },
  { immediate: true },
);

function onNativeClose() {
  if (dialogRef.value) dialogRef.value.returnValue = '';
  emit('update:open', false);
  emit('close');
}

function isOutside(e: PointerEvent, el: HTMLDialogElement) {
  const r = el.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

function onPointerDown(e: PointerEvent) {
  if (!dialogRef.value) return;
  pressedOutside = isOutside(e, dialogRef.value);
}

function onPointerUp(e: PointerEvent) {
  if (!dialogRef.value) return;
  if (pressedOutside && isOutside(e, dialogRef.value)) {
    dialogRef.value.close();
  }
  pressedOutside = false;
}

onBeforeUnmount(() => {
  if (dialogRef.value?.open) dialogRef.value.close();
});
</script>
