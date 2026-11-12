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
    max-width="80rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="site-log-dialog-card">
      <VDialogCloseBtn v-model="visible" />
      <VCardItem>
        <VCardTitle class="d-inline-flex">
          <VIcon icon="mdi-rss" class="me-2" />
          {{ t('shortcut.siteLog.subtitle') }}
        </VCardTitle>
      </VCardItem>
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
