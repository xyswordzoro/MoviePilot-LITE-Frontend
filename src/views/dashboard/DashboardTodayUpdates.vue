<script setup lang="ts">
import api from '@/api'
import noImage from '@images/no-image.jpeg'
import DashboardMediaState from '@/components/misc/DashboardMediaState.vue'
import DashboardRetryButton from '@/components/misc/DashboardRetryButton.vue'
import { useI18n } from 'vue-i18n'

// 今日更新条目，字段与 /dashboard/today 接口保持一致
interface TodayUpdateItem {
  id: number
  title: string
  type: string
  season: number | null
  year?: string | null
  tmdbid?: number | null
  image?: string | null
  episodes: number[]
  subtitle: string
}

interface TodayUpdatesPayload {
  date: string
  episode_count: number
  items: TodayUpdateItem[]
}

const props = defineProps({
  // 是否允许刷新数据
  allowRefresh: {
    type: Boolean,
    default: true,
  },
})

const { t } = useI18n()

// 今日更新的订阅内容
const items = ref<TodayUpdateItem[]>([])
// 今日更新的总集数
const episodeCount = ref(0)
// 数据对应的日期
const updatedDate = ref('')
// 首次加载状态
const isLoading = ref(true)
// 请求是否失败
const loadFailed = ref(false)
// 是否已经成功加载过一次
const hasLoaded = ref(false)

/** 查询今日更新的订阅内容（对接订阅日历）。 */
async function loadData() {
  if (!props.allowRefresh) return
  if (!hasLoaded.value) isLoading.value = true

  try {
    const response: TodayUpdatesPayload = await api.get('dashboard/today')
    items.value = response?.items ?? []
    episodeCount.value = response?.episode_count ?? 0
    updatedDate.value = response?.date ?? ''
    hasLoaded.value = true
    loadFailed.value = false
  } catch (error) {
    console.error(error)
    loadFailed.value = true
  } finally {
    isLoading.value = false
  }
}

/** 返回经过后端图片代理的海报地址。 */
function getPosterUrl(image?: string | null) {
  if (!image) return noImage

  return `${import.meta.env.VITE_API_BASE_URL}system/img/0?imgurl=${encodeURIComponent(image)}`
}

/** 海报右上角显示的集数标记，如 167、1-3。 */
function getEpisodeBadge(item: TodayUpdateItem) {
  const numbers = item.episodes ?? []
  if (!numbers.length) return ''
  if (numbers.length === 1) return String(numbers[0])

  const isContinuous = numbers.every((number, index) => index === 0 || number === numbers[index - 1] + 1)

  return isContinuous ? `${numbers[0]}-${numbers[numbers.length - 1]}` : numbers.join(',')
}

/** 已入库角标的悬浮提示，与订阅日历的入库进度文案保持一致。 */
function getLibraryTooltip(item: TodayUpdateItem) {
  const progress = item.total_episode
    ? ` (${item.library_episode ?? 0}/${item.total_episode})`
    : ''

  return `${t('calendar.currentEpisodeInLibrary')}${progress}`
}

onMounted(loadData)
onActivated(loadData)
</script>

<template>
  <div class="dashboard-today-stack" :class="{ 'dashboard-grid-fill': items.length > 0 }">
    <DashboardMediaState
      v-if="items.length === 0"
      :title="t('dashboard.todayUpdates')"
      :empty-text="t('dashboard.noTodayUpdates')"
      empty-icon="mdi-calendar-blank-outline"
      :loading="isLoading"
      :failed="loadFailed && !hasLoaded"
    >
      <template v-if="loadFailed" #append>
        <DashboardRetryButton :deferred="hasLoaded" :label="t('dashboard.staleData')" @retry="loadData" />
      </template>
    </DashboardMediaState>

    <VCard v-else class="dashboard-today-card dashboard-grid-fill">
      <VCardItem class="dashboard-today-header">
        <VCardTitle>{{ t('dashboard.todayUpdates') }}</VCardTitle>
        <VCardSubtitle v-if="updatedDate">{{ updatedDate }}</VCardSubtitle>
        <template #append>
          <div class="dashboard-today-actions">
            <VChip v-if="loadFailed" size="small" color="warning" variant="tonal" class="today-count-chip">
              {{ t('dashboard.staleData') }}
            </VChip>
            <VChip size="small" color="primary" variant="tonal" class="today-count-chip">
              <VIcon start icon="mdi-television-classic" size="14" />
              {{ t('dashboard.todayEpisodeCount', { count: episodeCount }) }}
            </VChip>
          </div>
        </template>
      </VCardItem>

      <VCardText class="dashboard-today-content">
        <div class="dashboard-today-grid">
          <div v-for="item in items" :key="item.id" class="today-update-item" :title="item.title">
            <div class="today-update-poster">
              <VImg :src="getPosterUrl(item.image)" aspect-ratio="2/3" cover class="today-update-image">
                <template #placeholder>
                  <div class="w-full h-full">
                    <VSkeletonLoader class="object-cover aspect-w-2 aspect-h-3" />
                  </div>
                </template>
              </VImg>
              <span v-if="getEpisodeBadge(item)" class="today-episode-badge">{{ getEpisodeBadge(item) }}</span>
              <span v-if="item.in_library" class="today-library-dot" :title="getLibraryTooltip(item)">
                <VIcon icon="mdi-check" size="10" />
              </span>
            </div>
            <div class="today-update-title">{{ item.title }}</div>
          </div>
        </div>
      </VCardText>
    </VCard>
  </div>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.dashboard-today-stack {
  display: flex;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
}

.dashboard-today-stack > .dashboard-today-card {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
}

.dashboard-today-header {
  padding-block-end: 0.25rem;
}

.dashboard-today-actions {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.today-count-chip {
  font-weight: 600;
  letter-spacing: 0;
}

.dashboard-today-content {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 0;
  overflow: auto;
  padding-block-end: 0.6rem;
  scrollbar-width: none;
}

@supports not (scrollbar-width: none) {
  .dashboard-today-content::-webkit-scrollbar {
    display: none;
  }
}

.dashboard-today-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  align-content: start;
  gap: 14px 12px;
}

.today-update-item {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-inline-size: 0;
}

.today-update-poster {
  position: relative;
  overflow: hidden;
  border-radius: 10px;
  aspect-ratio: 2 / 3;
  background: rgba(var(--v-theme-on-surface), 0.04);
}

.today-update-image {
  block-size: 100%;
  inline-size: 100%;
}

.today-update-image :deep(.v-responsive__sizer) {
  padding-bottom: 150%;
}

/* 今日更新的集数角标，压在右上角，方便快速浏览 */
.today-episode-badge {
  position: absolute;
  inset-block-start: 6px;
  inset-inline-end: 6px;
  padding-block: 1px;
  padding-inline: 6px;
  border-radius: 999px;
  background: rgb(var(--v-theme-primary));
  color: #fff;
  font-size: 0.65rem;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}

/* 已入库标记：右下角绿点，与订阅日历的入库状态一致 */
.today-library-dot {
  position: absolute;
  inset-block-end: 6px;
  inset-inline-end: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: rgb(var(--v-theme-success));
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.28);
  color: #fff;
  block-size: 16px;
  inline-size: 16px;
}

.today-update-title {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: 0.8rem;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
