<script lang="ts" setup>
import api from '@/api'
import type { Site, SiteStatistic, SiteUserData } from '@/api/types'
import SiteCard from '@/components/cards/SiteCard.vue'
import NoDataFound from '@/components/states/NoDataFound.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import { useDynamicButton, type DynamicButtonMenuItem } from '@/composables/useDynamicButton'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'
import { formatFileSize, formatDateDifference } from '@/@core/utils/formatters'
import { usePWA } from '@/composables/usePWA'
import { useToast } from 'vue-toastification'
import { useKeepAliveRefresh, type KeepAliveRefreshContext } from '@/composables/useKeepAliveRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useUserStore } from '@/stores'
import { buildUserPermissionContext, hasPermission } from '@/utils/permission'

// 国际化
const { t } = useI18n()

// 提示框
const $toast = useToast()

// 路由
const route = useRoute()
const display = useDisplay()

// APP 模式检测
const { appMode } = usePWA()
const userStore = useUserStore()
const canManage = computed(() =>
  hasPermission(buildUserPermissionContext(userStore.superUser, userStore.permissions), 'manage'),
)

// 站点弹窗不是首屏必需，打开对应功能时再加载。
const SiteAddEditDialog = defineAsyncComponent(() => import('@/components/dialog/SiteAddEditDialog.vue'))
const SiteStatisticsDialog = defineAsyncComponent(() => import('@/components/dialog/SiteStatisticsDialog.vue'))
const SiteImportDialog = defineAsyncComponent(() => import('@/components/dialog/SiteImportDialog.vue'))

// 站点列表
const siteList = ref<Site[]>([])

// 站点数据列表
const userDataList = ref<SiteUserData[]>([])

// 站点统计数据列表
const siteStatsList = ref<Record<string, SiteStatistic>>({})

// 是否刷新过
const isRefreshed = ref(false)

// 是否加载中
const loading = ref(false)

// 首次加载失败时保留独立错误态，避免把网络异常显示成空站点。
const loadError = ref(false)

// 顶部汇总
const siteStatusCounts = computed(() => {
  const counts = { connected: 0, slow: 0, failed: 0, unknown: 0 }
  siteList.value.forEach(site => {
    const status = getConnectionStatus(site.domain) as keyof typeof counts
    counts[status] += 1
  })
  return counts
})

const siteSummary = computed(() => ({
  total: siteList.value.length,
  upload: userDataList.value.reduce((total, item) => total + (item.upload || 0), 0),
  download: userDataList.value.reduce((total, item) => total + (item.download || 0), 0),
  ...siteStatusCounts.value,
}))

const lastCheckedText = computed(() => {
  const dates = Object.values(siteStatsList.value)
    .map(stats => stats.lst_mod_date)
    .filter((value): value is string => Boolean(value))
    .sort()

  if (!dates.length) return t('site.connectionUnknown')

  return formatDateDifference(dates[dates.length - 1])
})

// 用于拖拽排序的列表
const siteUserDataMap = computed<Record<string, SiteUserData | undefined>>(() => {
  const map: Record<string, SiteUserData | undefined> = {}

  userDataList.value.forEach(userData => {
    if (userData.domain) {
      map[userData.domain] = userData
    }
  })

  return map
})

// 获取站点列表数据
async function fetchData(context: KeepAliveRefreshContext = {}) {
  const showLoading = !context.silent || !isRefreshed.value

  try {
    if (showLoading) {
      loading.value = true
      loadError.value = false
    }

    const [sites] = await Promise.all([
      api.get<Site[], Site[]>('site/'),
      // 站点统计在列表请求期间并行预取，减少刷新时卡片分两轮明显重绘。
      fetchSiteStats(),
    ])
    siteList.value = sites
    isRefreshed.value = true
    loadError.value = false
  } catch (error) {
    console.error(error)
    if (!isRefreshed.value) {
      loadError.value = true
    }
  } finally {
    if (showLoading) {
      loading.value = false
    }
  }
}

// 获取站点最新数据
async function fetchUserData() {
  try {
    userDataList.value = await api.get('site/userdata/latest')
  } catch (error) {
    console.error(error)
  }
}

