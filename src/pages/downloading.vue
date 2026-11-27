<script setup lang="ts">
import api from '@/api'
import type { DownloaderConf, DownloadingInfo } from '@/api/types'
import DownloadingCard from '@/components/cards/DownloadingCard.vue'
import NoDataFound from '@/components/states/NoDataFound.vue'
import { formatFileSize } from '@/@core/utils/formatters'
import { useUserStore } from '@/stores'
import { useI18n } from 'vue-i18n'

/** 下载任务，补充卡片需要的展示字段。 */
interface TaskInfo extends DownloadingInfo {
  downloader?: string
  site_name?: string
  tags?: string
  save_path?: string
  content_path?: string
  trackers?: string[]
  download_limit?: number
  upload_limit?: number
  ratio_limit?: number
}

type StateKey = 'all' | 'downloading' | 'paused' | 'seeding' | 'done'

const { t } = useI18n()
const userStore = useUserStore()

const ONLY_TAG_KEY = 'MP_DOWNLOAD_ONLY_TAG'
const REFRESH_MS = 5000

const tasks = ref<TaskInfo[]>([])
const downloaders = ref<DownloaderConf[]>([])
const stats = ref<{ download_speed: number; upload_speed: number; free_space: number } | null>(null)
const loaded = ref(false)
const stamp = ref('')

const stateFilter = ref<StateKey>('all')
const keyword = ref('')
const downloaderFilter = ref<string>('')
const sortBy = ref<'progress' | 'size' | 'speed' | 'name'>('progress')
const onlyTag = ref(localStorage.getItem(ONLY_TAG_KEY) === '1')
const autoRefresh = ref(true)

const batch = ref(false)
const selected = ref<Record<string, boolean>>({})

const detailTask = ref<TaskInfo | null>(null)
const deleteTarget = ref<TaskInfo | null>(null)
const deleteWithFiles = ref(false)
const pending = ref(false)

let timer: ReturnType<typeof setInterval> | undefined

/** 把 "12.3MB" 之类的速率文本换算为字节数，用于排序与做种判断。 */
function parseSpeed(text?: string): number {
  const matched = /^([\d.]+)\s*([KMGTP]?)B/i.exec(String(text || ''))
  if (!matched) return 0
  const scale: Record<string, number> = {
    '': 1,
    K: 1024,
    M: 1024 ** 2,
    G: 1024 ** 3,
    T: 1024 ** 4,
    P: 1024 ** 5,
  }
  return Number(matched[1]) * (scale[(matched[2] || '').toUpperCase()] ?? 1)
}

/** 速率文本补齐每秒单位。 */
function formatSpeed(value?: string | number): string {
  if (typeof value === 'number') return `${formatFileSize(value)}/s`
  const text = String(value || '0 B').trim()
  return /\/s$/i.test(text) ? text : `${text}/s`
}

/** 归一任务状态：后端只有 downloading/paused/completed，做种中靠「已下完且有上传」区分。 */
function bucketOf(task: TaskInfo): Exclude<StateKey, 'all'> {
  const state = String(task.state || '').toLowerCase()
  if (state === 'paused') return 'paused'
  if (Number(task.progress ?? 0) >= 99.9) return parseSpeed(task.upspeed) > 0 ? 'seeding' : 'done'
  if (state === 'completed') return 'done'
  return 'downloading'
}

/** 状态展示文案。 */
function stateLabel(task: TaskInfo): string {
  const key = bucketOf(task)
  const map: Record<string, string> = {
    downloading: 'tabDownloading',
    paused: 'tabPaused',
    seeding: 'tabSeeding',
    done: 'tabDone',
  }
  return t(`downloading.${map[key]}`)
}

const stateTabs = computed(() => [
  { key: 'all' as StateKey, label: t('downloading.tabAll') },
  { key: 'downloading' as StateKey, label: t('downloading.tabDownloading') },
  { key: 'paused' as StateKey, label: t('downloading.tabPaused') },
  { key: 'seeding' as StateKey, label: t('downloading.tabSeeding') },
  { key: 'done' as StateKey, label: t('downloading.tabDone') },
])

/** 管理员看全部任务，普通用户只看自己的。 */
const scopedTasks = computed(() => {
  if (userStore.superUser) return tasks.value
  const name = userStore.userName
  return tasks.value.filter(item => item.userid === name || item.username === name)
})

