<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

const LoggingView = defineAsyncComponent(() => import('@/views/system/LoggingView.vue'))

// 国际化
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = defineProps({
  modelValue: {
    type: Boolean,
    default: true,
  },
})

// 定义触发的自定义事件
const emit = defineEmits(['update:modelValue', 'close'])

// 弹窗显示状态
const visible = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

/** 拼接全部日志 URL。 */
function allLoggingUrl() {
  return `${import.meta.env.VITE_API_BASE_URL}system/logging?length=-1`
}

/** 拼接主程序日志下载 URL。 */
function allLoggingDownloadUrl() {
  return `${import.meta.env.VITE_API_BASE_URL}system/logging/download/moviepilot`
}
</script>

<template>
  <VDialog
    v-if="visible"
    v-model="visible"
    :scrollable="display.mdAndUp.value"
    max-width="66rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="logging-dialog-card">
      <VDialogCloseBtn v-model="visible" inner-class="logging-dialog-close" />
      <div class="logging-dialog-head">
        <div class="logging-dialog-heading">
          <VIcon icon="mdi-file-document" size="20" />
          <span class="logging-dialog-title">{{ t('shortcut.log.subtitle') }}</span>
        </div>
        <div class="logging-dialog-actions">
          <a :href="allLoggingDownloadUrl()" target="_blank" class="logging-dialog-action-link">
            <VChip variant="text" size="small" class="logging-dialog-action">
              <VIcon icon="mdi-download" size="16" start />
              {{ t('common.download') }}
            </VChip>
          </a>
          <a :href="allLoggingUrl()" target="_blank" class="logging-dialog-action-link">
            <VChip variant="text" size="small" class="logging-dialog-action">
              <VIcon icon="mdi-open-in-new" size="16" start />
              {{ t('common.openInNewWindow') }}
            </VChip>
          </a>
        </div>
      </div>
      <VDivider />
      <VCardText class="logging-dialog-content pa-0">
        <LoggingView logfile="moviepilot.log" />
      </VCardText>
    </VCard>
  </VDialog>
</template>

<style scoped>
.logging-dialog-head {
  display: flex;
  align-items: center;
  gap: 12px;
  min-block-size: 48px;
  padding: 6px 56px 6px 18px;
}

/* 关闭按钮与右侧操作按钮垂直居中对齐 */
.logging-dialog-close {
  position: absolute;
  inset-block-start: 10px;
  inset-inline-end: 12px;
  block-size: 28px;
  inline-size: 28px;
}

.logging-dialog-heading {
  display: flex;
  align-items: center;
  gap: 9px;
  min-inline-size: 0;
}

.logging-dialog-title {
  color: rgba(var(--v-theme-on-surface), 0.92);
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.2;
  white-space: nowrap;
}

.logging-dialog-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-inline-start: auto;
}

.logging-dialog-action-link {
  display: inline-flex;
  text-decoration: none;
}

.logging-dialog-action {
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: 11.5px;
  font-weight: 600;
}

.logging-dialog-action:hover {
  color: rgba(var(--v-theme-on-surface), 0.85);
}

@media (width <= 960px) {
  .logging-dialog-card {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    block-size: 100%;
  }

  .logging-dialog-content {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    inline-size: 100%;
    min-block-size: 0;
    overflow: hidden;
  }
}
</style>
