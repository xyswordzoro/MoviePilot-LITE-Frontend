<script lang="ts" setup>
import type { PropType } from 'vue'
import { getLogoUrl } from '@/utils/imageUtils'
import { useToast } from 'vue-toastification'
import { useI18n } from 'vue-i18n'
import api from '@/api'
import type { ApiResponse, Site, SiteStatistic, SiteUserData } from '@/api/types'
import { isNullOrEmptyObject } from '@/@core/utils'
import { formatFileSize, formatDateDifference } from '@/@core/utils/formatters'
import { useConfirm } from '@/composables/useConfirm'
import { getCachedSiteIcon } from '@/utils/siteIconCache'
import { useDisplay } from 'vuetify'
import { openSharedDialog } from '@/composables/useSharedDialog'

const SiteAddEditDialog = defineAsyncComponent(() => import('../dialog/SiteAddEditDialog.vue'))
const SiteCookieUpdateDialog = defineAsyncComponent(() => import('../dialog/SiteCookieUpdateDialog.vue'))
const SiteResourceDialog = defineAsyncComponent(() => import('../dialog/SiteResourceDialog.vue'))
const SiteUserDataDialog = defineAsyncComponent(() => import('../dialog/SiteUserDataDialog.vue'))

// 显示器宽度
const display = useDisplay()

// 国际化
const { t } = useI18n()

// 输入参数
const cardProps = defineProps({
  site: Object as PropType<Site>,
  data: Object as PropType<SiteUserData>,
  stats: Object as PropType<SiteStatistic>,
  sortable: {
    type: Boolean,
    default: false,
  },
})

// 定义触发的自定义事件
const emit = defineEmits(['update', 'remove', 'refresh-stats'])

// 确认框
const createConfirm = useConfirm()

// 图标
const defaultSiteIcon = getLogoUrl('site')
const siteIcon = ref<string>(defaultSiteIcon)

// 提示框
const $toast = useToast()

// 测试按钮文字
const testButtonText = ref(t('site.testConnectivity'))

// 测试按钮可用性
const testButtonDisable = ref(false)

// 查询站点图标
async function getSiteIcon() {
  const siteId = cardProps.site?.id
  if (!siteId) {
    siteIcon.value = defaultSiteIcon
    return
  }

  try {
    siteIcon.value = await getCachedSiteIcon(siteId, async () => {
      const response = await api.get(`site/icon/${siteId}`)

      return response?.data?.icon || defaultSiteIcon
    })
  } catch (error) {
    siteIcon.value = defaultSiteIcon
    console.error(error)
  }
}

// 测试站点连通性
async function testSite() {
  try {
    testButtonText.value = t('site.testing')
    testButtonDisable.value = true

    const result = (await api.get(`site/test/${cardProps.site?.id}`)) as ApiResponse<unknown>
    if (result.success) $toast.success(t('site.testSuccess', { name: cardProps.site?.name }))
    else $toast.error(t('site.testFailed', { name: cardProps.site?.name, message: result.message }))

    // 测试完成后刷新统计数据
    emit('refresh-stats', cardProps.site?.domain)
  } catch (error) {
    console.error(error)
  } finally {
    testButtonText.value = t('site.testConnectivity')
    testButtonDisable.value = false
  }
}

// 打开更新站点Cookie UA弹窗
async function handleSiteUpdate() {
  openSharedDialog(
    SiteCookieUpdateDialog,
    { site: cardProps.site },
    {
      done: onSiteCookieUpdated,
    },
    { closeOn: ['close', 'done'] },
  )
}

// 打开资源浏览弹窗
async function handleResourceBrowse() {
  openSharedDialog(
    SiteResourceDialog,
    { site: cardProps.site },
    {
      close: onSiteResourceDone,
    },
    { closeOn: ['close'] },
  )
}

// 打开站点用户数据弹窗
async function handleSiteUserData() {
  openSharedDialog(SiteUserDataDialog, { site: cardProps.site }, {}, { closeOn: ['close'] })
}

// 打开站点编辑弹窗
function handleSiteEdit() {
  openSharedDialog(
    SiteAddEditDialog,
    { siteid: cardProps.site?.id },
    {
      save: saveSite,
      remove: () => emit('remove'),
    },
    { closeOn: ['close', 'save', 'remove'] },
  )
}

// 打开站点页面
function openSitePage() {
  window.open(cardProps.site?.url, '_blank')
}

function handleCardClick() {
  if (cardProps.sortable) {
    return
  }

  handleResourceBrowse()
}

function handleSiteUrlClick() {
  if (cardProps.sortable) {
    return
  }

  openSitePage()
}

