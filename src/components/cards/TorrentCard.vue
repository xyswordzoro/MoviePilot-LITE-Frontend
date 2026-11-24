<script lang="ts" setup>
import type { PropType } from 'vue'
import { formatFileSize, formatDateDifference } from '@/@core/utils/formatters'
import api from '@/api'
import type { Context } from '@/api/types'
import { isNullOrEmptyObject } from '@/@core/utils'
import { getCachedSiteIcon } from '@/utils/siteIconCache'
import { buildTorrentSpecs } from '@/utils/torrentSpecs'
import { resolveTorrentTitle } from '@/utils/torrentTitle'
import { downloadedTorrentMap, markTorrentDownloaded } from '@/utils/torrentDownloadCache'
import { openSharedDialog } from '@/composables/useSharedDialog'

const AddDownloadDialog = defineAsyncComponent(() => import('../dialog/AddDownloadDialog.vue'))
const TorrentMoreSourcesDialog = defineAsyncComponent(() => import('../dialog/TorrentMoreSourcesDialog.vue'))

// 输入参数
const props = defineProps({
  torrent: Object as PropType<Context>,
  more: Array as PropType<Context[]>,
  width: String,
  height: String,
})

// 种子信息
const torrent = ref(props.torrent?.torrent_info)

// 媒体信息
const media = ref(props.torrent?.media_info)

// 识别元数据
const meta = ref(props.torrent?.meta_info)

// 当前下载项
const downloadItem = ref(props.torrent)

// 站点图标
const siteIcons = ref<Record<number, string>>({})

const isDownloaded = computed(() => Boolean(torrent.value?.enclosure && downloadedTorrentMap[torrent.value.enclosure]))

// 精简后的关键规格（分辨率/编码/来源/字幕等），避免整排彩色标签
const specInfo = computed(() => buildTorrentSpecs(torrent.value, meta.value))

// 站点发布名常为英文，优先显示中文作品名
const displayTitle = computed(() => resolveTorrentTitle(media.value, meta.value, torrent.value))

// 标题右侧的季集提示，例如「第 13 集」「第 1-219 集」
const episodeLabel = computed(() => {
  const text = meta.value?.season_episode
  if (!text) return ''
  const match = text.match(/^S(\d+)(?:\s*E(\d+)(?:\s*-\s*E?(\d+))?)?$/i)
  if (!match) return ''
  const [, season, start, end] = match
  if (start && end) return `第 ${Number(start)}-${Number(end)} 集`
  if (start) return `第 ${Number(start)} 集`
  return `第 ${Number(season)} 季`
})

// 添加下载成功
function addDownloadSuccess(url: string) {
  markTorrentDownloaded(url)
}

// 添加下载失败
function addDownloadError(error: string) {
  console.error(error)
}

// 查询站点图标
async function getSiteIcon(site: number | undefined) {
  if (!site) return

  try {
    siteIcons.value[site] = await getCachedSiteIcon(site, async () => {
      try {
        const response = await api.get(`site/icon/${site}`)

        return response?.data?.icon || ''
      } catch (error) {
        console.error(error)
        return ''
      }
    })
  } catch (error) {
    console.error(error)
    siteIcons.value[site] = ''
  }
}

// 询问并添加下载
async function handleAddDownload(item: Context | null = null) {
  if (item && !isNullOrEmptyObject(item)) {
    downloadItem.value = item
  }
  const downloadTitle = resolveTorrentTitle(
    downloadItem.value?.media_info,
    downloadItem.value?.meta_info,
    downloadItem.value?.torrent_info,
  )
  // 打开下载对话框
  openSharedDialog(
    AddDownloadDialog,
    {
      title: [downloadTitle, downloadItem.value?.meta_info?.season_episode].filter(Boolean).join(' '),
      media: downloadItem.value?.media_info,
      torrent: downloadItem.value?.torrent_info,
    },
    {
      done: addDownloadSuccess,
      error: addDownloadError,
    },
    { closeOn: ['close', 'done', 'error'] },
  )
}