// 获取站点统计数据
async function fetchSiteStats() {
  try {
    // 使用批量接口一次性获取所有站点统计数据
    const stats: SiteStatistic[] = await api.get('site/statistic')

    // 将数组转换为以domain为键的对象
    const statsMap: Record<string, SiteStatistic> = {}
    stats.forEach(stat => {
      if (stat.domain) {
        statsMap[stat.domain] = stat
      }
    })
    siteStatsList.value = statsMap
  } catch (error) {
    console.error('Failed to fetch site statistics:', error)
    siteStatsList.value = {}
  }
}

// 根据站点统计数据判断连接状态
function getConnectionStatus(domain: string) {
  const stats = siteStatsList.value[domain]
  if (!stats || Object.keys(stats).length === 0) {
    return 'unknown'
  }
  if (stats.lst_state === 1) {
    return 'failed'
  } else if (stats.lst_state === 0) {
    if (!stats.seconds) return 'unknown'
    if (stats.seconds >= 5) return 'slow'
    return 'connected'
  }
  return 'unknown'
}

// 处理站点统计数据刷新请求
async function handleRefreshStats(domain?: string) {
  if (domain) {
    // 刷新特定站点的统计数据
    try {
      const stats = await api.get<SiteStatistic, SiteStatistic>(`site/statistic/${domain}`)
      siteStatsList.value[domain] = stats
    } catch (error) {
      console.error(`Failed to refresh stats for ${domain}:`, error)
    }
  } else {
    // 刷新所有站点统计数据
    await fetchSiteStats()
  }
}

// 更新站点事件时
function onSiteSave() {
  fetchData()
}

function openSiteAddDialog() {
  openSharedDialog(
    SiteAddEditDialog,
    { oper: 'add' },
    {
      save: onSiteSave,
    },
    { closeOn: ['close', 'save'] },
  )
}

function openSiteImportDialog() {
  openSharedDialog(
    SiteImportDialog,
    {},
    {
      'import-success': fetchData,
    },
    { closeOn: ['update:modelValue'] },
  )
}

function openSiteStatisticsDialog() {
  openSharedDialog(SiteStatisticsDialog, { sites: siteList.value }, {}, { closeOn: ['update:modelValue'] })
}

// 导出站点数据
async function exportSites() {
  try {
    // 获取所有站点数据
    const sites: Site[] = await api.get('site/')

    // 创建导出数据，只包含必要的字段
    const exportData = sites.map((site: Site) => ({
      name: site.name,
      domain: site.domain,
      url: site.url,
      rss: site.rss,
      downloader: site.downloader,
      cookie: site.cookie,
      apikey: site.apikey,
      token: site.token,
      ua: site.ua,
      proxy: site.proxy,
      filter: site.filter,
      render: site.render,
      public: site.public,
      note: site.note,
      timeout: site.timeout,
      limit_interval: site.limit_interval,
      limit_count: site.limit_count,
      limit_seconds: site.limit_seconds,
      is_active: site.is_active,
      pri: site.pri,
    }))

    // 创建Blob对象
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' })

    // 创建下载链接
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `sites_export_${new Date().toISOString().split('T')[0]}.json`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)

    // 显示成功提示
    $toast.success(t('site.messages.exportSuccess'))
  } catch (error) {
    console.error('Export sites failed:', error)
    $toast.error(t('site.messages.exportFailed'))
  }
}

// 加载时获取数据
onBeforeMount(() => {
  fetchData()
  fetchUserData()
})

useKeepAliveRefresh(async context => {
  if (loading.value) return

  await Promise.all([fetchData(context), fetchUserData()])
})

const shouldShowFloatingActions = computed(() => route.path === '/site' && isRefreshed.value && canManage.value)

