<script setup lang="ts">
import type { LocationQuery } from 'vue-router'
import NoDataFound from '@/components/states/NoDataFound.vue'
import api from '@/api'
import type { Context, SubtitleInfo } from '@/api/types'
import TorrentCard from '@/components/cards/TorrentCard.vue'
import TorrentItem from '@/components/cards/TorrentItem.vue'
import SubtitleCard from '@/components/cards/SubtitleCard.vue'
import SubtitleItem from '@/components/cards/SubtitleItem.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import TorrentFilterBar from '@/components/filter/TorrentFilterBar.vue'
import { useI18n } from 'vue-i18n'
import { useGlobalSettingsStore } from '@/stores/global'
import { useTorrentFilter, type FilterState } from '@/composables/useTorrentFilter'
import { useDynamicButton } from '@/composables/useDynamicButton'
import { usePWA } from '@/composables/usePWA'
import { useToast } from 'vue-toastification'
import { useUserStore } from '@/stores'
import { buildUserPermissionContext, hasPermission } from '@/utils/permission'
import { SearchReplaceBatchCollector, isSearchReplaceBatchEvent } from '@/utils/searchStream'
import { getCurrentLocale } from '@/plugins/i18n'

// 国际化
const { t } = useI18n()

const { appMode } = usePWA()
const userStore = useUserStore()
const canSearch = computed(() =>
  hasPermission(buildUserPermissionContext(userStore.superUser, userStore.permissions), 'search'),
)

// 提示框
const toast = useToast()

// 全局设置 Store
const globalSettingsStore = useGlobalSettingsStore()

// 使用筛选 composable
const torrentFilter = useTorrentFilter()

// 路由参数
const route = useRoute()
const router = useRouter()

interface SearchParams {
  keyword: string
  type: string
  area: string
  title: string
  year: string
  season: string
  episode: string
  sites: string
  result_type: string
}

interface LastSearchContextResponse {
  success?: boolean
  data?: {
    params?: Partial<SearchParams>
    results?: Array<Context | SubtitleInfo>
  }
}

const resourceSearchParamsStorageKey = 'MP_ResourceSearchParams'
type TorrentViewType = 'card' | 'row'
// 只有最新搜索可以提交结果和可重放参数，避免旧请求覆盖新查询。
let activeSearchRequestId = 0

function createSearchParams(query: LocationQuery): SearchParams {
  return {
    keyword: query?.keyword?.toString() ?? '',
    type: query?.type?.toString() ?? '',
    area: query?.area?.toString() ?? '',
    title: query?.title?.toString() ?? '',
    year: query?.year?.toString() ?? '',
    season: query?.season?.toString() ?? '',
    episode: query?.episode?.toString() ?? '',
    sites: query?.sites?.toString() ?? '',
    result_type: query?.result_type?.toString() === 'subtitle' ? 'subtitle' : 'torrent',
  }
}

function normalizeSearchParams(params?: Partial<SearchParams> | null): SearchParams {
  return {
    keyword: params?.keyword?.toString() ?? '',
    type: params?.type?.toString() ?? '',
    area: params?.area?.toString() ?? '',
    title: params?.title?.toString() ?? '',
    year: params?.year?.toString() ?? '',
    season: params?.season?.toString() ?? '',
    episode: params?.episode?.toString() ?? '',
    sites: params?.sites?.toString() ?? '',
    result_type: params?.result_type?.toString() === 'subtitle' ? 'subtitle' : 'torrent',
  }
}

function hasSearchKeyword(params: SearchParams): boolean {
  return params.keyword.trim().length > 0
}

/** 判断两次搜索参数是否完全一致，避免重复进入页面时重复搜索。 */
function isSameSearchParams(left: SearchParams, right: SearchParams): boolean {
  return (
    left.keyword === right.keyword &&
    left.type === right.type &&
    left.area === right.area &&
    left.title === right.title &&
    left.year === right.year &&
    left.season === right.season &&
    left.episode === right.episode &&
    left.sites === right.sites &&
    left.result_type === right.result_type
  )
}

