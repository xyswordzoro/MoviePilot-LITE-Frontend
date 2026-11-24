<script lang="ts" setup>
import api from '@/api'
import type { ApiResponse, Plugin } from '@/api/types'
import { getLogoUrl } from '@/utils/imageUtils'
import { usePluginCardAccent } from '@/composables/usePluginCardAccent'
import { isNullOrEmptyObject } from '@/@core/utils'
import { formatDownloadCount } from '@/@core/utils/formatters'
import { useToast } from 'vue-toastification'
import { useI18n } from 'vue-i18n'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useConfirm } from '@/composables/useConfirm'

const PluginMarketDetailDialog = defineAsyncComponent(() => import('@/components/dialog/PluginMarketDetailDialog.vue'))
const PluginVersionHistoryDialog = defineAsyncComponent(
  () => import('@/components/dialog/PluginVersionHistoryDialog.vue'),
)
const ProgressDialog = defineAsyncComponent(() => import('@/components/dialog/ProgressDialog.vue'))

// 输入参数
const props = defineProps({
  plugin: Object as PropType<Plugin>,
  width: String,
  height: String,
  count: Number,
})

// 定义触发的自定义事件
const emit = defineEmits(['install'])

// 多语言
const { t } = useI18n()

// 提示框
const $toast = useToast()

const createConfirm = useConfirm()

const { accentStyle, imageRef, resetAccentColor, updateAccentColor } = usePluginCardAccent()

// 获取当前插件的标签
const pluginLabels = computed(() => {
  if (!props.plugin?.plugin_label) return []

  return props.plugin.plugin_label
    .split(',')
    .map(tag => tag.trim())
    .filter(tag => tag.length > 0)
})

// 图片是否加载失败
const imageLoadError = ref(false)

let progressDialogController: ReturnType<typeof openSharedDialog> | null = null
let versionHistoryDialogController: ReturnType<typeof openSharedDialog> | null = null

/** 打开插件安装进度弹窗。 */
function showInstallProgress(text: string) {
  progressDialogController?.close()
  progressDialogController = openSharedDialog(ProgressDialog, { text }, {}, { closeOn: false })
}

/** 关闭插件安装进度弹窗。 */
function closeInstallProgress() {
  progressDialogController?.close()
  progressDialogController = null
}

// 图片加载完成
async function imageLoaded() {
  await updateAccentColor()
}

function imageFailed() {
  imageLoadError.value = true
  resetAccentColor()
}

// 计算图标路径
const iconPath: Ref<string> = computed(() => {
  if (imageLoadError.value) return getLogoUrl('plugin')
  // 如果是网络图片则使用代理后返回
  if (props.plugin?.plugin_icon?.startsWith('http'))
    return `${import.meta.env.VITE_API_BASE_URL}system/img/1?imgurl=${encodeURIComponent(
      props.plugin?.plugin_icon,
    )}&cache=true`

  return `./plugin_icon/${props.plugin?.plugin_icon}`
})

// 访问插件页面
function visitPluginPage() {
  // 将raw.githubusercontent.com转换为项目地址
  let repoUrl = props.plugin?.repo_url
  if (props.plugin?.is_local || repoUrl?.startsWith('local://')) {
    repoUrl = props.plugin?.author_url
  }
  if (repoUrl?.includes('raw.githubusercontent.com')) {
    try {
      const rawUrl = new URL(repoUrl)
      const [user, repo] = rawUrl.pathname.split('/').filter(Boolean)
      if (user && repo) repoUrl = `https://github.com/${user}/${repo}`
    } catch {
      return
    }
  }
  if (!repoUrl) {
    repoUrl = props.plugin?.author_url
  }
  window.open(repoUrl, '_blank')
}