// 调用API删除站点信息
async function deleteSiteInfo() {
  const isConfirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('site.deleteConfirm'),
  })

  if (!isConfirmed) return

  try {
    const result = (await api.delete(`site/${cardProps.site?.id}`)) as ApiResponse<unknown>
    if (result.success) emit('remove')
    else $toast.error(t('site.deleteFailed', { name: cardProps.site?.name, message: result.message }))
  } catch (error) {
    $toast.error(t('site.deleteFailed', { name: cardProps.site?.name, message: error }))
    console.error(error)
  }
}

// 根据站点状态显示不同的状态图标
const statColor = computed(() => {
  if (!cardProps.stats || isNullOrEmptyObject(cardProps.stats)) {
    return 'secondary'
  }
  if (cardProps.stats?.lst_state === 1) {
    return 'error'
  } else if (cardProps.stats?.lst_state === 0) {
    if (!cardProps.stats?.seconds) return 'secondary'
    if (cardProps.stats?.seconds >= 5) return 'warning'
    return 'success'
  }
  return 'secondary'
})

// 状态徽章文案
const statusLabel = computed(() => {
  if (statColor.value === 'error') return t('site.statusFailed')
  if (statColor.value === 'warning') return t('site.statusSlow')
  if (statColor.value === 'success') return t('site.statusOk')
  return t('site.statusUnknown')
})

const statusTone = computed(() => {
  if (statColor.value === 'error') return 'failed'
  if (statColor.value === 'warning') return 'slow'
  if (statColor.value === 'success') return 'ok'
  return 'unknown'
})

// 分享率优先使用站点用户数据，缺失时按上传/下载计算。
const shareRatio = computed(() => {
  const ratio = cardProps.data?.ratio
  if (typeof ratio === 'number' && ratio > 0) return ratio.toFixed(2)

  const upload = cardProps.data?.upload || 0
  const download = cardProps.data?.download || 0
  if (!download) return upload ? '∞' : '-'

  return (upload / download).toFixed(2)
})

// 最近一次站点检查时间
const lastCheckText = computed(() => {
  const statsDate = cardProps.stats?.lst_mod_date
  const userDataDate = cardProps.data?.updated_time
  const date = statsDate || userDataDate
  if (!date) return t('site.connectionUnknown')

  return formatDateDifference(date)
})

// 数据百分比计算
const getMaxDataValue = computed(() => {
  // 获取站点数据中的最大值作为基准
  const upload = cardProps.data?.upload || 0
  const download = cardProps.data?.download || 0

  // 避免两者都为0的情况
  if (upload === 0 && download === 0) return 1

  return Math.max(upload, download)
})

// 上传百分比
const getUploadPercent = computed(() => {
  const upload = cardProps.data?.upload || 0
  return Math.min(100, Math.max(3, (upload / getMaxDataValue.value) * 100))
})

// 下载百分比
const getDownloadPercent = computed(() => {
  const download = cardProps.data?.download || 0
  return Math.min(100, Math.max(3, (download / getMaxDataValue.value) * 100))
})

// 保存站点
function saveSite() {
  emit('update')
}

// 更新站点Cookie UA后的回调
function onSiteCookieUpdated() {
  // Cookie更新后刷新统计数据
  emit('refresh-stats', cardProps.site?.domain)
}

// 资源浏览弹窗关闭后的回调
function onSiteResourceDone() {
  // 资源操作完成后刷新统计数据
  emit('refresh-stats', cardProps.site?.domain)
}

// 装载时查询站点图标
onMounted(() => {
  getSiteIcon()
})
</script>