// App 模式下将站点操作收纳到 Footer 动态菜单中，和插件页保持一致。
const siteDynamicMenuItems = computed<DynamicButtonMenuItem[]>(() => [
  {
    titleKey: 'site.actions.add',
    icon: 'mdi-web-plus',
    permission: 'manage',
    action: openSiteAddDialog,
  },
  {
    titleKey: 'site.actions.import',
    icon: 'mdi-import',
    permission: 'manage',
    action: openSiteImportDialog,
  },
  {
    titleKey: 'site.actions.export',
    icon: 'mdi-export',
    permission: 'manage',
    action: exportSites,
  },
  {
    titleKey: 'site.statistics',
    icon: 'mdi-chart-line',
    permission: 'manage',
    action: openSiteStatisticsDialog,
  },
])

// 使用动态按钮钩子
useDynamicButton({
  icon: 'mdi-web-plus',
  onClick: openSiteAddDialog,
  menuItems: siteDynamicMenuItems,
  permission: 'manage',
  show: computed(() => appMode.value && shouldShowFloatingActions.value),
})
</script>

<template>
  <div class="card-list-container">
    <!-- 页面标题、汇总与新增 -->
    <div class="site-page-head">
      <div>
        <VPageContentTitle :title="t('navItems.siteManager')" class="my-0 site-page-title" style="margin-block: 0" />
        <div class="site-page-sub">
          {{ t('site.siteCount', { count: siteSummary.total }) }} ·
          {{ t('site.lastCheckedAt', { time: lastCheckedText }) }}
        </div>
      </div>

      <div class="site-page-actions">
        <div class="site-summary">
          <span class="site-summary-chip">
            <i class="site-summary-dot site-summary-dot--ok"></i>
            {{ t('site.statusOk') }} <b>{{ siteSummary.connected }}</b>
          </span>
          <span class="site-summary-chip">
            <i class="site-summary-dot site-summary-dot--slow"></i>
            {{ t('site.statusSlow') }} <b>{{ siteSummary.slow }}</b>
          </span>
          <span v-if="siteSummary.failed" class="site-summary-chip">
            <i class="site-summary-dot site-summary-dot--failed"></i>
            {{ t('site.statusFailed') }} <b>{{ siteSummary.failed }}</b>
          </span>
          <span class="site-summary-chip">
            {{ t('site.totalUpload') }} <b>{{ formatFileSize(siteSummary.upload) }}</b>
          </span>
          <span class="site-summary-chip">
            {{ t('site.totalDownload') }} <b>{{ formatFileSize(siteSummary.download) }}</b>
          </span>
        </div>

        <VBtn
          v-if="canManage"
          variant="tonal"
          size="small"
          prepend-icon="mdi-import"
          @click="openSiteImportDialog"
        >
          {{ t('site.actions.import') }}
        </VBtn>
        <VBtn
          v-if="canManage"
          color="primary"
          size="small"
          prepend-icon="mdi-web-plus"
          @click="openSiteAddDialog"
        >
          {{ t('site.actions.add') }}
        </VBtn>
      </div>
    </div>

    <LoadingBanner v-if="!isRefreshed && !loadError" class="mt-12" />
    <ProgressiveCardGrid
      v-else-if="siteList.length > 0"
      :items="siteList"
      :get-item-key="item => item.id"
      :min-item-width="288"
      :gap="14"
      :estimated-item-height="178"
    >
      <template #default="{ item }">
        <SiteCard
          :site="item"
          :data="siteUserDataMap[item.domain]"
          :stats="siteStatsList[item.domain] || {}"
          :sortable="false"
          @remove="fetchData"
          @update="fetchData"
          @refresh-stats="handleRefreshStats"
        />
      </template>
    </ProgressiveCardGrid>
  </div>
  <NoDataFound
    v-if="loadError && !isRefreshed"
    error-code="500"
    :error-title="t('common.serverConnectionFailed')"
    :error-description="t('common.troubleshooting')"
  >
    <template #button>
      <VBtn color="primary" variant="tonal" @click="fetchData()">
        {{ t('common.retry') }}
      </VBtn>
    </template>
  </NoDataFound>
  <NoDataFound
    v-if="siteList.length === 0 && isRefreshed"
    error-code="404"
    :error-title="t('site.noSites')"
    :error-description="t('site.sitesWillBeShownHere')"
  />
  <!-- 新增站点按钮 -->
  <Teleport to="body" v-if="route.path === '/site'">
    <div v-if="shouldShowFloatingActions && !appMode && !display.mdAndUp.value" class="compact-fab-stack">
      <VFab
        icon="mdi-chart-line"
        color="info"
        variant="tonal"
        appear
        class="compact-fab compact-fab--secondary"
        @click="openSiteStatisticsDialog"
      />
      <VFab
        icon="mdi-export"
        color="warning"
        variant="tonal"
        appear
        class="compact-fab compact-fab--secondary"
        @click="exportSites"
      />
      <VFab
        icon="mdi-import"
        color="success"
        variant="tonal"
        appear
        class="compact-fab compact-fab--secondary"
        @click="openSiteImportDialog"
      />
      <VFab
        icon="mdi-web-plus"
        color="primary"
        appear
        class="compact-fab compact-fab--primary"
        @click="openSiteAddDialog"
      />
    </div>
  </Teleport>