// 打开种子详情页面
function openTorrentDetail(item: Context | null = null) {
  const pageUrl = item && !isNullOrEmptyObject(item) ? item.torrent_info?.page_url : torrent.value?.page_url
  if (pageUrl) {
    window.open(pageUrl, '_blank')
  }
}

// 获取优惠类型样式
function getPromotionClass(downloadVolumeFactor: number | undefined, uploadVolumeFactor: number | undefined) {
  if (!downloadVolumeFactor) return 'bg-success'
  if (downloadVolumeFactor === 0) return 'bg-success'
  else if (downloadVolumeFactor < 1) return 'bg-orange'
  else if (uploadVolumeFactor !== undefined && uploadVolumeFactor > 1) return 'bg-purple'
  else return ''
}

// 打开更多来源对话框
async function openMoreTorrentsDialog() {
  props.more?.forEach(t => {
    return getSiteIcon(t.torrent_info?.site)
  })
  openSharedDialog(
    TorrentMoreSourcesDialog,
    {
      items: props.more || [],
      siteIcons: siteIcons.value,
    },
    {
      download: handleAddDownload,
      detail: openTorrentDetail,
    },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

watch(
  () => props.torrent,
  value => {
    torrent.value = value?.torrent_info
    media.value = value?.media_info
    meta.value = value?.meta_info
    downloadItem.value = value
    getSiteIcon(value?.torrent_info?.site)
  },
  { immediate: true },
)
</script>

<template>
  <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
  <div class="torrent-card-hover-area h-full">
    <VCard
      :width="props.width || '100%'"
      :variant="isDownloaded ? 'outlined' : 'flat'"
      @click="handleAddDownload(props.torrent)"
      class="app-hover-lift-card h-full cursor-pointer d-flex flex-column overflow-hidden torrent-card"
      :class="{ 'border-success border-2 opacity-85': isDownloaded }"
      hover
    >
      <div class="card-body pa-3 d-flex flex-column h-100">
        <!-- 集数 + 更多来源 + 促销 -->
        <div class="card-top d-flex align-center">
          <VChip
            v-if="meta?.season_episode"
            class="chip-season font-weight-bold"
            size="x-small"
            variant="flat"
          >
            {{ meta.season_episode }}
          </VChip>
          <VSpacer />
          <VBtn
            v-if="props.more && props.more.length > 0"
            size="x-small"
            variant="text"
            color="primary"
            class="more-sources-btn pa-0"
            @click.stop="openMoreTorrentsDialog"
          >
            <VIcon icon="mdi-layers-outline" size="13" class="me-1" />
            更多 {{ props.more.length }}
          </VBtn>
          <VChip
            v-if="torrent?.downloadvolumefactor !== 1 || torrent?.uploadvolumefactor !== 1"
            class="promo-chip text-white"
            :class="getPromotionClass(torrent?.downloadvolumefactor, torrent?.uploadvolumefactor)"
            size="x-small"
            variant="flat"
            :title="torrent?.volume_factor"
          >
            {{ torrent?.volume_factor }}
          </VChip>
        </div>

        <!-- 标题 + 季集 -->
        <div class="card-title text-truncate" :title="`${displayTitle} ${episodeLabel}`.trim()">
          {{ displayTitle }}
          <span v-if="episodeLabel" class="episode-name">{{ episodeLabel }}</span>
        </div>

        <!-- 关键规格 -->
        <div class="spec-row d-flex flex-wrap align-center">
          <VChip
            v-for="spec in specInfo.specs"
            :key="spec.text"
            class="spec-chip"
            :class="`spec-${spec.tone}`"
            size="x-small"
            variant="flat"
          >
            {{ spec.text }}
          </VChip>
          <span v-if="specInfo.extra" class="spec-more">+{{ specInfo.extra }}</span>
        </div>

        <!-- 站点 / 做种 / 大小 / 时间 -->
        <div class="card-meta mt-auto d-flex align-center">
          <span class="site text-truncate">{{ torrent?.site_name }}</span>
          <span class="seed">↑ {{ torrent?.seeders ?? 0 }}</span>
          <span class="peer">↓ {{ torrent?.peers ?? 0 }}</span>
          <VSpacer />
          <span v-if="torrent?.size" class="size">{{ formatFileSize(torrent.size) }}</span>
          <span v-if="torrent?.pubdate" class="time">{{ formatDateDifference(torrent.pubdate) }}</span>
          <VBtn
            icon
            size="x-small"
            variant="text"
            class="detail-btn"
            title="查看详情"
            @click.stop="openTorrentDetail()"
          >
            <VIcon icon="mdi-information-outline" size="14" />
          </VBtn>
        </div>
      </div>
    </VCard>
  </div>
</template>

<style scoped>
.torrent-card-hover-area {
  inline-size: 100%;
}

.torrent-card {
  border: var(--app-card-light-border);
  min-block-size: 150px;
}

.torrent-card-hover-area:hover .torrent-card {
  border-color: rgba(var(--v-theme-primary), 0.3);
  transform: translate3d(0, -0.25rem, 0);
}

.card-body {
  gap: 10px;
  padding: 14px !important;
}

.chip-season {
  background-color: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
  font-size: 11px;
  letter-spacing: 0;
}

.card-title {
  color: rgba(var(--v-theme-on-surface), 0.96);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.25;
}

.episode-name {
  color: rgba(var(--v-theme-on-surface), 0.56);
  font-size: 12.5px;
  font-weight: 400;
}

.spec-row {
  gap: 5px;
}

.spec-chip,
.promo-chip {
  block-size: 19px;
  font-size: 11px !important;
  letter-spacing: 0;
  padding-inline: 7px !important;
}

.spec-resolution {
  background: rgba(255, 179, 0, 0.16) !important;
  color: #b7791f !important;
  font-weight: 600;
}

.spec-subtitle {
  background: rgba(46, 158, 85, 0.12) !important;
  color: #2e9e55 !important;
}

.spec-codec,
.spec-source,
.spec-plain {
  background: rgba(var(--v-theme-on-surface), 0.06) !important;
  color: rgba(var(--v-theme-on-surface), 0.72) !important;
}

.spec-more {
  border: 1px dashed rgba(var(--v-theme-on-surface), 0.22);
  border-radius: 5px;
  color: rgba(var(--v-theme-on-surface), 0.56);
  font-size: 11px;
  line-height: 17px;
  padding-inline: 6px;
}

.card-meta {
  border-block-start: 1px dashed rgba(var(--v-theme-on-surface), 0.12);
  color: rgba(var(--v-theme-on-surface), 0.56);
  font-size: 11.5px;
  gap: 8px;
  padding-block-start: 8px;
}

.site {
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-weight: 500;
  max-inline-size: 4.5rem;
}

.seed {
  color: #2e9e55;
  font-weight: 600;
  white-space: nowrap;
}

.peer {
  color: rgba(var(--v-theme-on-surface), 0.56);
  white-space: nowrap;
}

.size {
  color: rgba(var(--v-theme-on-surface), 0.88);
  font-weight: 600;
  white-space: nowrap;
}

.time {
  white-space: nowrap;
}

.detail-btn {
  block-size: 18px;
  inline-size: 18px;
  opacity: 0.45;
}

.torrent-card:hover .detail-btn {
  opacity: 1;
}

.more-sources-btn {
  font-size: 11px !important;
  letter-spacing: 0;
}

.bg-success {
  background-color: #2e9e55;
}

.bg-orange {
  background-color: #ea8a00;
}

.bg-purple {
  background-color: #9c27b0;
}

/* 深色主题下规格标签着色；用 data-theme 属性 + :deep 避免 :global 编译成裸 .v-theme--dark 污染全局 */
:deep(html[data-theme='dark'] .spec-resolution) {
  color: #e8b04a !important;
}

:deep(html[data-theme='dark'] .spec-subtitle) {
  color: #63c987 !important;
}
</style>