const counts = computed<Record<StateKey, number>>(() => {
  const result: Record<StateKey, number> = {
    all: scopedTasks.value.length,
    downloading: 0,
    paused: 0,
    seeding: 0,
    done: 0,
  }
  scopedTasks.value.forEach(item => {
    result[bucketOf(item)] += 1
  })
  return result
})

const visibleTasks = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  const list = scopedTasks.value.filter(item => {
    if (stateFilter.value !== 'all' && bucketOf(item) !== stateFilter.value) return false
    if (downloaderFilter.value && item.downloader !== downloaderFilter.value) return false
    if (!query) return true
    const haystack = [item.title, item.name, item.site_name, item.hash, item.downloader]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return haystack.includes(query)
  })
  return list.sort((a, b) => {
    if (sortBy.value === 'size') return Number(b.size || 0) - Number(a.size || 0)
    if (sortBy.value === 'speed') return parseSpeed(b.dlspeed) - parseSpeed(a.dlspeed)
    if (sortBy.value === 'name')
      return String(a.name || a.title || '').localeCompare(String(b.name || b.title || ''), 'zh-CN')
    return Number(b.progress || 0) - Number(a.progress || 0)
  })
})

/** 多下载器时按下载器分组，单下载器不额外占一行标题。 */
const groups = computed(() => {
  const map = new Map<string, TaskInfo[]>()
  visibleTasks.value.forEach(item => {
    const key = item.downloader || t('downloading.unknownDownloader')
    map.set(key, [...(map.get(key) || []), item])
  })
  return Array.from(map, ([name, list]) => ({ name, tasks: list }))
})

const downloaderOptions = computed(() => [
  { title: t('downloading.allDownloaders'), value: '' },
  ...downloaders.value.map(item => ({ title: `${item.name} · ${item.type || ''}`, value: item.name })),
])

const sortOptions = computed(() => [
  { title: t('downloading.sortProgress'), value: 'progress' },
  { title: t('downloading.sortSize'), value: 'size' },
  { title: t('downloading.sortSpeed'), value: 'speed' },
  { title: t('downloading.sortName'), value: 'name' },
])

const selectedHashes = computed(() => Object.keys(selected.value).filter(hash => selected.value[hash]))
const selectedCount = computed(() => selectedHashes.value.length)
const busyWithDialog = computed(() => Boolean(detailTask.value || deleteTarget.value))

/** 拉取全部下载器任务，include_all_tags 控制是否只看本系统创建的任务。 */
async function fetchTasks(force = false) {
  if (!force && !autoRefresh.value) return
  try {
    const [list, online] = await Promise.all([
      api.get('download/', {
        params: { status: 'all', include_all_tags: onlyTag.value ? 'false' : 'true' },
      }) as unknown as Promise<TaskInfo[]>,
      api.get('dashboard/downloader') as unknown as Promise<typeof stats.value>,
    ])
    tasks.value = Array.isArray(list) ? list : []
    stats.value = online || null
    stamp.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  } catch (error) {
    console.error(error)
  } finally {
    loaded.value = true
  }
}

/** 下载器列表用于筛选下拉。 */
async function fetchDownloaders() {
  try {
    downloaders.value = ((await api.get('download/clients')) as unknown as DownloaderConf[]) || []
  } catch (error) {
    console.error(error)
  }
}

/** 定时刷新：页面不可见、弹窗打开或批量选择时暂停。 */
function startPolling() {
  stopPolling()
  timer = setInterval(() => {
    if (document.hidden || busyWithDialog.value || batch.value) return
    if (!autoRefresh.value) return
    void fetchTasks(true)
  }, REFRESH_MS)
}

function stopPolling() {
  if (timer) {
    clearInterval(timer)
    timer = undefined
  }
}

/** 继续或暂停任务。 */
async function toggleTask(task: TaskInfo) {
  if (pending.value) return
  pending.value = true
  const action = String(task.state || '').toLowerCase() === 'downloading' ? 'stop' : 'start'
  try {
    await api.get(`download/${action}/${task.hash}`, { params: { name: task.downloader } })
    await fetchTasks(true)
  } catch (error) {
    console.error(error)
  } finally {
    pending.value = false
  }
}

/** 打开删除确认，范围由弹窗选择决定。 */
function askDelete(task: TaskInfo) {
  deleteTarget.value = task
  deleteWithFiles.value = false
}