</template>

<style scoped>
.site-page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  margin-block-end: 1rem;
}

.site-page-title {
  color: rgba(var(--v-theme-on-surface), 0.96);
  font-size: 1.5rem;
  font-weight: 800;
  letter-spacing: -0.01em;
}

.site-page-sub {
  margin-block-start: 0.35rem;
  color: rgba(var(--v-theme-on-surface), 0.56);
  font-size: 0.78rem;
  font-weight: 600;
}

.site-page-actions {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.site-summary {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin-inline-end: 0.35rem;
}

.site-summary-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  height: 1.9rem;
  padding-inline: 0.65rem;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 0.5rem;
  background: rgb(var(--v-theme-surface));
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 0.72rem;
  font-weight: 600;
  white-space: nowrap;
}

.site-summary-chip b {
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: 0.8rem;
}

.site-summary-dot {
  border-radius: 999px;
  block-size: 0.45rem;
  flex: 0 0 auto;
  inline-size: 0.45rem;
}

.site-summary-dot--ok {
  background: rgb(var(--v-theme-success));
}

.site-summary-dot--slow {
  background: rgb(var(--v-theme-warning));
}

.site-summary-dot--failed {
  background: rgb(var(--v-theme-error));
}

.site-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-block-end: 0.9rem;
  padding: 0.55rem 0.75rem;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 0.7rem;
  background: rgb(var(--v-theme-surface));
}

.site-search {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  min-inline-size: 14rem;
  height: 1.9rem;
  padding-inline: 0.6rem;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 0.45rem;
  background: rgba(var(--v-theme-on-surface), 0.02);
  color: rgba(var(--v-theme-on-surface), 0.5);
}

.site-search input {
  inline-size: 100%;
  border: 0;
  outline: 0;
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.86);
  font-size: 0.75rem;
}

.site-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  height: 1.9rem;
  padding-inline: 0.7rem;
  border: 0;
  border-radius: 0.45rem;
  background: rgba(var(--v-theme-on-surface), 0.055);
  color: rgba(var(--v-theme-on-surface), 0.62);
  cursor: pointer;
  font-size: 0.75rem;
  font-weight: 700;
}

.site-filter-chip em {
  color: rgba(var(--v-theme-on-surface), 0.4);
  font-size: 0.65rem;
  font-style: normal;
}

.site-filter-chip--active {
  background: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
}

.site-filter-chip--active em {
  color: rgb(var(--v-theme-primary));
}

.site-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  block-size: 1.9rem;
  inline-size: 1.9rem;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 0.45rem;
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.5);
  cursor: pointer;
}

.site-icon-btn--active,
.site-icon-btn--sorting {
  border-color: rgba(var(--v-theme-primary), 0.35);
  background: rgba(var(--v-theme-primary), 0.1);
  color: rgb(var(--v-theme-primary));
}

.site-toolbar-spacer {
  flex: 1;
}

.site-sort-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  height: 1.9rem;
  padding-inline: 0.7rem;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 0.45rem;
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.62);
  cursor: pointer;
  font-size: 0.75rem;
  font-weight: 700;
}

@media (width <= 1279px) {
  .site-summary {
    display: none;
  }
}
</style>