// 显示更新日志
function showUpdateHistory() {
  versionHistoryDialogController?.close()
  versionHistoryDialogController = openSharedDialog(
    PluginVersionHistoryDialog,
    { plugin: props.plugin, actionMode: 'install' },
    {
      update: installPlugin,
    },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

/** 从插件市场版本历史安装指定 Release；最新版本走普通安装路径以保留主程序兼容校验。 */
async function installPlugin(releaseVersion?: string, repoUrl?: string) {
  if (!releaseVersion && props.plugin?.system_version_compatible === false) {
    $toast.error(props.plugin?.system_version_message || t('plugin.incompatibleSystemVersion'))
    return
  }

  if (releaseVersion) {
    const isConfirmed = await createConfirm({
      title: t('common.confirm'),
      content: t('plugin.confirmInstallOldRelease', {
        name: props.plugin?.plugin_name,
        version: releaseVersion,
      }),
      confirmText: t('common.confirm'),
    })

    if (!isConfirmed) return
  }

  try {
    showInstallProgress(
      t('plugin.installing', {
        name: props.plugin?.plugin_name,
        version: releaseVersion || props.plugin?.plugin_version,
      }),
    )

    const result: ApiResponse<unknown> = await api.get(`plugin/install/${props.plugin?.id}`, {
      params: {
        repo_url: repoUrl || props.plugin?.repo_url,
        release_version: releaseVersion,
        force: props.plugin?.has_update || Boolean(releaseVersion),
      },
    })

    if (result.success) {
      $toast.success(t('plugin.installSuccess', { name: props.plugin?.plugin_name }))
      versionHistoryDialogController?.close()
      versionHistoryDialogController = null
      emit('install')
    } else {
      $toast.error(t('plugin.installFailed', { name: props.plugin?.plugin_name, message: result.message }))
    }
  } catch (error) {
    $toast.error(
      t('plugin.installFailed', {
        name: props.plugin?.plugin_name,
        message: t('common.serverConnectionFailed'),
      }),
    )
    console.error(error)
  } finally {
    closeInstallProgress()
  }
}

/** 打开共享插件市场详情弹窗。 */
function showPluginDetail() {
  openSharedDialog(
    PluginMarketDetailDialog,
    {
      plugin: props.plugin,
      count: props.count,
    },
    {
      install: () => emit('install'),
    },
    { closeOn: ['close', 'install', 'update:modelValue'] },
  )
}

// 弹出菜单
const dropdownItems = ref([
  {
    title: t('plugin.versionHistory'),
    value: 2,
    show: !isNullOrEmptyObject(props.plugin?.history || {}),
    props: {
      prependIcon: 'mdi-update',
      click: showUpdateHistory,
    },
  },
  {
    title: t('plugin.projectHome'),
    value: 1,
    show: true,
    props: {
      prependIcon: 'mdi-github',
      click: visitPluginPage,
    },
  },
])

onUnmounted(() => {
  closeInstallProgress()
  versionHistoryDialogController?.close()
})
</script>

<template>
  <div>
    <VHover>
      <template #default="hover">
        <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
        <div v-bind="hover.props" class="plugin-app-card-hover-area h-full">
          <VCard
            :width="props.width"
            :height="props.height"
            @click="showPluginDetail"
            class="plugin-card app-hover-lift-card flex h-full"
            :class="{
              'app-hover-lift-card--hovering': hover.isHovering,
            }"
            :style="accentStyle"
          >
            <div class="plugin-card__body">
              <!-- 左侧品牌色块：图标 + 评分 -->
              <div class="plugin-card__side">
                <div class="plugin-card__side-icon">
                  <VImg
                    ref="imageRef"
                    :src="iconPath"
                    aspect-ratio="1"
                    cover
                    @load="imageLoaded"
                    @error="imageFailed"
                  />
                </div>
                <div
                  v-if="(props.plugin?.rating_count || 0) > 0"
                  class="plugin-card__side-rate"
                  :title="t('plugin.ratingSummary', { rating: Number(props.plugin?.average_rating || 0).toFixed(1), count: props.plugin?.rating_count || 0 })"
                >
                  <VIcon icon="mdi-star" size="10" />
                  <span>{{ Number(props.plugin?.average_rating || 0).toFixed(1) }}</span>
                </div>
                <div v-else class="plugin-card__side-rate plugin-card__side-rate--muted">--</div>
              </div>

              <!-- 右侧内容区 -->
              <div class="plugin-card__content">
                <div class="plugin-card__head">
                  <span class="plugin-card__name" :title="props.plugin?.plugin_name">{{ props.plugin?.plugin_name }}</span>
                  <span class="plugin-card__ver">v{{ props.plugin?.plugin_version }}</span>
                </div>

                <div class="plugin-card__desc">{{ props.plugin?.plugin_desc }}</div>

                <div v-if="pluginLabels.length > 0" class="plugin-card__labels">
                  <VChip
                    v-for="tag in pluginLabels.slice(0, 3)"
                    :key="tag"
                    size="x-small"
                    variant="tonal"
                    color="info"
                    class="plugin-card__label"
                    tile
                  >
                    {{ tag }}
                  </VChip>
                </div>

                <div class="plugin-card__foot">
                  <VIcon icon="mdi-github" size="14" />
                  <a
                    class="plugin-card__author"
                    :href="props.plugin?.author_url"
                    target="_blank"
                    @click.stop
                  >
                    {{ props.plugin?.plugin_author }}
                  </a>
                  <span v-if="props.count" class="plugin-card__count">
                    <VIcon size="small" icon="mdi-download" />
                    {{ formatDownloadCount(props.count) }}
                  </span>
                  <div class="plugin-card__menu">
                    <IconBtn size="small" density="compact" @click.stop>
                      <VIcon icon="mdi-dots-vertical" size="16" />
                      <VMenu activator="parent" close-on-content-click>
                        <VList>
                          <VListItem
                            v-for="(item, i) in dropdownItems"
                            v-show="item.show"
                            :key="i"
                            @click="item.props.click"
                          >
                            <template #prepend>
                              <VIcon :icon="item.props.prependIcon" />
                            </template>
                            <VListItemTitle>{{ item.title }}</VListItemTitle>
                          </VListItem>
                        </VList>
                      </VMenu>
                    </IconBtn>
                  </div>
                </div>
              </div>
            </div>
          </VCard>
        </div>
      </template>
    </VHover>
  </div>
</template>

<style scoped>
.plugin-app-card-hover-area {
  inline-size: 100%;
}

/* ===== 横向分栏卡片：左侧品牌色块 + 右侧内容 ===== */
.plugin-card {
  overflow: hidden;
  border-radius: 14px;
}

.plugin-card__body {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  inline-size: 100%;
  min-block-size: 104px;
}

.plugin-card__side {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding-block: 10px 8px;
  color: #fff;
  --side-accent: var(--plugin-card-accent-rgb, var(--v-theme-primary));
  background-image: linear-gradient(
    150deg,
    rgba(var(--side-accent), 1) 0%,
    rgba(var(--side-accent), 0.78) 100%
  );

  &::after {
    position: absolute;
    background: linear-gradient(160deg, rgba(255, 255, 255, 0.18), rgba(0, 0, 0, 0.08));
    content: '';
    inset: 0;
    pointer-events: none;
  }
}

.plugin-card__side-icon {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.4);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.22);
  block-size: 34px;
  inline-size: 34px;
}