/** 执行删除；默认仅移除任务，避免误删做种文件。 */
async function confirmDelete() {
  if (!deleteTarget.value || pending.value) return
  pending.value = true
  const target = deleteTarget.value
  try {
    await api.delete(`download/${target.hash}`, {
      params: { name: target.downloader, delete_file: deleteWithFiles.value },
    })
    deleteTarget.value = null
    await fetchTasks(true)
  } catch (error) {
    console.error(error)
  } finally {
    pending.value = false
  }
}

/** 批量操作：逐个任务调用单任务接口。 */
async function bulkAction(action: 'start' | 'stop' | 'delete') {
  if (!selectedCount.value || pending.value) return
  pending.value = true
  const hashes = [...selectedHashes.value]
  try {
    await Promise.all(
      hashes.map(hash => {
        const task = tasks.value.find(item => item.hash === hash)
        if (!task) return null
        if (action === 'delete') {
          return api.delete(`download/${hash}`, {
            params: { name: task.downloader, delete_file: false },
          })
        }
        return api.get(`download/${action}/${hash}`, { params: { name: task.downloader } })
      }),
    )
    selected.value = {}
    await fetchTasks(true)
  } catch (error) {
    console.error(error)
  } finally {
    pending.value = false
  }
}

function toggleSelect(hash?: string) {
  if (!hash) return
  selected.value = { ...selected.value, [hash]: !selected.value[hash] }
}

function selectAllVisible() {
  const next: Record<string, boolean> = {}
  const allSelected = visibleTasks.value.every(item => item.hash && selected.value[item.hash])
  visibleTasks.value.forEach(item => {
    if (item.hash) next[item.hash] = !allSelected
  })
  selected.value = next
}

/** 卡片点击：批量模式下切换选中，否则打开详情；点按钮不触发详情。 */
function onCardClick(event: MouseEvent, task: TaskInfo) {
  const target = event.target as HTMLElement | null
  if (target?.closest('button, .v-btn')) return
  if (batch.value) {
    toggleSelect(task.hash)
    return
  }
  detailTask.value = task
}

watch(onlyTag, value => {
  localStorage.setItem(ONLY_TAG_KEY, value ? '1' : '0')
  void fetchTasks(true)
})

watch(batch, value => {
  if (!value) selected.value = {}
})

watch(autoRefresh, value => {
  if (value) {
    void fetchTasks(true)
    startPolling()
  } else {
    stopPolling()
  }
})

onMounted(async () => {
  await Promise.all([fetchDownloaders(), fetchTasks(true)])
  startPolling()
})

onBeforeUnmount(stopPolling)

onActivated(() => {
  void fetchTasks(true)
  startPolling()
})

onDeactivated(stopPolling)
</script>

