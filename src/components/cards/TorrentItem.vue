<script lang="ts" setup>
import type { PropType } from 'vue'
import { formatFileSize, formatDateDifference } from '@/@core/utils/formatters'
import type { Context } from '@/api/types'
import { buildTorrentSpecs } from '@/utils/torrentSpecs'
import { resolveTorrentTitle } from '@/utils/torrentTitle'
import { downloadedTorrentMap, markTorrentDownloaded } from '@/utils/torrentDownloadCache'
import { openSharedDialog } from '@/composables/useSharedDialog'

const AddDownloadDialog = defineAsyncComponent(() => import('../dialog/AddDownloadDialog.vue'))

// 输入参数
const props = defineProps({
  torrent: Object as PropType<Context>,
})

// 种子信息
const torrent = ref(props.torrent?.torrent_info)

// 媒体信息
const media = ref(props.torrent?.media_info)

// 识别元数据
const meta = ref(props.torrent?.meta_info)

const isDownloaded = computed(() => Boolean(torrent.value?.enclosure && downloadedTorrentMap[torrent.value.enclosure]))

// 精简后的关键规格（分辨率/编码/来源/字幕等），避免整排彩色标签
const specInfo = computed(() => buildTorrentSpecs(torrent.value, meta.value))

// 站点发布名常为英文，优先显示中文作品名
const displayTitle = computed(() => resolveTorrentTitle(media.value, meta.value, torrent.value))

// 获取优惠类型样式
function getPromotionClass(downloadVolumeFactor: number | undefined, uploadVolumeFactor: number | undefined) {
  if (!downloadVolumeFactor) return 'bg-success'
  if (downloadVolumeFactor === 0) return 'bg-success'
  else if (downloadVolumeFactor < 1) return 'bg-orange'
  else if (uploadVolumeFactor !== undefined && uploadVolumeFactor > 1) return 'bg-purple'
  else return ''
}

// 询问并添加下载
async function handleAddDownload() {
  // 打开下载对话框
  openSharedDialog(
    AddDownloadDialog,
    {
      title: `${displayTitle.value} ${meta.value?.season_episode || ''}`,
      media: media.value,
      torrent: torrent.value,
    },
    {
      done: addDownloadSuccess,
      error: addDownloadError,
    },
    { closeOn: ['close', 'done', 'error'] },
  )
}

// 添加下载成功
function addDownloadSuccess(url: string) {
  markTorrentDownloaded(url)
}

// 添加下载失败
function addDownloadError(error: string) {
  console.error(error)
}

// 打开种子详情页面
function openTorrentDetail() {
  if (torrent.value?.page_url) {
    window.open(torrent.value.page_url, '_blank')
  }
}

watch(
  () => props.torrent,
  value => {
    torrent.value = value?.torrent_info
    media.value = value?.media_info
    meta.value = value?.meta_info
  },
  { immediate: true },
)
</script>

<template>
  <div
    class="torrent-row"
    :class="{ 'is-downloaded': isDownloaded }"
    :title="torrent?.title"
    @click="handleAddDownload"
  >
    <div class="ep-cell">
      <span v-if="meta?.season_episode" class="chip-season">{{ meta.season_episode }}</span>
      <span class="ep-name text-truncate">{{ displayTitle }}</span>
      <span
        v-if="torrent?.downloadvolumefactor !== 1 || torrent?.uploadvolumefactor !== 1"
        class="promo-sm text-white"
        :class="getPromotionClass(torrent?.downloadvolumefactor, torrent?.uploadvolumefactor)"
        :title="torrent?.volume_factor"
      >
        {{ torrent?.volume_factor }}
      </span>
    </div>

    <div class="spec-cell">
      <span
        v-for="spec in specInfo.specs"
        :key="spec.text"
        class="chip"
        :class="`chip-${spec.tone}`"
      >
        {{ spec.text }}
      </span>
      <span v-if="specInfo.extra" class="chip chip-more">+{{ specInfo.extra }}</span>
    </div>

    <span class="site-cell text-truncate">{{ torrent?.site_name }}</span>
    <span class="seed">↑ {{ torrent?.seeders ?? 0 }}</span>
    <span v-if="torrent?.size" class="size">{{ formatFileSize(torrent.size) }}</span>
    <span v-else class="size" />

    <span class="publish">
      <span v-if="torrent?.pubdate">{{ formatDateDifference(torrent.pubdate) }}</span>
      <VBtn
        icon
        size="x-small"
        variant="text"
        class="row-detail-btn"
        title="查看详情"
        @click.stop="openTorrentDetail"
      >
        <VIcon icon="mdi-information-outline" size="14" />
      </VBtn>
    </span>
  </div>
</template>

<style scoped>
.torrent-row {
  align-items: center;
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.06);
  cursor: pointer;
  display: grid;
  font-size: 12.5px;
  gap: 12px;
  grid-template-columns: 1.6fr 2.2fr 0.7fr 0.8fr 0.9fr 0.9fr;
  min-block-size: 38px;
  padding: 9px 14px;
}

.torrent-row:hover {
  background: rgba(var(--v-theme-primary), 0.05);
}

.torrent-row.is-downloaded {
  background: rgba(46, 158, 85, 0.08);
  box-shadow: inset 3px 0 0 #2e9e55;
}

.ep-cell {
  align-items: center;
  display: flex;
  gap: 8px;
  min-inline-size: 0;
}

.chip-season {
  background: rgba(var(--v-theme-primary), 0.12);
  border-radius: 6px;
  color: rgb(var(--v-theme-primary));
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 700;
  padding: 1px 7px;
  white-space: nowrap;
}

.ep-name {
  color: rgba(var(--v-theme-on-surface), 0.96);
  font-weight: 700;
}

.promo-sm {
  border-radius: 5px;
  flex-shrink: 0;
  font-size: 10.5px;
  font-weight: 700;
  padding: 0 5px;
}

.spec-cell {
  display: flex;
  gap: 5px;
  overflow: hidden;
  white-space: nowrap;
}

.chip {
  border-radius: 5px;
  font-size: 11px;
  padding: 1px 7px;
  white-space: nowrap;
}

.chip-resolution {
  background: rgba(255, 179, 0, 0.16);
  color: #b7791f;
  font-weight: 600;
}

.chip-subtitle {
  background: rgba(46, 158, 85, 0.12);
  color: #2e9e55;
}

.chip-codec,
.chip-source,
.chip-plain {
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.72);
}

.chip-more {
  background: transparent;
  border: 1px dashed rgba(var(--v-theme-on-surface), 0.22);
  color: rgba(var(--v-theme-on-surface), 0.56);
}

.site-cell {
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-weight: 500;
}

.seed {
  color: #2e9e55;
  font-weight: 600;
  white-space: nowrap;
}

.size {
  color: rgba(var(--v-theme-on-surface), 0.88);
  font-weight: 600;
  text-align: right;
  white-space: nowrap;
}

.publish {
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.56);
  display: flex;
  gap: 4px;
  white-space: nowrap;
}

.row-detail-btn {
  block-size: 20px;
  inline-size: 20px;
  margin-inline-start: auto;
  opacity: 0.35;
}

.torrent-row:hover .row-detail-btn {
  opacity: 1;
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
:deep(html[data-theme='dark'] .chip-resolution) {
  color: #e8b04a;
}

:deep(html[data-theme='dark'] .chip-subtitle) {
  color: #63c987;
}
</style>