.plugin-card__side-rate {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.18);
  font-size: 0.68rem;
  font-weight: 700;
  padding-block: 2px;
  padding-inline: 8px;

  &--muted {
    background: rgba(0, 0, 0, 0.1);
    opacity: 0.85;
  }
}

.plugin-card__content {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  padding-block: 9px 7px;
  padding-inline: 10px;
}

.plugin-card__head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-inline-size: 0;
}

.plugin-card__name {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.92);
  font-size: 0.84rem;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-card__ver {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.42);
  font-size: 0.65rem;
}

.plugin-card__desc {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  color: rgba(var(--v-theme-on-surface), 0.58);
  font-size: 0.72rem;
  line-height: 1.45;
  margin-block-start: 4px;
  min-block-size: 2.6em;
}

.plugin-card__labels {
  display: flex;
  gap: 4px;
  margin-block-start: 4px;
  overflow: hidden;
}

.plugin-card__label {
  flex: 0 0 auto;
  max-inline-size: 100%;
  min-inline-size: 0;
}

.plugin-card__label :deep(.v-chip__content) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-card__foot {
  display: flex;
  align-items: center;
  gap: 6px;
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.5);
  font-size: 0.68rem;
  margin-block-start: auto;
  min-block-size: 24px;
  min-inline-size: 0;
  padding-block-start: 4px;
}

.plugin-card__author {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-card__count {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}

.plugin-card__menu {
  margin-inline-start: auto;
}
</style>