<template>
  <div class="downloading-page">
    <!-- 顶栏：标题 + 状态胶囊 + 实时统计 + 搜索 + 更多 -->
    <div class="downloading-page__bar">
      <span class="text-h6 me-1">{{ t('downloading.manageTitle') }}</span>
      <VChip
        v-for="tab in stateTabs"
        :key="tab.key"
        :color="stateFilter === tab.key ? 'primary' : undefined"
        :variant="stateFilter === tab.key ? 'flat' : 'text'"
        size="small"
        class="me-1"
        @click="stateFilter = tab.key"
      >
        {{ tab.label }}
        <span class="ms-1 text-caption">{{ counts[tab.key] }}</span>
      </VChip>

      <VSpacer />

      <span class="text-caption text-medium-emphasis text-no-wrap">
        ↓ {{ formatSpeed(stats?.download_speed ?? 0) }} ↑ {{ formatSpeed(stats?.upload_speed ?? 0) }} 剩余
        {{ formatFileSize(stats?.free_space ?? 0) }}
      </span>

      <VTextField
        v-model="keyword"
        density="compact"
        variant="solo-filled"
        hide-details
        single-line
        :placeholder="t('downloading.searchPlaceholder')"
        prepend-inner-icon="mdi-magnify"
        class="downloading-page__search"
      />

      <VMenu :close-on-content-click="false" location="bottom end">
        <template #activator="{ props }">
          <VBtn v-bind="props" icon="mdi-dots-horizontal" variant="text" size="small" />
        </template>
        <VCard class="pa-3" min-width="248">
          <div class="text-caption text-medium-emphasis mb-1">{{ t('downloading.downloaderLabel') }}</div>
          <VSelect v-model="downloaderFilter" :items="downloaderOptions" density="compact" hide-details class="mb-2" />
          <div class="text-caption text-medium-emphasis mb-1">{{ t('downloading.sortLabel') }}</div>
          <VSelect v-model="sortBy" :items="sortOptions" density="compact" hide-details class="mb-2" />
          <VDivider class="my-2" />
          <div class="d-flex align-center justify-space-between">
            <span class="text-caption">{{ t('downloading.onlyTag') }}</span>
            <VSwitch v-model="onlyTag" density="compact" hide-details color="primary" />
          </div>
          <div class="d-flex align-center justify-space-between">
            <span class="text-caption">{{ t('downloading.autoRefresh') }}</span>
            <VSwitch v-model="autoRefresh" density="compact" hide-details color="primary" />
          </div>
          <VBtn block variant="tonal" class="mt-2" @click="batch = !batch">
            {{ batch ? t('downloading.exitBatch') : t('downloading.batchMode') }}
          </VBtn>
          <div class="text-caption text-medium-emphasis text-right mt-2">
            {{ t('downloading.updatedAt') }} {{ stamp || '--' }}
          </div>
        </VCard>
      </VMenu>
    </div>

    <!-- 批量操作条：仅在批量模式出现 -->
    <div v-if="batch" class="downloading-page__bulk">
      <span class="text-caption text-medium-emphasis">{{ t('downloading.selectedCount', { count: selectedCount }) }}</span>
      <VBtn size="small" variant="tonal" :disabled="!selectedCount" @click="bulkAction('start')">
        {{ t('downloading.resumeSelected') }}
      </VBtn>
      <VBtn size="small" variant="tonal" :disabled="!selectedCount" @click="bulkAction('stop')">
        {{ t('downloading.pauseSelected') }}
      </VBtn>
      <VBtn size="small" color="error" variant="tonal" :disabled="!selectedCount" @click="bulkAction('delete')">
        {{ t('downloading.deleteSelected') }}
      </VBtn>
      <VBtn size="small" variant="text" @click="selectAllVisible">{{ t('downloading.selectAll') }}</VBtn>
    </div>

    <template v-if="groups.length > 0">
      <div v-for="group in groups" :key="group.name" class="mb-4">
        <div v-if="groups.length > 1" class="downloading-page__group">
          <span class="font-weight-medium">{{ group.name }}</span>
          <VChip size="x-small" variant="tonal" class="ms-2">{{ group.tasks.length }}</VChip>
        </div>
        <div class="downloading-page__grid">
          <div
            v-for="task in group.tasks"
            :key="task.hash || task.title"
            class="downloading-page__cell"
            :class="{ 'downloading-page__cell--selected': selected[task.hash || ''] }"
            @click="onCardClick($event, task)"
          >
            <div v-if="batch" class="downloading-page__check">
              <VCheckboxBtn
                :model-value="Boolean(selected[task.hash || ''])"
                density="compact"
                hide-details
                @click.stop="toggleSelect(task.hash)"
              />
            </div>
            <DownloadingCard :info="task" :downloader-name="task.downloader" delegate-delete @delete="askDelete" />
          </div>
        </div>
      </div>
    </template>

    <NoDataFound
      v-else-if="loaded"
      error-code="404"
      :error-title="t('downloading.noTask')"
      :error-description="t('downloading.noTaskDescription')"
    />
    <LoadingBanner v-else class="mt-12" />

    <!-- 任务详情 -->
    <VDialog :model-value="Boolean(detailTask)" max-width="560" @update:model-value="detailTask = null">
      <VCard v-if="detailTask">
        <VCardItem>
          <VCardTitle class="text-body-2 text-wrap">{{ detailTask.title }}</VCardTitle>
          <template #append>
            <VBtn icon="mdi-close" variant="text" size="small" @click="detailTask = null" />
          </template>
        </VCardItem>
        <VDivider />
        <VCardText>
          <div class="downloading-page__kv">
            <span class="text-medium-emphasis">{{ t('downloading.fieldMedia') }}</span>
            <span>
              {{ detailTask.media?.title || detailTask.name || t('downloading.unboundMedia') }}
              <template v-if="detailTask.media?.tmdbid"> · TMDB {{ detailTask.media.tmdbid }}</template>
              <template v-if="detailTask.season_episode"> · {{ detailTask.season_episode }}</template>
            </span>
            <span class="text-medium-emphasis">{{ t('downloading.fieldStatus') }}</span>
            <span>{{ stateLabel(detailTask) }} · {{ Number(detailTask.progress ?? 0).toFixed(2) }}%</span>
            <span class="text-medium-emphasis">{{ t('downloading.fieldDownloader') }}</span>
            <span>{{ detailTask.downloader || '--' }}</span>
            <span class="text-medium-emphasis">{{ t('downloading.fieldSize') }}</span>
            <span>{{ formatFileSize(detailTask.size || 0) }}</span>
            <span class="text-medium-emphasis">{{ t('downloading.fieldSavePath') }}</span>
            <span class="text-wrap"><code>{{ detailTask.save_path || '--' }}</code></span>
            <span class="text-medium-emphasis">{{ t('downloading.fieldContentPath') }}</span>
            <span class="text-wrap"><code>{{ detailTask.content_path || '--' }}</code></span>
            <span class="text-medium-emphasis">{{ t('downloading.fieldSpeed') }}</span>
            <span>↓ {{ formatSpeed(detailTask.dlspeed) }} ↑ {{ formatSpeed(detailTask.upspeed) }}</span>
            <span class="text-medium-emphasis">{{ t('downloading.fieldLimits') }}</span>
            <span>
              {{ t('downloading.limitDownload') }}
              {{ detailTask.download_limit ? `${detailTask.download_limit} KB/s` : t('downloading.unlimited') }} ·
              {{ t('downloading.limitUpload') }}
              {{ detailTask.upload_limit ? `${detailTask.upload_limit} KB/s` : t('downloading.unlimited') }}
            </span>
            <span class="text-medium-emphasis">{{ t('downloading.fieldTags') }}</span>
            <span>{{ detailTask.tags || '--' }}</span>
            <span class="text-medium-emphasis">Hash</span>
            <span class="text-wrap"><code>{{ detailTask.hash }}</code></span>
            <span class="text-medium-emphasis">Tracker</span>
            <span class="text-wrap">
              <template v-if="detailTask.trackers?.length">
                <div v-for="tracker in detailTask.trackers" :key="tracker">{{ tracker }}</div>
              </template>
              <template v-else>--</template>
            </span>
          </div>
        </VCardText>
      </VCard>
    </VDialog>

    <!-- 删除确认 -->
    <VDialog :model-value="Boolean(deleteTarget)" max-width="440" @update:model-value="deleteTarget = null">
      <VCard v-if="deleteTarget" class="pa-4">
        <div class="text-subtitle-1 mb-1">{{ t('downloading.deleteTitle') }}</div>
        <div class="text-caption text-medium-emphasis mb-3">
          {{ deleteTarget.name || deleteTarget.title }}（{{ formatFileSize(deleteTarget.size || 0) }}）
        </div>
        <VRadioGroup v-model="deleteWithFiles" hide-details>
          <VRadio :value="false" :label="t('downloading.deleteTaskOnly')" />
          <div class="text-caption text-medium-emphasis ms-10 mb-2">{{ t('downloading.deleteTaskOnlyHint') }}</div>
          <VRadio :value="true" :label="t('downloading.deleteWithFiles')" />
          <div class="text-caption text-medium-emphasis ms-10">{{ t('downloading.deleteWithFilesHint') }}</div>
        </VRadioGroup>
        <div class="d-flex justify-end ga-2 mt-4">
          <VBtn variant="text" @click="deleteTarget = null">{{ t('downloading.cancel') }}</VBtn>
          <VBtn color="error" :loading="pending" @click="confirmDelete">{{ t('downloading.confirmDelete') }}</VBtn>
        </div>
      </VCard>
    </VDialog>
  </div>
</template>

<style scoped>
.downloading-page__bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-bottom: 8px;
}

.downloading-page__search {
  max-width: 200px;
  min-width: 140px;
}

.downloading-page__bulk {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-bottom: 10px;
}

.downloading-page__group {
  display: flex;
  align-items: center;
  margin-bottom: 8px;
}

.downloading-page__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 10px;
}

.downloading-page__cell {
  position: relative;
  cursor: pointer;
}

.downloading-page__cell--selected :deep(.v-card) {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}

.downloading-page__check {
  position: absolute;
  top: 2px;
  left: 2px;
  z-index: 2;
}

.downloading-page__kv {
  display: grid;
  grid-template-columns: 88px 1fr;
  gap: 8px 12px;
  font-size: 0.8125rem;
}

.downloading-page__kv code {
  font-size: 0.75rem;
  word-break: break-all;
}
</style>
