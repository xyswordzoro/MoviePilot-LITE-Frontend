<script lang="ts" setup>
import api from '@/api'
import type { ApiResponse, DownloadingInfo } from '@/api/types'
import { formatFileSize } from '@/@core/utils/formatters'
import { useI18n } from 'vue-i18n'

/** 卡片使用的下载任务信息，兼容接口已经返回但公共类型尚未声明的字段。 */
interface DownloadingCardInfo extends DownloadingInfo {
  site_name?: string
  trackers?: string[]
}

/** 正在下载任务卡片，负责展示任务状态并提供暂停、继续和删除操作。 */
const props = defineProps({
  info: Object as PropType<DownloadingCardInfo>,
  downloaderName: String,
  // 交由外层处理删除（外层需要提供「仅移除任务 / 连文件一起删」的选择）
  delegateDelete: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits<{ (e: 'delete', info: DownloadingCardInfo): void }>()

const { t } = useI18n()

// 卡片在删除成功后就地隐藏，等待外层轮询同步任务列表。
const cardState = ref(true)
const pendingAction = ref<'delete' | 'toggle' | null>(null)
const imageLoadError = ref(false)
const media = computed(() => props.info?.media ?? {})

watch(
  () => media.value.poster,
  () => {
    imageLoadError.value = false
  },
)

const hasPosterImage = computed(() => Boolean(media.value.poster && !imageLoadError.value))

const mediaTitle = computed(() => media.value.title || props.info?.name || props.info?.title || t('common.unknown'))

const episodeText = computed(() => {
  const recognizedEpisode = [media.value.season, media.value.episode].filter(Boolean).join(' ')
  return recognizedEpisode || props.info?.season_episode || ''
})

const titleMetaText = computed(() => [props.info?.year?.trim(), episodeText.value].filter(Boolean).join(' · '))

const mediaTypeText = computed(() => {
  const type = String(media.value.type || '').trim()
  if (type === '电影' || type.toLowerCase() === 'movie') return t('mediaType.movie')
  if (type === '电视剧' || type.toLowerCase() === 'tv') return t('mediaType.tv')
  if (type) return type
  if (media.value.season || media.value.episode || props.info?.season_episode) return t('mediaType.tv')
  return media.value.title ? t('mediaType.movie') : ''
})

const mediaTypeIcon = computed(() => {
  const type = String(media.value.type || '')
    .trim()
    .toLowerCase()
  if (type === '电影' || type === 'movie') return 'mdi-movie-outline'
  if (type === '电视剧' || type === 'tv') return 'mdi-television-classic'
  return 'mdi-play-box-outline'
})

const progressValue = computed(() => {
  const progress = Number(props.info?.progress ?? 0)
  if (!Number.isFinite(progress)) return 0
  return Math.min(Math.max(progress, 0), 100)
})

const progressText = computed(() => `${Math.round(progressValue.value)}%`)
const sizeText = computed(() => formatFileSize(props.info?.size || 0))
const downloaderText = computed(() => props.downloaderName?.trim() || t('downloading.unknownDownloader'))

/** 上传速率非零说明任务在做种，用于把「已下完」细分为做种中与已完成。 */
const hasUploadRate = computed(() => {
  const text = String(props.info?.upspeed || '').trim()
  return text !== '' && !/^0(\.0+)?\s*[KMGTP]?i?B?(\/s)?$/i.test(text)
})

/** 任务状态归类：后端只有 downloading/paused/completed，做种中靠「已下完且仍有上传」区分。 */
const stateKey = computed<'downloading' | 'paused' | 'seeding' | 'done'>(() => {
  const state = String(props.info?.state || '').toLowerCase()
  if (state === 'paused') return 'paused'
  if (progressValue.value >= 99.9) return hasUploadRate.value ? 'seeding' : 'done'
  if (state === 'completed') return 'done'
  return 'downloading'
})

const stateText = computed(() => {
  const map = {
    downloading: 'tabDownloading',
    paused: 'tabPaused',
    seeding: 'tabSeeding',
    done: 'tabDone',
  } as const
  return t(`downloading.${map[stateKey.value]}`)
})

/** 进度条配色：下载中为品牌紫，做种/已完成为绿色，暂停为黄色。 */
const barClass = computed(() =>
  stateKey.value === 'paused' ? 'is-paused' : stateKey.value === 'downloading' ? 'is-downloading' : 'is-done',
)

/** 从 Tracker 地址中仅提取可展示的主机名，避免暴露路径、查询参数或 passkey。 */
function getTrackerHostname(tracker?: string) {
  if (!tracker) return ''
  try {
    return new URL(tracker).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

const sourceSiteText = computed(() => {
  const siteName = String(props.info?.site_name || media.value.site_name || '').trim()
  if (siteName) return siteName
  return props.info?.trackers?.map(getTrackerHostname).find(Boolean) || ''
})

// 下载状态跟随轮询数据变化，操作成功时也会立即响应。
const isDownloading = ref(props.info?.state === 'downloading')

watch(
  () => props.info?.state,
  newValue => {
    isDownloading.value = newValue === 'downloading'
  },
)

/** 暂停或继续当前任务，并防止请求完成前重复触发。 */
async function toggleDownload() {
  if (pendingAction.value) return

  const operation = isDownloading.value ? 'stop' : 'start'
  pendingAction.value = 'toggle'
  try {
    const result: ApiResponse<unknown> = await api.get(`download/${operation}/${props.info?.hash}`, {
      params: {
        name: props.downloaderName,
      },
    })

    if (result.success) isDownloading.value = !isDownloading.value
  } catch (error) {
    console.error(error)
  } finally {
    pendingAction.value = null
  }
}

/** 删除当前下载任务，并仅在业务请求成功后隐藏卡片。 */
async function deleteDownload() {
  if (pendingAction.value) return

  if (props.delegateDelete) {
    // 外层负责确认删除范围并调用接口
    if (props.info) emit('delete', props.info)
    return
  }

  pendingAction.value = 'delete'
  try {
    const result: ApiResponse<unknown> = await api.delete(`download/${props.info?.hash}`, {
      params: { name: props.downloaderName },
    })
    if (result.success) cardState.value = false
  } catch (error) {
    console.error(error)
  } finally {
    pendingAction.value = null
  }
}
</script>

<template>
  <VHover>
    <template #default="hover">
      <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
      <div v-if="cardState" v-bind="hover.props" class="downloading-card-hover-area h-full">
        <div
          class="downloading-card-shell app-hover-lift-card h-full"
          :class="{ 'app-hover-lift-card--hovering': hover.isHovering }"
        >
          <VCard
            :key="props.info?.hash"
            class="downloading-card h-full"
            :class="{ 'downloading-card--no-image': !hasPosterImage }"
            flat
          >
            <div class="downloading-card__poster">
              <VImg
                v-if="hasPosterImage"
                :src="media.poster"
                class="downloading-card__image"
                cover
                position="center"
                @error="imageLoadError = true"
              >
                <template #placeholder>
                  <VSkeletonLoader class="downloading-card__image-loader h-full" />
                </template>
              </VImg>
              <!-- 没有海报时用渐变占位并压上标题，避免左侧留白 -->
              <span v-else class="downloading-card__poster-name">{{ mediaTitle }}</span>
            </div>

            <VCardText class="downloading-card__body">
              <div class="downloading-card__heading">
                <span class="downloading-card__title" :title="mediaTitle">{{ mediaTitle }}</span>
                <span v-if="titleMetaText" class="downloading-card__title-meta">{{ titleMetaText }}</span>
              </div>

              <div class="downloading-card__torrent-title" :title="props.info?.title">
                {{ props.info?.title || t('common.unknown') }}
              </div>

              <div class="downloading-card__chips">
                <VChip v-if="mediaTypeText" :prepend-icon="mediaTypeIcon" size="x-small" variant="tonal">
                  {{ mediaTypeText }}
                </VChip>
                <VChip prepend-icon="mdi-harddisk" size="x-small" variant="tonal">{{ sizeText }}</VChip>
                <VChip v-if="sourceSiteText" prepend-icon="mdi-web" size="x-small" variant="tonal">
                  {{ sourceSiteText }}
                </VChip>
                <VChip prepend-icon="mdi-download-network-outline" size="x-small" variant="tonal">
                  {{ downloaderText }}
                </VChip>
              </div>

              <div class="downloading-card__progress">
                <i class="downloading-card__dot" :class="`is-${stateKey}`" />
                <span class="downloading-card__state-text">{{ stateText }}</span>
                <span class="downloading-card__percent">{{ progressText }}</span>

                <VCardActions class="downloading-card__actions pa-0">
                  <VBtn
                    :aria-label="isDownloading ? t('common.pause') : t('common.download')"
                    :disabled="pendingAction === 'delete'"
                    :loading="pendingAction === 'toggle'"
                    color="primary"
                    icon
                    rounded="circle"
                    size="small"
                    variant="tonal"
                    @click="toggleDownload"
                  >
                    <VIcon :icon="isDownloading ? 'mdi-pause' : 'mdi-play'" size="16" />
                    <VTooltip activator="parent" location="top">
                      {{ isDownloading ? t('common.pause') : t('common.download') }}
                    </VTooltip>
                  </VBtn>
                  <VBtn
                    :aria-label="t('common.delete')"
                    :disabled="pendingAction === 'toggle'"
                    :loading="pendingAction === 'delete'"
                    color="error"
                    icon
                    rounded="circle"
                    size="small"
                    variant="outlined"
                    @click="deleteDownload"
                  >
                    <VIcon icon="mdi-trash-can-outline" size="16" />
                    <VTooltip activator="parent" location="top">{{ t('common.delete') }}</VTooltip>
                  </VBtn>
                </VCardActions>
              </div>

              <div
                class="downloading-card__bar"
                role="progressbar"
                :aria-label="t('common.download')"
                :aria-valuenow="Math.round(progressValue)"
                aria-valuemin="0"
                aria-valuemax="100"
              >
                <i :class="barClass" :style="{ width: `${progressValue}%` }" />
              </div>
            </VCardText>
          </VCard>
        </div>
      </div>
    </template>
  </VHover>
</template>

<style lang="scss" scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.downloading-card-hover-area {
  block-size: 100%;
  container-type: inline-size;
  inline-size: 100%;
}

.downloading-card-shell {
  border-radius: var(--app-surface-radius);
}

.downloading-card {
  display: flex;
  gap: 10px;
  min-block-size: 130px;
  padding: 10px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.09);
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  transition: border-color 0.15s ease;
}

.downloading-card:hover {
  border-color: rgba(var(--v-theme-primary), 0.32);
}

.downloading-card__poster {
  position: relative;
  display: flex;
  overflow: hidden;
  flex: 0 0 82px;
  align-items: flex-end;
  align-self: flex-start;
  border-radius: 10px;
  background: linear-gradient(160deg, #8b5cf6, #ec4899);
  block-size: 110px;
  inline-size: 82px;
}

.downloading-card__image,
.downloading-card__image-loader {
  position: absolute;
  block-size: 100%;
  inline-size: 100%;
  inset: 0;
}

.downloading-card__poster-name {
  position: relative;
  overflow: hidden;
  inline-size: 100%;
  padding: 5px 6px;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.55));
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.5);
  white-space: nowrap;
}

.downloading-card__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-inline-size: 0;
  padding: 0 !important;
}

