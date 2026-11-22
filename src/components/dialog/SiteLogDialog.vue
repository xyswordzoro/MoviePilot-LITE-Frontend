<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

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

/** 拼接站点日志页面地址，页面自身支持令牌识别与登录回退。 */
const siteLogUrl = computed(() => `${import.meta.env.VITE_API_BASE_URL}site_log/page`)
</script>

<template>
  <VDialog
    v-if="visible"
    v-model="visible"
    :scrollable="display.mdAndUp.value"
    max-width="66rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="site-log-dialog-card">
      <VDialogCloseBtn v-model="visible" inner-class="site-log-dialog-close" />
      <div class="site-log-dialog-head">
        <div class="site-log-dialog-heading">
          <VIcon icon="mdi-rss" size="20" />
          <span class="site-log-dialog-title">{{ t('shortcut.siteLog.subtitle') }}</span>
        </div>
      </div>
      <VDivider />
      <VCardText class="site-log-dialog-content pa-0">
        <iframe
          class="site-log-frame"
          :src="siteLogUrl"
          :title="t('shortcut.siteLog.subtitle')"
        />
      </VCardText>
    </VCard>
  </VDialog>
</template>

<style scoped>
/* 头部与实时日志弹窗保持一致：48px 高、20px 图标、15px 标题 */
.site-log-dialog-head {
  display: flex;
  align-items: center;
  gap: 9px;
  min-block-size: 48px;
  padding: 6px 46px 6px 18px;
}

.site-log-dialog-heading {
  display: flex;
  align-items: center;
  gap: 9px;
  min-inline-size: 0;
}

.site-log-dialog-title {
  color: rgba(var(--v-theme-on-surface), 0.92);
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.2;
  white-space: nowrap;
}

.site-log-dialog-close {
  position: absolute;
  inset-block-start: 10px;
  inset-inline-end: 12px;
  block-size: 28px;
  inline-size: 28px;
}

.site-log-frame {
  border: none;
  inline-size: 100%;
  block-size: 72vh;
}

@media (width <= 960px) {
  .site-log-dialog-card {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    block-size: 100%;
  }

  .site-log-dialog-content {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    inline-size: 100%;
    min-block-size: 0;
    overflow: hidden;
  }

  .site-log-frame {
    flex: 1 1 auto;
    block-size: auto;
  }
}
</style>