function createSearchRequestToken(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeTorrentViewType(value: string | null): TorrentViewType {
  return value === 'row' ? 'row' : 'card'
}

function loadStoredSearchParams(): SearchParams | null {
  try {
    const rawParams = localStorage.getItem(resourceSearchParamsStorageKey)
    if (!rawParams) return null

    const params = normalizeSearchParams(JSON.parse(rawParams) as Partial<SearchParams>)
    return hasSearchKeyword(params) ? params : null
  } catch (error) {
    console.warn('读取资源搜索参数失败:', error)
    localStorage.removeItem(resourceSearchParamsStorageKey)
    return null
  }
}

function saveStoredSearchParams(params: SearchParams) {
  if (!hasSearchKeyword(params)) return
  localStorage.setItem(resourceSearchParamsStorageKey, JSON.stringify(params))
}

const initialSearchParams = createSearchParams(route.query)
const activeSearchParams = ref<SearchParams>(initialSearchParams)
const lastSearchParams = ref<SearchParams | null>(
  hasSearchKeyword(initialSearchParams) ? { ...initialSearchParams } : loadStoredSearchParams(),
)

function rememberSearchParams(params: SearchParams) {
  if (!hasSearchKeyword(params)) return

  const nextParams = { ...params }
  lastSearchParams.value = nextParams
  saveStoredSearchParams(nextParams)
}

function applyRememberedSearchParams(params?: Partial<SearchParams> | null, syncActive: boolean = false) {
  const nextParams = normalizeSearchParams(params)
  if (!hasSearchKeyword(nextParams)) return null

  rememberSearchParams(nextParams)
  if (syncActive || !hasSearchKeyword(activeSearchParams.value)) {
    activeSearchParams.value = { ...nextParams }
  }
  return nextParams
}

if (hasSearchKeyword(initialSearchParams)) {
  rememberSearchParams(initialSearchParams)
}

async function fetchLastSearchContext() {
  const requestId = activeSearchRequestId
  try {
    const result = (await api.get('search/last/context')) as LastSearchContextResponse
    if (requestId === activeSearchRequestId) {
      applyRememberedSearchParams(result?.data?.params, true)
    }
    return Array.isArray(result?.data?.results) ? result.data.results : []
  } catch (error) {
    console.warn('读取上次搜索上下文失败，回退到仅加载结果:', error)
    const results = await api.get('search/last')
    return (results as unknown as Context[]) || []
  }
}

async function resolveRefreshSearchParams() {
  if (hasSearchKeyword(activeSearchParams.value)) {
    return { ...activeSearchParams.value }
  }
  if (lastSearchParams.value && hasSearchKeyword(lastSearchParams.value)) {
    return { ...lastSearchParams.value }
  }

  const storedParams = loadStoredSearchParams()
  if (storedParams) {
    applyRememberedSearchParams(storedParams, true)
    return { ...storedParams }
  }

  await fetchLastSearchContext()
  if (lastSearchParams.value && hasSearchKeyword(lastSearchParams.value)) {
    return { ...lastSearchParams.value }
  }

  return null
}

// 查询TMDBID或标题
const keyword = computed(() => activeSearchParams.value.keyword)

// 查询类型
const type = computed(() => activeSearchParams.value.type)

// 搜索字段
const area = computed(() => activeSearchParams.value.area)

// 搜索标题
const title = computed(() => activeSearchParams.value.title)

// 搜索年份
const year = computed(() => activeSearchParams.value.year)

// 搜索季
const season = computed(() => activeSearchParams.value.season)

// 搜索站点，以,分离多个
const sites = computed(() => activeSearchParams.value.sites)

// 搜索结果类型
const resultType = computed(() => (activeSearchParams.value.result_type === 'subtitle' ? 'subtitle' : 'torrent'))

// 是否为字幕搜索
const isSubtitleSearch = computed(() => resultType.value === 'subtitle')

// 视图类型，从localStorage中读取
const viewType = ref<TorrentViewType>(normalizeTorrentViewType(localStorage.getItem('MPTorrentsViewType')))

// 是否有搜索标签
const hasSearchTags = computed(() => {
  return !!(keyword.value || title.value || year.value || season.value)
})

// 是否启用筛选栏动画
const enableFilterAnimation = ref(true)

// 原始数据列表（未筛选）
const rawDataList = ref<Array<Context>>([])

// 原始搜索结果快照（未筛选），供需要回溯原始结果的场景使用
const originalDataList = ref<Array<Context>>([])

// 搜索时保存的筛选状态（静默刷新后恢复用）
const savedFilterState = ref<unknown>(null)

// AI 推荐功能相关守卫（LITE 已移除 AI 功能，恒为 false）
const isRecommending = ref(false)
const showingAiResults = ref(false)

// 原始字幕数据列表
const rawSubtitleDataList = ref<Array<SubtitleInfo>>([])

// 筛选后的数据列表（用于行视图）
const filteredRowDataList = ref<Array<Context>>([])

// 筛选后的数据列表（用于卡片视图）
interface SearchTorrent extends Context {
  more?: Array<Context>
}
const filteredCardDataList = ref<Array<SearchTorrent>>([])

// 是否刷新过
const isRefreshed = ref(false)

const viewToggleIcon = computed(() => (viewType.value === 'card' ? 'mdi-view-list-outline' : 'mdi-view-grid-outline'))

// 搜索结果视图切换收纳到页面动态按钮中，和仪表盘的设置按钮保持一致。
function toggleViewType() {
  changeViewType(viewType.value === 'card' ? 'row' : 'card')
}

useDynamicButton({
  icon: viewToggleIcon,
  onClick: toggleViewType,
  permission: 'search',
  show: computed(() => appMode.value && isRefreshed.value),
})

// 是否正在重新搜索
const isRefreshing = ref(false)

// 加载进度文本
const progressText = ref(t('common.pleaseWait'))

// 加载进度
const progressValue = ref(0)

// 进度是否有效
const progressEnabled = ref(false)

// 进度是否激活
const progressActive = ref(false)

let progressResetTimer: ReturnType<typeof setTimeout> | null = null

// 是否显示搜索进度
const isSearchProgressVisible = computed(
  () => progressActive.value || (!isRefreshed.value && (progressEnabled.value || progressValue.value > 0)),
)

// 归一化搜索进度，避免 SSE 异常值影响显示
const searchProgressPercent = computed(() => Math.min(100, Math.max(0, Math.ceil(Number(progressValue.value) || 0))))

// 搜索进度文案
const searchProgressLabel = computed(() =>
  progressEnabled.value || progressValue.value > 0 ? `${searchProgressPercent.value}%` : '...',
)

// 进度未返回前使用不确定态
const searchProgressIndeterminate = computed(() => !progressEnabled.value && searchProgressPercent.value <= 0)

// 错误标题
const errorTitle = ref(t('resource.noData'))

// 错误描述
const errorDescription = ref(t('resource.noResourceFound'))

let searchEventSource: EventSource | null = null
let searchStreamIdleTimer: ReturnType<typeof setTimeout> | null = null
let cancelActiveSearchStream: (() => void) | null = null

const streamPreviewLimit = 24
const streamUiFlushDelay = 1000
const streamPreviewBufferLimit = streamPreviewLimit * 4
// 兼容尚未提供心跳的旧后端，同时保留异常半开连接的最终兜底。
const searchStreamIdleTimeout = 5 * 60_000
const searchStreamDoneCloseDelay = 1500

const streamTotalCount = ref(0)
const streamPreviewDataList = ref<Array<Context>>([])
const streamPreviewSubtitleDataList = ref<Array<SubtitleInfo>>([])

// 搜索过程中还没有任何可展示结果时，显示骨架卡片，等搜索结束后再切换为空态。
const isSearchLoading = computed(() => {
  if (!isSearchProgressVisible.value) return false

  return isSubtitleSearch.value
    ? rawSubtitleDataList.value.length === 0 && streamPreviewSubtitleDataList.value.length === 0
    : rawDataList.value.length === 0 && streamPreviewDataList.value.length === 0
})

const displayResourceCount = computed(() =>
  progressActive.value
    ? streamTotalCount.value
    : isSubtitleSearch.value
      ? rawSubtitleDataList.value.length
      : torrentFilter.totalFilteredCount.value,
)

// 搜索中只显示进度区域，避免结果抬头和进度条同时占用顶部空间。
const showResultHeader = computed(() => isRefreshed.value && !progressActive.value)

let pendingStreamItems: Array<Context> = []
let pendingSubtitleStreamItems: Array<SubtitleInfo> = []
const streamReplaceBatchCollector = new SearchReplaceBatchCollector<Context>()
const subtitleReplaceBatchCollector = new SearchReplaceBatchCollector<SubtitleInfo>()
let streamFlushTimer: ReturnType<typeof setTimeout> | null = null
let streamFinalResultApplied = false
let pendingProgressText: string | null = null
let pendingProgressValue: number | null = null
let pendingStreamTotalCount: number | null = null

// 监听筛选条件变化，重新筛选数据
watch(
  [() => torrentFilter.filterForm, () => torrentFilter.sortField.value, () => torrentFilter.sortType.value],
  () => {
    applyFilter()
  },
  { deep: true },
)

// 应用筛选
function applyFilter() {
  if (isSubtitleSearch.value) return

  if (viewType.value === 'row') {
    filteredRowDataList.value = torrentFilter.filterRowData(rawDataList.value)
  } else {
    filteredCardDataList.value = torrentFilter.filterCardData(rawDataList.value)
  }
}

// 处理筛选表单更新
function handleFilterFormUpdate(key: string, values: string[]) {
  torrentFilter.filterForm[key] = values
}

// 处理全选
function handleSelectAll(key: string) {
  torrentFilter.selectAll(key)
}

// 处理清除筛选
function handleClearFilter(key: string) {
  torrentFilter.clearFilter(key)
}

// 处理清除所有筛选
function handleClearAllFilters() {
  torrentFilter.clearAllFilters()
}

// 处理移除单个筛选
function handleRemoveFilter(key: string, value: string) {
  torrentFilter.removeFilter(key, value)
}

// 使用SSE监听加载进度
function startLoadingProgress() {
  clearProgressResetTimer()
  progressText.value = t('resource.searching')
  progressValue.value = 0
  progressEnabled.value = true
  progressActive.value = true
}

// 停止监听加载进度
function stopLoadingProgress() {
  progressActive.value = false

  // 确保进度显示100%，然后再渐进清零
  progressValue.value = 100
  clearProgressResetTimer()
  progressResetTimer = setTimeout(() => {
    progressResetTimer = null
    progressValue.value = 0
    progressEnabled.value = false
  }, 1500)
}

// 清除延迟归零任务，避免新搜索继承上一轮的进度重置。
function clearProgressResetTimer() {
  if (progressResetTimer) {
    clearTimeout(progressResetTimer)
    progressResetTimer = null
  }
}

// 关闭SSE连接
function closeSearchEventSource(source?: EventSource) {
  if (source && searchEventSource !== source) {
    source.close()
    return
  }

  if (searchEventSource) {
    searchEventSource.close()
    searchEventSource = null
  }

  clearSearchStreamIdleTimer()
}

// 清除搜索流空闲计时器。
function clearSearchStreamIdleTimer() {
  if (searchStreamIdleTimer) {
    clearTimeout(searchStreamIdleTimer)
    searchStreamIdleTimer = null
  }
}

// 渐进式搜索期间只保留有限预览数据，避免每个批次都触发完整筛选和分组计算。
function clearStreamFlushTimer() {
  if (streamFlushTimer) {
    clearTimeout(streamFlushTimer)
    streamFlushTimer = null
  }
}

function clearStreamPreviewState(resetFinalState: boolean = false) {
  clearStreamFlushTimer()
  pendingStreamItems = []
  pendingSubtitleStreamItems = []
  pendingProgressText = null
  pendingProgressValue = null
  pendingStreamTotalCount = null
  streamReplaceBatchCollector.reset()
  subtitleReplaceBatchCollector.reset()
  streamPreviewDataList.value = []
  streamPreviewSubtitleDataList.value = []
  if (resetFinalState) {
    streamFinalResultApplied = false
  }
}

// 将进度和预览列表放到同一个节奏刷新，避免 SSE 到来时多处 UI 各自抖动。
function flushBufferedStreamState() {
  clearStreamFlushTimer()

  if (pendingProgressText !== null) {
    progressText.value = pendingProgressText
  }
  if (pendingProgressValue !== null) {
    progressValue.value = pendingProgressValue
  }
  if (pendingStreamTotalCount !== null) {
    streamTotalCount.value = pendingStreamTotalCount
  }

  pendingProgressText = null
  pendingProgressValue = null
  pendingStreamTotalCount = null

  if (pendingSubtitleStreamItems.length) {
    streamPreviewSubtitleDataList.value = [...pendingSubtitleStreamItems, ...streamPreviewSubtitleDataList.value].slice(
      0,
      streamPreviewLimit,
    )
    pendingSubtitleStreamItems = []
    isRefreshed.value = true
  }

  if (!pendingStreamItems.length) return

  streamPreviewDataList.value = [...pendingStreamItems, ...streamPreviewDataList.value].slice(0, streamPreviewLimit)
  pendingStreamItems = []
  isRefreshed.value = true
}

// 合并短时间内到达的预览和进度更新。
function scheduleStreamFlush() {
  if (streamFlushTimer) return
  streamFlushTimer = setTimeout(() => {
    flushBufferedStreamState()
  }, streamUiFlushDelay)
}

// 获取API URL
function getApiUrl(path: string) {
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL
  const normalizedBaseUrl = apiBaseUrl.startsWith('http')
    ? apiBaseUrl
    : `${window.location.origin}${apiBaseUrl.startsWith('/') ? apiBaseUrl : `/${apiBaseUrl}`}`

  return new URL(path, normalizedBaseUrl.endsWith('/') ? normalizedBaseUrl : `${normalizedBaseUrl}/`)
}

// 设置搜索参数
function setSearchParam(params: URLSearchParams, key: string, value: unknown) {
  if (value !== undefined && value !== null && value !== '') {
    params.set(key, String(value))
  }
}

// 构建搜索流URL
function buildSearchStreamUrl(params: SearchParams, requestToken?: string) {
  const isMediaSearch = /^[a-zA-Z]+:/.test(params.keyword)
  const url = getApiUrl(
    params.result_type === 'subtitle'
      ? isMediaSearch
        ? `search/subtitle/media/${encodeURIComponent(params.keyword)}/stream`
        : 'search/subtitle/title/stream'
      : isMediaSearch
        ? `search/media/${encodeURIComponent(params.keyword)}/stream`
        : 'search/title/stream',
  )

  if (params.result_type === 'subtitle' && isMediaSearch) {
    setSearchParam(url.searchParams, 'mtype', params.type)
    setSearchParam(url.searchParams, 'title', params.title)
    setSearchParam(url.searchParams, 'year', params.year)
    setSearchParam(url.searchParams, 'season', params.season)
    setSearchParam(url.searchParams, 'episode', params.episode)
    setSearchParam(url.searchParams, 'sites', params.sites)
  } else if (params.result_type === 'subtitle') {
    setSearchParam(url.searchParams, 'keyword', params.keyword)
    setSearchParam(url.searchParams, 'sites', params.sites)
  } else if (isMediaSearch) {
    setSearchParam(url.searchParams, 'mtype', params.type)
    setSearchParam(url.searchParams, 'area', params.area)
    setSearchParam(url.searchParams, 'title', params.title)
    setSearchParam(url.searchParams, 'year', params.year)
    setSearchParam(url.searchParams, 'season', params.season)
    setSearchParam(url.searchParams, 'sites', params.sites)
  } else {
    setSearchParam(url.searchParams, 'keyword', params.keyword)
    setSearchParam(url.searchParams, 'sites', params.sites)
  }

  if (requestToken) {
    setSearchParam(url.searchParams, '_ts', requestToken)
  }
  setSearchParam(url.searchParams, 'locale', getCurrentLocale())

  return url.toString()
}

// 重置搜索结果
function resetSearchResults() {
  clearStreamPreviewState(true)
  // 新搜索开始时先回到未完成态，避免上一轮空态在 SSE 返回前抢先显示。
  isRefreshed.value = false
  errorDescription.value = t('resource.noResourceFound')
  rawDataList.value = []
  rawSubtitleDataList.value = []
  originalDataList.value = []
  streamTotalCount.value = 0
  savedFilterState.value = null
  torrentFilter.clearAllFilters()
  applyFilter()
}

// 判断当前页面是否已经完成过一次带关键词的空结果搜索，避免 keep-alive 返回时自动重搜。
function hasLoadedEmptySearchResult() {
  const dataLength = isSubtitleSearch.value ? rawSubtitleDataList.value.length : rawDataList.value.length
  return isRefreshed.value && !progressActive.value && dataLength === 0 && hasSearchKeyword(activeSearchParams.value)
}

// 更新搜索进度
function updateSearchProgress(eventData: { [key: string]: any }, flushNow: boolean = false) {
  const text = eventData.text_i18n || eventData.text
  if (text) {
    pendingProgressText = text
  }
  if (typeof eventData.value === 'number') {
    pendingProgressValue = eventData.value
  }
  if (typeof eventData.total_items === 'number') {
    pendingStreamTotalCount = eventData.total_items
  }
  progressEnabled.value = true

  if (flushNow) {
    flushBufferedStreamState()
  } else {
    scheduleStreamFlush()
  }
}

// 设置流式搜索结果
function setStreamResults(items: Context[]) {
  clearStreamPreviewState()
  rawDataList.value = items
  rawSubtitleDataList.value = []
  originalDataList.value = items
  if (!progressActive.value) {
    streamTotalCount.value = items.length
  }
  isRefreshed.value = true
  applyFilter()
}

// 设置字幕搜索结果
function setSubtitleStreamResults(items: SubtitleInfo[]) {
  clearStreamPreviewState()
  rawSubtitleDataList.value = items
  rawDataList.value = []
  originalDataList.value = []
  if (!progressActive.value) {
    streamTotalCount.value = items.length
  }
  isRefreshed.value = true
}

// 追加流式搜索预览结果
function appendStreamResults(items: Context[]) {
  if (!items.length) return

  pendingStreamItems.unshift(...items)
  if (pendingStreamItems.length > streamPreviewBufferLimit) {
    pendingStreamItems = pendingStreamItems.slice(0, streamPreviewBufferLimit)
  }
  scheduleStreamFlush()
}

// 追加流式字幕搜索预览结果
function appendSubtitleStreamResults(items: SubtitleInfo[]) {
  if (!items.length) return

  pendingSubtitleStreamItems.unshift(...items)
  if (pendingSubtitleStreamItems.length > streamPreviewBufferLimit) {
    pendingSubtitleStreamItems = pendingSubtitleStreamItems.slice(0, streamPreviewBufferLimit)
  }
  scheduleStreamFlush()
}

// 完整最终结果到达后原子替换资源列表。
function applyFinalStreamResults(items: Context[]) {
  streamFinalResultApplied = true
  flushBufferedStreamState()
  setStreamResults(items)
}

// 应用最终字幕搜索结果
function applyFinalSubtitleStreamResults(items: SubtitleInfo[]) {
  streamFinalResultApplied = true
  flushBufferedStreamState()
  setSubtitleStreamResults(items)
}

// 获取磁力链接的key
function getTorrentItemKey(item: Context, index: number) {
  return (
    item.torrent_info?.page_url ||
    item.torrent_info?.enclosure ||
    `${item.torrent_info?.site_name || ''}-${item.torrent_info?.title || ''}-${item.torrent_info?.description || ''}` ||
    `torrent-${index}`
  )
}

// 获取字幕结果的key
function getSubtitleItemKey(item: SubtitleInfo, index: number) {
  return (
    item.enclosure ||
    item.page_url ||
    `${item.site_name || ''}-${item.subtitle_id || ''}-${item.title || ''}` ||
    `subtitle-${index}`
  )
}

// 处理搜索流消息
function handleSearchStreamMessage(eventData: { [key: string]: any }) {
  if (eventData.type === 'heartbeat') return

  if (eventData.type === 'error') {
    updateSearchProgress(eventData, true)
    errorDescription.value = eventData.message_i18n || eventData.message || t('resource.noResourceFound')
    return
  }

  if (isSearchReplaceBatchEvent<Context | SubtitleInfo>(eventData)) {
    if (isSubtitleSearch.value) {
      const completedItems = subtitleReplaceBatchCollector.append(eventData)
      updateSearchProgress(eventData, completedItems !== null)
      if (completedItems) applyFinalSubtitleStreamResults(completedItems)
    } else {
      const completedItems = streamReplaceBatchCollector.append(eventData)
      updateSearchProgress(eventData, completedItems !== null)
      if (completedItems) applyFinalStreamResults(completedItems)
    }
    return
  }

  if (isSubtitleSearch.value) {
    const subtitleItems = Array.isArray(eventData.items) ? (eventData.items as SubtitleInfo[]) : []
    if (eventData.type === 'append') {
      updateSearchProgress(eventData)
      appendSubtitleStreamResults(subtitleItems)
    } else if (eventData.type === 'replace') {
      updateSearchProgress(eventData, true)
      applyFinalSubtitleStreamResults(subtitleItems)
    } else if (eventData.type === 'done' && subtitleItems.length > 0 && !streamFinalResultApplied) {
      updateSearchProgress(eventData, true)
      applyFinalSubtitleStreamResults(subtitleItems)
    } else {
      updateSearchProgress(eventData)
    }
    return
  }

  const items = Array.isArray(eventData.items) ? (eventData.items as Context[]) : []
  if (eventData.type === 'append') {
    updateSearchProgress(eventData)
    appendStreamResults(items)
  } else if (eventData.type === 'replace') {
    updateSearchProgress(eventData, true)
    applyFinalStreamResults(items)
  } else if (eventData.type === 'done' && items.length > 0 && !streamFinalResultApplied) {
    updateSearchProgress(eventData, true)
    applyFinalStreamResults(items)
  } else {
    updateSearchProgress(eventData)
  }
}

// 按请求搜索
async function searchByRequest(params: SearchParams, requestToken: string | undefined, requestId: number) {
  const items = await requestSearchResults(params, requestToken)
  if (requestId !== activeSearchRequestId) return false

  errorDescription.value = t('resource.noResourceFound')
  streamTotalCount.value = items.length
  if (params.result_type === 'subtitle') {
    setSubtitleStreamResults(items as SubtitleInfo[])
  } else {
    setStreamResults(items as Context[])
  }
  return true
}

// 静默刷新使用普通请求，保留当前结果直到新数据完整返回，避免返回页面时露出搜索进度态。
async function requestSearchResults(params: SearchParams, requestToken?: string) {
  let result: { [key: string]: any }
  const isMediaSearch = /^[a-zA-Z]+:/.test(params.keyword)
  // 如果keyword的格式是 xxxx:xxxxx 且:前面的xxxx为字符，则按照媒体ID格式搜索
  if (params.result_type === 'subtitle' && isMediaSearch) {
    result = await api.get(`search/subtitle/media/${params.keyword}`, {
      params: {
        mtype: params.type,
        title: params.title,
        year: params.year,
        season: params.season,
        episode: params.episode,
        sites: params.sites,
        _ts: requestToken,
      },
    })
  } else if (params.result_type === 'subtitle') {
    result = await api.get('search/subtitle/title', {
      params: {
        keyword: params.keyword,
        sites: params.sites,
        _ts: requestToken,
      },
    })
  } else if (isMediaSearch) {
    result = await api.get(`search/media/${params.keyword}`, {
      params: {
        mtype: params.type,
        area: params.area,
        title: params.title,
        year: params.year,
        season: params.season,
        sites: params.sites,
        _ts: requestToken,
      },
    })
  } else {
    // 按标题模糊查询
    result = await api.get(`search/title`, {
      params: {
        keyword: params.keyword,
        sites: params.sites,
        _ts: requestToken,
      },
    })
  }

  if (result && result.success) {
    return (result.data || []) as Array<Context | SubtitleInfo>
  }

  throw new Error(result?.message || t('resource.noResourceFound'))
}

// 按流搜索
function searchByStream(params: SearchParams, requestToken?: string) {
  // 新搜索必须显式结束上一轮 Promise；EventSource.close() 本身不会触发 error。
  cancelActiveSearchStream?.()

  return new Promise<void>((resolve, reject) => {
    let settled = false
    let receivedDone = false
    const source = new EventSource(buildSearchStreamUrl(params, requestToken))
    searchEventSource = source

    const settleSearchStream = (callback: () => void) => {
      if (settled) return

      settled = true
      if (cancelActiveSearchStream === cancelThisSearch) {
        cancelActiveSearchStream = null
      }
      closeSearchEventSource(source)
      callback()
    }
    const cancelThisSearch = () => settleSearchStream(resolve)
    cancelActiveSearchStream = cancelThisSearch

    const resetIdleTimeout = () => {
      clearSearchStreamIdleTimer()
      searchStreamIdleTimer = setTimeout(() => {
        errorDescription.value = t('resource.searchStreamTimeout')
        settleSearchStream(() => reject(new Error(errorDescription.value)))
      }, searchStreamIdleTimeout)
    }

    resetIdleTimeout()

    source.onmessage = event => {
      if (source !== searchEventSource || settled) return

      try {
        resetIdleTimeout()
        const eventData = JSON.parse(event.data)
        handleSearchStreamMessage(eventData)

        if (eventData.type === 'error') {
          settleSearchStream(resolve)
          return
        }

        if (eventData.type === 'done') {
          // 收到 done 后给后端留出收尾时间，避免过早关闭连接中断搜索结果缓存写入
          receivedDone = true
          clearSearchStreamIdleTimer()
          searchStreamIdleTimer = setTimeout(() => {
            settleSearchStream(resolve)
          }, searchStreamDoneCloseDelay)
        }
      } catch (error) {
        settleSearchStream(() => reject(error))
      }
    }

    source.onerror = () => {
      if (source !== searchEventSource || settled) return

      if (receivedDone) {
        settleSearchStream(resolve)
        return
      }

      errorDescription.value = t('resource.searchStreamDisconnected')
      settleSearchStream(() => reject(new Error(errorDescription.value)))
    }
  })
}

// 设置视图类型
function changeViewType(newType: TorrentViewType) {
  if (viewType.value !== newType) {
    // 立即更新视图类型
    viewType.value = newType
    localStorage.setItem('MPTorrentsViewType', newType)

    // 切换视图时重新应用筛选
    applyFilter()
  }
}

// 获取搜索列表数据
async function fetchData(options: { force?: boolean; params?: SearchParams; silent?: boolean } = {}) {
  const requestId = ++activeSearchRequestId
  const currentSearchParams = { ...(options.params ?? activeSearchParams.value) }
  if (hasSearchKeyword(currentSearchParams)) {
    activeSearchParams.value = { ...currentSearchParams }
    rememberSearchParams(currentSearchParams)
  }
  const requestToken = options.force || Boolean(currentSearchParams.keyword) ? createSearchRequestToken() : undefined
  const hasCurrentResults = isSubtitleSearch.value ? rawSubtitleDataList.value.length > 0 : rawDataList.value.length > 0
  const silentRefresh = Boolean(options.silent && isRefreshed.value && hasCurrentResults)

  try {
    enableFilterAnimation.value = true
    if (!hasSearchKeyword(currentSearchParams)) {
      // 查询上次搜索结果，并同步可重放的搜索参数
      const results = await fetchLastSearchContext()
      if (requestId !== activeSearchRequestId) return
      if (activeSearchParams.value.result_type === 'subtitle') {
        setSubtitleStreamResults((results || []) as SubtitleInfo[])
      } else {
        setStreamResults((results || []) as Context[])
      }
    } else if (silentRefresh) {
      // keep-alive 重新进入时后台刷新，旧结果继续显示，等新结果完整返回后一次性替换。
      let results: Array<Context | SubtitleInfo>
      try {
        results = await requestSearchResults(currentSearchParams, requestToken)
      } catch (error) {
        if (requestId !== activeSearchRequestId) return
        errorDescription.value = error instanceof Error ? error.message : t('resource.noResourceFound')
        throw error
      }
      if (requestId !== activeSearchRequestId) return
      errorDescription.value = t('resource.noResourceFound')
      streamTotalCount.value = results.length
      if (currentSearchParams.result_type === 'subtitle') {
        setSubtitleStreamResults(results as SubtitleInfo[])
      } else {
        setStreamResults(results as Context[])
      }
    } else {
      resetSearchResults()
      startLoadingProgress()
      try {
        await searchByStream(currentSearchParams, requestToken)
      } catch (error) {
        const streamErrorMessage = error instanceof Error ? error.message : t('resource.searchStreamDisconnected')
        console.warn('渐进式搜索连接失败，回退到普通搜索:', error)
        try {
          const applied = await searchByRequest(currentSearchParams, requestToken, requestId)
          if (!applied) return
        } catch (fallbackError) {
          if (requestId !== activeSearchRequestId) return
          errorDescription.value = streamErrorMessage
          throw fallbackError
        }
      }
      if (requestId !== activeSearchRequestId) return
      stopLoadingProgress()
      // 搜索完成后移除地址栏参数，避免分享/刷新残留搜索条件
      if (Object.keys(route.query).length > 0) {
        await router.replace({ path: route.path, query: {} })
      }
    }
    if (requestId !== activeSearchRequestId) return
    // 标记已刷新
    isRefreshed.value = true
  } catch (error) {
    if (requestId !== activeSearchRequestId) return
    console.error(error)
    closeSearchEventSource()
    stopLoadingProgress()
    isRefreshed.value = true
    return Promise.reject(error)
  }
}

// 重新搜索（使用相同参数重新触发搜索）
async function refreshSearch() {
  if (isRefreshing.value || progressActive.value) return
  isRefreshing.value = true
  try {
    // 重新搜索时退出 AI 视图，其余状态由 fetchData 内部重置
    const refreshParams = await resolveRefreshSearchParams()
    if (!refreshParams) {
      console.warn('未找到可用于重新搜索的搜索参数')
      return
    }
    await fetchData({ force: true, params: refreshParams })
  } catch (error) {
    console.error('重新搜索失败:', error)
  } finally {
    isRefreshing.value = false
  }
}

// 计算当前显示的数据是否有数据
const hasData = computed(() => {
  if (isSubtitleSearch.value) {
    if (progressActive.value) {
      return streamPreviewSubtitleDataList.value.length > 0 || rawSubtitleDataList.value.length > 0
    }
    return rawSubtitleDataList.value.length > 0
  }

  if (progressActive.value) {
    return streamPreviewDataList.value.length > 0 || rawDataList.value.length > 0
  }

  if (viewType.value === 'row') {
    return filteredRowDataList.value.length > 0 || rawDataList.value.length > 0
  } else {
    return filteredCardDataList.value.length > 0 || rawDataList.value.length > 0
  }
})


watch(
  () => route.query,
  query => {
    if (Object.keys(query).length === 0) return

    const nextSearchParams = createSearchParams(query)
    if (!hasSearchKeyword(nextSearchParams)) return

    // 同一组搜索参数（例如再次点击左侧「搜索结果」）不重复发起搜索。
    if (isSameSearchParams(nextSearchParams, activeSearchParams.value)) return

    activeSearchParams.value = nextSearchParams
    void fetchData()
  },
  { deep: true },
)

// 加载数据
onMounted(async () => {
  void fetchData()
})

// 卸载时先让所有在途请求失效，并结束 EventSource.close() 不会主动完成的搜索 Promise。
onUnmounted(() => {
  activeSearchRequestId += 1
  cancelActiveSearchStream?.()
  closeSearchEventSource()
  stopLoadingProgress()
  clearProgressResetTimer()
  clearStreamPreviewState()
})
</script>

<template>
  <div class="resource-page" data-glass-optical-mode="static-material">
    <!-- 搜索加载状态 -->
    <VFadeTransition>
      <div
        v-if="isSearchProgressVisible"
        class="search-loading-state mb-3"
        :class="{ 'is-empty-loading': isSearchLoading }"
      >
        <VCard elevation="0" class="search-progress-card">
          <div class="progress-header">
            <div class="progress-icon-wrap">
              <VProgressCircular
                color="primary"
                :indeterminate="searchProgressIndeterminate"
                :model-value="searchProgressPercent"
                :size="56"
                :width="5"
              >
                <VIcon icon="mdi-movie-search" color="primary" size="24" />
              </VProgressCircular>
            </div>
            <div class="progress-copy">
              <span class="progress-title">{{ progressText }}</span>
              <div v-if="hasSearchTags" class="progress-tags d-flex flex-wrap">
                <VChip v-if="keyword" class="search-tag progress-tag" color="primary" size="small" variant="tonal">
                  {{ t('resource.keyword') }}: {{ keyword }}
                </VChip>
                <VChip v-if="title" class="search-tag progress-tag" color="primary" size="small" variant="tonal">
                  {{ t('resource.title') }}: {{ title }}
                </VChip>
                <VChip v-if="year" class="search-tag progress-tag" color="primary" size="small" variant="tonal">
                  {{ t('resource.year') }}: {{ year }}
                </VChip>
                <VChip v-if="season" class="search-tag progress-tag" color="primary" size="small" variant="tonal">
                  {{ t('resource.season') }}: {{ season }}
                </VChip>
              </div>
            </div>
            <div class="progress-percentage">{{ searchProgressLabel }}</div>
          </div>
          <div class="progress-bar-container">
            <VProgressLinear
              color="primary"
              rounded
              :indeterminate="searchProgressIndeterminate"
              :model-value="searchProgressPercent"
            />
          </div>
        </VCard>

        <div v-if="isSearchLoading && viewType === 'card'" class="search-skeleton-grid">
          <VCard v-for="item in 6" :key="`search-card-skeleton-${item}`" class="search-skeleton-card" elevation="0">
            <VSkeletonLoader type="image, article" />
          </VCard>
        </div>

        <VCard v-else-if="isSearchLoading" class="search-skeleton-list" elevation="0">
          <div v-for="item in 6" :key="`search-row-skeleton-${item}`" class="search-skeleton-row">
            <VSkeletonLoader type="list-item-avatar-two-line" />
          </div>
        </VCard>
      </div>
    </VFadeTransition>

    <!-- 结果抬头：保持和站点管理一致的页面标题结构，筛选控制交给下方工具条。 -->
    <div v-if="showResultHeader" class="resource-page-header d-flex justify-space-between align-center mb-3">
      <div class="resource-page-header__copy">
        <VPageContentTitle
          :title="isSubtitleSearch ? t('resource.subtitleSearchResults') : t('resource.searchResults')"
          class="resource-page-header__title my-0"
          style="margin-block: 0"
        />
      </div>

      <div class="resource-page-header__actions d-flex align-center gap-1">
        <!-- 重新搜索按钮 -->
        <IconBtn
          variant="text"
          color="gray"
          :loading="isRefreshing"
          :disabled="isRefreshing || progressActive"
          @click="refreshSearch"
        >
          <VIcon icon="mdi-refresh" />
          <VTooltip activator="parent" location="top">
            {{ t('resource.refreshSearch') }}
          </VTooltip>
        </IconBtn>

      </div>
    </div>

    <!-- 搜索结果 -->
    <div v-if="isRefreshed && hasData" class="search-results-container">
      <!-- 筛选栏 -->
      <TorrentFilterBar
        v-if="!progressActive && !isSubtitleSearch"
        :filter-form="torrentFilter.filterForm"
        :filter-options="torrentFilter.filterOptions"
        :sort-field="torrentFilter.sortField.value"
        :sort-type="torrentFilter.sortType.value"
        :total-filtered-count="displayResourceCount"
        :filter-titles="torrentFilter.filterTitles"
        :sort-titles="torrentFilter.sortTitles"
        :enable-animation="enableFilterAnimation"
        @update:sort-field="val => (torrentFilter.sortField.value = val)"
        @update:sort-type="val => (torrentFilter.sortType.value = val)"
        @update:filter-form="handleFilterFormUpdate"
        @select-all="handleSelectAll"
        @clear-filter="handleClearFilter"
        @clear-all-filters="handleClearAllFilters"
        @remove-filter="handleRemoveFilter"
      />

      <!-- 视图切换区域 -->
      <VFadeTransition mode="out-in">
        <!-- 卡片视图模式 -->
        <div v-if="viewType === 'card'" key="card">
          <div
            v-if="isSubtitleSearch && progressActive && streamPreviewSubtitleDataList.length > 0"
            class="grid gap-4 grid-torrent-card items-start"
          >
            <SubtitleCard
              v-for="(item, index) in streamPreviewSubtitleDataList"
              :key="getSubtitleItemKey(item, index)"
              :subtitle="item"
              class="stream-result-item"
            />
          </div>
          <ProgressiveCardGrid
            v-else-if="isSubtitleSearch && rawSubtitleDataList.length > 0"
            :items="rawSubtitleDataList"
            :get-item-key="getSubtitleItemKey"
            :min-item-width="300"
            :estimated-item-height="320"
          >
            <template #default="{ item }">
              <SubtitleCard :subtitle="item" />
            </template>
          </ProgressiveCardGrid>
          <div
            v-else-if="!isSubtitleSearch && progressActive && streamPreviewDataList.length > 0"
            class="grid gap-3 grid-torrent-card items-start"
          >
            <TorrentCard
              v-for="(item, index) in streamPreviewDataList"
              :key="getTorrentItemKey(item, index)"
              :torrent="item"
              class="stream-result-item"
            />
          </div>
          <ProgressiveCardGrid
            v-else-if="filteredCardDataList.length > 0"
            :items="filteredCardDataList"
            :get-item-key="getTorrentItemKey"
            :min-item-width="280"
            :gap="12"
            :estimated-item-height="166"
          >
            <template #default="{ item }">
              <TorrentCard :torrent="item" :more="item.more" />
            </template>
          </ProgressiveCardGrid>
          <!-- 无结果时显示 -->
          <div
            v-if="
              !progressActive &&
              ((isSubtitleSearch && rawSubtitleDataList.length === 0) ||
                (!isSubtitleSearch && filteredCardDataList.length === 0))
            "
            class="no-results"
          >
            <VIcon icon="mdi-file-search-outline" size="64" color="grey-lighten-1" />
            <div class="text-h6 text-grey mt-4">{{ t('torrent.noResults') }}</div>
          </div>
        </div>

        <!-- 列表视图模式 -->
        <div v-else-if="viewType === 'row'" key="row">
          <VCard class="resource-list-container">
            <!-- 无结果时显示 -->
            <div
              v-if="
                !progressActive &&
                ((isSubtitleSearch && rawSubtitleDataList.length === 0) ||
                  (!isSubtitleSearch && filteredRowDataList.length === 0))
              "
              class="no-results"
            >
              <VIcon icon="mdi-file-search-outline" size="64" color="grey-lighten-1" />
              <div class="text-h6 text-grey mt-4">{{ t('torrent.noResults') }}</div>
            </div>
            <div v-else>
              <!-- 列表表头 -->
              <div
                v-if="
                  !isSubtitleSearch &&
                  ((progressActive && streamPreviewDataList.length > 0) ||
                    (!progressActive && filteredRowDataList.length > 0))
                "
                class="torrent-table-head"
              >
                <span>{{ t('torrent.tableEpisode') }}</span>
                <span>{{ t('torrent.tableSpecs') }}</span>
                <span>{{ t('torrent.tableSite') }}</span>
                <span>{{ t('torrent.tableSeeders') }}</span>
                <span>{{ t('torrent.tableSize') }}</span>
                <span>{{ t('torrent.tablePublish') }}</span>
              </div>

            <div
              v-if="isSubtitleSearch && progressActive && streamPreviewSubtitleDataList.length > 0"
              class="resource-list overflow-visible"
            >
              <div
                v-for="(item, index) in streamPreviewSubtitleDataList"
                :key="getSubtitleItemKey(item, index)"
                class="stream-result-item"
              >
                <SubtitleItem :subtitle="item" />
                <VDivider v-if="index < streamPreviewSubtitleDataList.length - 1" class="my-2" />
              </div>
            </div>
            <div v-if="isSubtitleSearch && rawSubtitleDataList.length > 0" class="resource-list">
              <ProgressiveCardGrid
                :items="rawSubtitleDataList"
                :columns="1"
                :gap="8"
                :estimated-item-height="190"
                :overscan-rows="6"
                :get-item-key="getSubtitleItemKey"
              >
                <template #default="{ item, index }">
                  <SubtitleItem :subtitle="item" />
                  <VDivider v-if="index < rawSubtitleDataList.length - 1" class="my-2" />
                </template>
              </ProgressiveCardGrid>
            </div>
            <div
              v-if="!isSubtitleSearch && progressActive && streamPreviewDataList.length > 0"
              class="resource-list overflow-visible"
            >
              <div
                v-for="(item, index) in streamPreviewDataList"
                :key="getTorrentItemKey(item, index)"
                class="stream-result-item"
              >
                <TorrentItem :torrent="item" />
              </div>
            </div>
            <div v-if="!isSubtitleSearch && filteredRowDataList.length > 0" class="resource-list">
              <ProgressiveCardGrid
                :items="filteredRowDataList"
                :columns="1"
                :gap="0"
                :estimated-item-height="40"
                :overscan-rows="6"
                :get-item-key="getTorrentItemKey"
              >
                <template #default="{ item }">
                  <TorrentItem :torrent="item" />
                </template>
              </ProgressiveCardGrid>
            </div>
            </div>
          </VCard>
        </div>
      </VFadeTransition>
    </div>

    <!-- 无数据显示 -->
    <div v-else-if="isRefreshed && !progressActive" class="d-flex flex-column align-center justify-center py-8">
      <NoDataFound :errorTitle="errorTitle" :errorDescription="errorDescription" />
      <VBtn rounded="pill" class="mt-4" color="primary" prepend-icon="mdi-home" to="/">
        {{ t('resource.backToHome') }}
      </VBtn>
    </div>

    <!-- 初始加载状态 -->
    <LoadingBanner v-else-if="!isRefreshed && !isSearchLoading" />

    <Teleport to="body" v-if="route.path === '/resource'">
      <div v-if="isRefreshed && !appMode && canSearch" class="compact-fab-stack">
        <VFab
          :icon="viewToggleIcon"
          color="primary"
          appear
          class="compact-fab compact-fab--primary"
          @click="toggleViewType"
        />
      </div>
    </Teleport>

    <!-- 滚动到顶部按钮 -->
    <Teleport to="body" v-if="route.path === '/resource'">
      <VScrollToTopBtn :offset-fab="isRefreshed && !appMode" />
    </Teleport>
  </div>
</template>

<style scoped>
.search-loading-state {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.search-loading-state.is-empty-loading {
  min-block-size: 50vh;
}

.search-progress-card {
  padding: 16px;
  border: var(--app-grouped-list-border);
  backdrop-filter: var(--app-grouped-list-backdrop-filter);
  background:
    linear-gradient(135deg, rgba(var(--v-theme-primary), 0.08), transparent 42%), var(--app-grouped-list-background);
  inline-size: 100%;
}

.progress-header {
  display: flex;
  align-items: center;
  gap: 12px;
}

.progress-icon-wrap {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
}

.progress-copy {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.progress-title {
  display: block;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface));
  font-size: 1rem;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.progress-tags {
  gap: 6px;
  margin-block-start: 8px;
}

.progress-tag {
  max-inline-size: 100%;
}

.progress-bar-container {
  display: flex;
  align-items: center;
  margin-block-start: 14px;
}

.progress-percentage {
  flex: 0 0 auto;
  color: rgb(var(--v-theme-primary));
  font-size: 0.95rem;
  font-weight: 700;
  min-inline-size: 44px;
  text-align: end;
}

.search-skeleton-grid {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
}

.search-skeleton-card,
.search-skeleton-list {
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
}

.search-skeleton-row + .search-skeleton-row {
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}

.stream-result-item {
  animation: stream-result-in 0.28s ease-out both;
}

@keyframes stream-result-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.resource-page-header {
  gap: 12px;
}

.resource-page-header__copy {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.resource-page-header__title {
  max-inline-size: 100%;
}

.resource-page-header__actions {
  flex: 0 0 auto;
  align-self: center;
}

.search-tag {
  max-inline-size: min(100%, 220px);
  font-size: 0.75rem;
}

.ai-action-group {
  display: flex;
  overflow: hidden;
  align-items: center;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  border-radius: 8px;
}

.ai-action-group--active {
  border-color: rgba(var(--v-theme-primary), 0.24);
  background-color: rgba(var(--v-theme-primary), 0.08);
}

.ai-action-group__primary {
  border-radius: 8px 0 0 8px !important;
  padding-inline: 14px 12px !important;
}

.ai-action-group__label {
  font-size: 0.875rem;
  font-weight: 600;
}

.ai-action-group__more {
  display: flex;
  align-items: center;
  border-inline-start: 1px solid rgba(var(--v-theme-on-surface), 0.12);
}

.search-results-container {
  min-block-size: 50vh;
  position: relative;
}

/* 与设计稿保持一致的系统字体栈 */
.resource-page {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei', 'PingFang SC', 'Hiragino Sans GB',
    sans-serif;
}

/* 卡片网格布局 */
.grid-torrent-card {
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
}

/* 列表视图样式 */
.resource-list-container {
  overflow: hidden;
  padding: 0;
}

.torrent-table-head {
  align-items: center;
  background: rgba(var(--v-theme-on-surface), 0.03);
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  color: rgba(var(--v-theme-on-surface), 0.56);
  display: grid;
  font-size: 11.5px;
  font-weight: 600;
  gap: 12px;
  grid-template-columns: 1.6fr 2.2fr 0.7fr 0.8fr 0.9fr 0.9fr;
  padding: 9px 14px;
}

.torrent-table-head > span:nth-child(5) {
  text-align: right;
}

.resource-list {
  display: block;
}

/* 无结果提示 */
.no-results {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-block-size: 300px;
}

@media (width <= 600px) {
  .resource-page-header {
    gap: 8px;
  }

  .search-loading-state {
    gap: 12px;
  }

  .search-progress-card {
    padding: 12px;
  }

  .progress-header {
    align-items: flex-start;
  }

  .progress-icon-wrap {
    padding-block-start: 2px;
  }

  .progress-title {
    white-space: normal;
  }

  .progress-percentage {
    font-size: 0.85rem;
    min-inline-size: 36px;
  }

  .progress-tags {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .progress-tags::-webkit-scrollbar {
    display: none;
  }

  .search-skeleton-grid {
    grid-template-columns: 1fr;
  }
}
</style>