.downloading-card__heading {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-inline-size: 0;
}

.downloading-card__title {
  overflow: hidden;
  min-inline-size: 0;
  color: rgba(var(--v-theme-on-surface), 0.92);
  font-size: 14px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.downloading-card__title-meta {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.45);
  font-size: 12px;
  white-space: nowrap;
}

.downloading-card__torrent-title {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.42);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.downloading-card__chips {
  display: flex;
  min-inline-size: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.downloading-card__chips :deep(.v-chip) {
  flex: 0 1 auto;
  min-inline-size: 0;
  max-inline-size: 100%;
  block-size: 19px;
  font-size: 11px;
  font-weight: 600;
}

.downloading-card__chips :deep(.v-chip__content) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.downloading-card__progress {
  display: flex;
  align-items: center;
  gap: 6px;
  min-inline-size: 0;
  color: rgba(var(--v-theme-on-surface), 0.5);
  font-size: 12px;
}

.downloading-card__dot {
  flex: 0 0 auto;
  border-radius: 50%;
  block-size: 6px;
  inline-size: 6px;
}

.downloading-card__dot.is-downloading {
  background: rgb(var(--v-theme-info));
}

.downloading-card__dot.is-paused {
  background: rgb(var(--v-theme-warning));
}

.downloading-card__dot.is-seeding,
.downloading-card__dot.is-done {
  background: rgb(var(--v-theme-success));
}

.downloading-card__state-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.downloading-card__percent {
  flex: 0 0 auto;
  margin-inline-start: auto;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}

.downloading-card__bar {
  overflow: hidden;
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.08);
  block-size: 5px;
}

.downloading-card__bar > i {
  display: block;
  border-radius: 999px;
  block-size: 100%;
  transition: width 0.3s ease;
}

.downloading-card__bar > i.is-downloading {
  background: linear-gradient(90deg, #8b6bff, #b39dff);
}

.downloading-card__bar > i.is-done {
  background: linear-gradient(90deg, #34d399, #10b981);
}

.downloading-card__bar > i.is-paused {
  background: linear-gradient(90deg, #fbbf24, #f59e0b);
}

.downloading-card__actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  margin-inline-start: 6px;
}

.downloading-card__actions :deep(.v-btn) {
  block-size: 26px;
  inline-size: 26px;
}

@container (width <= 22rem) {
  .downloading-card__poster {
    block-size: 96px;
    inline-size: 70px;
  }

  .downloading-card__title {
    font-size: 13px;
  }
}
</style>