<template>
  <div>
    <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
    <div class="site-card-hover-area h-full">
      <VCard
        class="site-card app-hover-lift-card relative h-full flex flex-col overflow-hidden group"
        :class="[
          cardProps.site?.is_active ? '' : 'opacity-70',
          {
            'cursor-pointer site-card--hoverable': !cardProps.sortable,
            'cursor-move': cardProps.sortable,
            'site-card--sortable': cardProps.sortable,
          },
        ]"
        :ripple="false"
        variant="flat"
        elevation="0"
        :hover="!cardProps.sortable"
        @click="handleCardClick"
      >
        <div class="site-card-body">
          <!-- 顶部：图标、名称、状态与操作 -->
          <div class="site-card-head">
            <VAvatar
              tile
              rounded="lg"
              size="38"
              class="site-card-logo shrink-0"
              :class="{ 'cursor-move': cardProps.sortable && display.mdAndUp.value }"
            >
              <VImg :src="siteIcon" class="w-full h-full" :alt="cardProps.site?.name" cover>
                <template #placeholder>
                  <div class="w-full h-full">
                    <VSkeletonLoader class="object-cover aspect-square" />
                  </div>
                </template>
              </VImg>
            </VAvatar>

            <div class="site-card-title">
              <div class="site-card-name-row">
                <h3 class="site-card-name">{{ cardProps.site?.name }}</h3>
                <span class="site-status-badge" :class="`site-status-badge--${statusTone}`">
                  <i></i>{{ statusLabel }}
                </span>
              </div>
              <div class="site-card-url" :title="cardProps.site?.url" @click.stop="handleSiteUrlClick">
                {{ cardProps.site?.domain }}
              </div>
            </div>

            <div v-if="!cardProps.sortable" class="site-card-features">
              <VIcon v-if="cardProps.site?.limit_interval" icon="mdi-speedometer" size="13" title="限速" />
              <VIcon v-if="cardProps.site?.proxy" icon="mdi-network-outline" size="13" title="代理" />
              <VIcon v-if="cardProps.site?.render" icon="mdi-apple-safari" size="13" title="渲染" />
              <VIcon v-if="cardProps.site?.filter" icon="mdi-filter-cog-outline" size="13" title="过滤" />
            </div>

            <VBtn v-if="!cardProps.sortable" icon size="x-small" variant="text" class="site-card-more" @click.stop>
              <VIcon icon="mdi-dots-vertical" size="18" />
              <VMenu activator="parent" :close-on-content-click="true" location="bottom end">
                <VList density="compact">
                  <VListItem @click="testSite">
                    <template #prepend>
                      <VIcon icon="mdi-access-point" size="18" />
                    </template>
                    <VListItemTitle>{{ t('site.testConnectivity') }}</VListItemTitle>
                  </VListItem>
                  <VListItem @click="handleSiteUserData">
                    <template #prepend>
                      <VIcon icon="mdi-chart-bell-curve" size="18" />
                    </template>
                    <VListItemTitle>{{ t('site.userData') }}</VListItemTitle>
                  </VListItem>
                  <VListItem @click="handleSiteUpdate">
                    <template #prepend>
                      <VIcon icon="mdi-refresh" size="18" />
                    </template>
                    <VListItemTitle>{{ t('site.updateCookie') }}</VListItemTitle>
                  </VListItem>
                  <VDivider class="my-1" />
                  <VListItem @click="handleSiteEdit" base-color="info">
                    <template #prepend>
                      <VIcon icon="mdi-file-edit-outline" size="18" />
                    </template>
                    <VListItemTitle>{{ t('site.actions.edit') }}</VListItemTitle>
                  </VListItem>
                  <VListItem @click="deleteSiteInfo">
                    <template #prepend>
                      <VIcon icon="mdi-delete-outline" size="18" color="error" />
                    </template>
                    <VListItemTitle class="text-error">{{ t('site.deleteSite') }}</VListItemTitle>
                  </VListItem>
                </VList>
              </VMenu>
            </VBtn>
          </div>

          <!-- 上传 / 下载统计 -->
          <div class="site-card-stats">
            <div class="site-stat-row">
              <span class="site-stat-label">↑ {{ t('site.upload') }}</span>
              <span class="site-stat-value">{{ formatFileSize(cardProps.data?.upload || 0) }}</span>
              <span class="site-stat-bar">
                <i class="site-stat-bar__fill site-stat-bar__fill--upload" :style="{ width: `${getUploadPercent}%` }"></i>
              </span>
            </div>
            <div class="site-stat-row">
              <span class="site-stat-label">↓ {{ t('site.download') }}</span>
              <span class="site-stat-value">{{ formatFileSize(cardProps.data?.download || 0) }}</span>
              <span class="site-stat-bar">
                <i
                  class="site-stat-bar__fill site-stat-bar__fill--download"
                  :style="{ width: `${getDownloadPercent}%` }"
                ></i>
              </span>
            </div>
          </div>

          <!-- 底部摘要与快捷操作 -->
          <div class="site-card-foot">
            <span class="site-ratio">{{ t('site.shareRatio') }} {{ shareRatio }}</span>
            <span class="site-time">{{ lastCheckText }}</span>

            <div v-if="!cardProps.sortable" class="site-quick-actions">
              <VBtn icon size="x-small" variant="text" :disabled="testButtonDisable" @click.stop="testSite">
                <span class="site-test-dot" :class="statColor"></span>
              </VBtn>
              <VBtn icon size="x-small" variant="text" title="打开站点" @click.stop="openSitePage">
                <VIcon icon="mdi-open-in-new" size="14" />
              </VBtn>
            </div>
          </div>
        </div>
      </VCard>
    </div>
  </div>
</template>

<style scoped>
.site-card-hover-area {
  inline-size: 100%;
}

.site-card {
  border: var(--app-card-light-border);
  min-block-size: 168px;
  border-radius: 14px;
}

.site-card-hover-area:hover .site-card--hoverable {
  border-color: rgba(var(--v-theme-primary), 0.32);
  box-shadow: 0 8px 26px rgba(31, 35, 48, 0.08);
  transform: translate3d(0, -0.15rem, 0);
}

.site-card-body {
  display: flex;
  flex-direction: column;
  block-size: 100%;
  padding: 13px 14px 11px;
}

.site-card-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.site-card-logo {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  background: rgb(var(--v-theme-surface));
}

.site-card-title {
  flex: 1;
  min-inline-size: 0;
}

.site-card-name-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-inline-size: 0;
}

.site-card-name {
  overflow: hidden;
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.94);
  font-size: 14px;
  font-weight: 800;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-card-url {
  overflow: hidden;
  margin-block-start: 4px;
  color: rgba(var(--v-theme-on-surface), 0.46);
  cursor: pointer;
  font-size: 10.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-card-url:hover {
  color: rgb(var(--v-theme-primary));
}

.site-status-badge {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  border-radius: 5px;
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1.5;
  padding: 1px 6px;
  white-space: nowrap;
}

.site-status-badge i {
  border-radius: 999px;
  block-size: 5px;
  inline-size: 5px;
}

.site-status-badge--ok {
  background: rgba(var(--v-theme-success), 0.12);
  color: rgb(var(--v-theme-success));
}

.site-status-badge--ok i {
  background: rgb(var(--v-theme-success));
}

.site-status-badge--slow {
  background: rgba(var(--v-theme-warning), 0.14);
  color: rgb(var(--v-theme-warning));
}

.site-status-badge--slow i {
  background: rgb(var(--v-theme-warning));
}

.site-status-badge--failed {
  background: rgba(var(--v-theme-error), 0.1);
  color: rgb(var(--v-theme-error));
}

.site-status-badge--failed i {
  background: rgb(var(--v-theme-error));
}

.site-status-badge--unknown {
  background: rgba(var(--v-theme-on-surface), 0.07);
  color: rgba(var(--v-theme-on-surface), 0.56);
}

.site-status-badge--unknown i {
  background: rgba(var(--v-theme-on-surface), 0.4);
}

.site-card-features {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  margin-block-start: 2px;
  color: rgba(var(--v-theme-primary), 0.58);
}

.site-card-more {
  flex: 0 0 auto;
  margin-block-start: -4px;
  margin-inline-end: -6px;
  color: rgba(var(--v-theme-on-surface), 0.36);
}

.site-card-stats {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-block-start: 14px;
  padding-block-start: 11px;
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.06);
}

.site-stat-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-inline-size: 0;
}

.site-stat-label {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.5);
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
}

.site-stat-value {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.86);
  font-size: 11.5px;
  font-weight: 800;
  white-space: nowrap;
}

.site-stat-bar {
  flex: 1 1 auto;
  overflow: hidden;
  height: 5px;
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.06);
}

.site-stat-bar__fill {
  display: block;
  height: 100%;
  border-radius: inherit;
}

.site-stat-bar__fill--upload {
  background: linear-gradient(90deg, #8b7cf1, #6a5bd8);
}

.site-stat-bar__fill--download {
  background: linear-gradient(90deg, #f2b84b, #e69a16);
}

.site-card-foot {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-block-start: auto;
  padding-block-start: 11px;
}

.site-ratio {
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.05);
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 9.5px;
  font-weight: 800;
  white-space: nowrap;
}

.site-time {
  margin-inline-start: auto;
  color: rgba(var(--v-theme-on-surface), 0.42);
  font-size: 9.5px;
  font-weight: 600;
  white-space: nowrap;
}

.site-quick-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 1px;
  margin-inline-end: -4px;
  opacity: 0.55;
}

.site-card:hover .site-quick-actions {
  opacity: 1;
}

.site-test-dot {
  border-radius: 999px;
  block-size: 7px;
  inline-size: 7px;
}

.site-test-dot.success {
  background: rgb(var(--v-theme-success));
  box-shadow: 0 0 0 3px rgba(var(--v-theme-success), 0.14);
}

.site-test-dot.warning {
  background: rgb(var(--v-theme-warning));
  box-shadow: 0 0 0 3px rgba(var(--v-theme-warning), 0.14);
}

.site-test-dot.error {
  background: rgb(var(--v-theme-error));
  box-shadow: 0 0 0 3px rgba(var(--v-theme-error), 0.12);
}

.site-test-dot.secondary {
  background: rgba(var(--v-theme-on-surface), 0.36);
}

.site-card--sortable {
  cursor: move;
}
</style>
