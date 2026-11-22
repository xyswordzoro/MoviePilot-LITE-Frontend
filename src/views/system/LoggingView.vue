<script lang="ts" setup>
import { useI18n } from 'vue-i18n'
import { useTheme } from 'vuetify'
import { useBackground } from '@/composables/useBackground'
import { useAvailableHeight } from '@/composables/useAvailableHeight'
import { useDisplay } from 'vuetify'

type LogCategory = 'download' | 'message' | 'scrape' | 'transfer' | 'other'

type LogEntry = {
  id: number
  raw: string
  level: string
  appName: string
  timestamp: string
  timestampMs: number | null
  secondKey: string
  secondDisplay: string
  displayLevel: string
  source: string
  message: string
  structured: boolean
  isRestartMark: boolean
  category: LogCategory
  isKeyEvent: boolean
}

type LogGroup = {
  id: string
  level: string
  secondKey: string
  secondDisplay: string
  items: LogEntry[]
  lastTimestampMs: number | null
}

type ParsedLog = {
  level: string
  appName: string
  timestamp: string
  source: string
  message: string
  structured: boolean
}

const props = defineProps<{
  logfile: string
}>()

const { t } = useI18n()
const theme = useTheme()
const display = useDisplay()
const { useSSE } = useBackground()

const DEFAULT_LEVELS = ['DEBUG', 'INFO', 'WARNING', 'ERROR']
const HIDDEN_LEVELS = ['TRACE', 'CRITICAL']
const MAX_LOG_LINES = 600
const FLUSH_DELAY = 80
// 首屏合并窗口：初始历史日志由 SSE 逐行推送，短窗口合并后一次性渲染，
// 避免分批插入导致内容整体替换（用户感知为"跳帧"）
const INITIAL_FLUSH_DELAY = 80
// 首屏日志静默多久后视为稳定并一次性呈现（尽量短，保证打开即见）
const INITIAL_SETTLE_DELAY = 40
const GROUP_GAP_MS = 100
const SCROLL_BOTTOM_THRESHOLD = 32
const ANSI_PATTERN = /\u001B\[[0-9;]*m/g
const TIMESTAMP_PATTERN = /\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?(?:,\d{3})?)?/

const parsedLogs = ref<LogEntry[]>([])
const logViewportRef = ref<HTMLElement | null>(null)
const isMounted = ref(false)
// 首次滚动到底完成前隐藏日志内容，避免打开时"先顶部后底部"的闪动
const initialScrollReady = ref(false)
const followTail = ref(true)
const isStreamPaused = ref(false)
const searchQuery = ref<string | null>('')
const selectedLevel = ref('ALL')
const pendingLogCount = ref(0)

let timeoutId: number | null = null
let mountTimerId: number | null = null
// 首屏日志静默结算定时器（合并多批初始日志后统一渲染）
let initialSettleTimerId: number | null = null
// 首屏就绪兜底定时器（日志持续不断时强制显示）
let initialReadyFallbackTimerId: number | null = null
let logSequence = 0
const buffer: string[] = []

const listenerId = `logging-${props.logfile}`

const logColorMap: Record<string, string> = {
  TRACE: 'secondary',
  DEBUG: 'secondary',
  INFO: 'success',
  WARNING: 'warning',
  ERROR: 'error',
  CRITICAL: 'error',
}

type LogCategoryMeta = {
  key: LogCategory
  icon: string
  labelKey: string
}

/** 日志业务类别：按日志行里的模块名 + 消息关键词识别。 */
const LOG_CATEGORIES: LogCategoryMeta[] = [
  { key: 'download', icon: 'mdi-download', labelKey: 'logging.categoryDownload' },
  { key: 'message', icon: 'mdi-send', labelKey: 'logging.categoryMessage' },
  { key: 'scrape', icon: 'mdi-image-multiple', labelKey: 'logging.categoryScrape' },
  { key: 'transfer', icon: 'mdi-folder-move', labelKey: 'logging.categoryTransfer' },
  { key: 'other', icon: '', labelKey: 'logging.categoryOther' },
]
const ALL_LOG_CATEGORIES: LogCategory[] = LOG_CATEGORIES.map(category => category.key)
const CATEGORY_ICON_MAP: Record<LogCategory, string> = {
  download: 'mdi-download',
  message: 'mdi-send',
  scrape: 'mdi-image-multiple',
  transfer: 'mdi-folder-move',
  other: '',
}
const CATEGORY_COLOR_MAP: Record<'light' | 'dark', Record<LogCategory, string>> = {
  light: {
    download: '#2563eb',
    message: '#7c3aed',
    scrape: '#0d9488',
    transfer: '#c2680a',
    other: '#6b7280',
  },
  dark: {
    download: '#60a5fa',
    message: '#c084fc',
    scrape: '#2dd4bf',
    transfer: '#fbbf24',
    other: '#9ca3af',
  },
}
// 刮削类消息关键词（media.py 同时承担识别与刮削，需要二次区分）
const SCRAPE_MESSAGE_PATTERN = /刮削|海报|NFO|图片|poster|fanart|backdrop|logo|thumb|artwork/i
// 关键事件：这些行加粗展示，便于在精简后的日志里定位结果
const KEY_EVENT_PATTERN = /成功|完成|已入库|发送消息|添加下载/

const selectedCategories = ref<LogCategory[]>([...ALL_LOG_CATEGORIES])

const isDarkTheme = computed(() => theme.global.current.value.dark)
const isTransparentTheme = computed(() => theme.name.value === 'transparent')
const normalizedSearchQuery = computed(() => (searchQuery.value ?? '').trim().toLowerCase())
const isCategoryFiltered = computed(() => selectedCategories.value.length < ALL_LOG_CATEGORIES.length)

// 分类筛选器文案：未筛选显示“全部”，单类显示类别名，多类也显示“全部”避免歧义
const categoryFilterLabel = computed(() => {
  if (!isCategoryFiltered.value) return t('logging.categoryAll')
  const selected = LOG_CATEGORIES.filter(category => isCategorySelected(category.key))
  if (selected.length === 1) return categoryLabel(selected[0].key)
  return t('logging.categoryAll')
})
const { availableHeight } = useAvailableHeight(96, 320)

const loggingViewStyle = computed(() => (display.mdAndUp.value ? { blockSize: `${availableHeight.value}px` } : {}))

const levelOptions = computed(() => {
  const extraLevels = parsedLogs.value
    .map(item => item.level)
    .filter(level => level && !DEFAULT_LEVELS.includes(level) && !HIDDEN_LEVELS.includes(level))

  return ['ALL', ...DEFAULT_LEVELS, ...new Set(extraLevels)]
})

const groupedLogs = computed(() => {
  const groups: LogGroup[] = []

  for (const item of parsedLogs.value) {
    const lastGroup = groups.at(-1)
    if (lastGroup && canMergeIntoGroup(lastGroup, item)) {
      lastGroup.items.push(item)
      if (item.timestampMs !== null) {
        lastGroup.lastTimestampMs = item.timestampMs
      }
      continue
    }

    groups.push({
      id: `${item.secondKey || 'log'}-${item.level || 'plain'}-${item.id}`,
      level: item.level,
      secondKey: item.secondKey,
      secondDisplay: item.secondDisplay,
      items: [item],
      lastTimestampMs: item.timestampMs,
    })
  }

  return groups
})

const filteredGroups = computed(() => {
  return groupedLogs.value
    .map(group => ({
      ...group,
      items: group.items.filter(matchesLogFilter),
    }))
    .filter(group => group.items.length > 0)
})

const visibleLogCount = computed(() => {
  return filteredGroups.value.reduce((count, group) => count + group.items.length, 0)
})

const lastVisibleLogId = computed(() => {
  return filteredGroups.value.at(-1)?.items.at(-1)?.id ?? 0
})

/** 规范化日志级别名称。 */
function normalizeLevel(level: string) {
  const normalizedLevel = level.trim().replace(/:$/, '').toUpperCase()

  if (normalizedLevel === 'WARN') {
    return 'WARNING'
  }

  if (normalizedLevel === 'FATAL') {
    return 'CRITICAL'
  }

  return normalizedLevel
}

/** 移除日志文本中的 ANSI 颜色控制符。 */
function stripAnsi(text: string) {
  return text.replace(ANSI_PATTERN, '')
}

/** 从日志文本中提取时间戳。 */
function extractTimestamp(text: string) {
  return text.match(TIMESTAMP_PATTERN)?.[0] ?? ''
}

/** 将日志时间戳转换为毫秒值。 */
function getTimestampMs(timestamp: string) {
  if (!timestamp) {
    return null
  }

  const normalizedTimestamp = timestamp.replace(' ', 'T').replace(',', '.')
  const parsedTimestamp = Date.parse(normalizedTimestamp)

  return Number.isNaN(parsedTimestamp) ? null : parsedTimestamp
}

/** 获取用于日志分组的秒级时间键。 */
function getSecondKey(timestamp: string) {
  if (!timestamp) {
    return ''
  }

  return timestamp.replace('T', ' ').slice(0, 19)
}

/** 格式化秒级时间键用于界面展示。 */
function getSecondDisplay(secondKey: string) {
  return secondKey ? secondKey.replaceAll('-', '/') : ''
}

/** 日志日期（用于跨天分组展示）。 */
function displayLogDay(group: { secondDisplay?: string }) {
  const parts = (group.secondDisplay || '').split(' ')
  return (parts[0] || '').replaceAll('/', '-')
}

/** 日志时间，只保留时分秒，日期由顶部日期条展示。 */
function displayLogTime(group: { secondDisplay?: string }) {
  const parts = (group.secondDisplay || '').split(' ')
  return parts[1] || group.secondDisplay || '...'
}

/** 展平后的日志行：每行独立显示时间、级别与内容，便于逐行分隔。 */
type DisplayLogLine = {
  key: string
  day: string
  time: string
  item: LogEntry
}

const visibleLogLines = computed<DisplayLogLine[]>(() => {
  const lines: DisplayLogLine[] = []
  let lastDay = ''
  for (const group of filteredGroups.value) {
    const day = displayLogDay(group) || lastDay
    if (day) lastDay = day
    const time = displayLogTime(group)
    for (const item of group.items) {
      lines.push({ key: `${group.id}:${item.id}`, day, time, item })
    }
  }
  return lines
})

/** 是否需要在当前行前插入日期分隔条：只在跨天时出现，忽略无日期的重启标记。 */
function showLineDayDivider(index: number) {
  const lines = visibleLogLines.value
  const currentDay = lines[index]?.day
  if (!currentDay) return false
  for (let i = index - 1; i >= 0; i -= 1) {
    const prevDay = lines[i].day
    if (!prevDay) continue
    return prevDay !== currentDay
  }
  return true
}

/** 从结构化日志正文中提取消息内容。 */
function extractMessage(text: string) {
  return (
    text
      .split(/\s+-\s+/)
      .slice(1)
      .join(' - ') || text
  )
}

/** 根据日志模块名与消息内容识别业务类别。 */
function detectLogCategory(source: string, message: string): LogCategory {
  const normalizedSource = (source || '').toLowerCase()
  const text = message || ''

  if (normalizedSource === 'download.py' || normalizedSource === 'downloader.py') {
    return 'download'
  }
  if (normalizedSource === 'message.py') {
    return 'message'
  }
  if (
    normalizedSource === 'transfer.py' ||
    normalizedSource === 'transhandler.py' ||
    normalizedSource.startsWith('filemanager')
  ) {
    return 'transfer'
  }
  if (normalizedSource === 'media.py' && SCRAPE_MESSAGE_PATTERN.test(text)) {
    return 'scrape'
  }
  // 插件（如媒体库刮削）自身输出的刮削日志
  if (/刮削/.test(text) && /scrap|media|plugin/i.test(normalizedSource)) {
    return 'scrape'
  }

  return 'other'
}

/** 判断是否为需要加粗展示的关键事件。 */
function isKeyEvent(category: LogCategory, message: string) {
  return category !== 'other' && KEY_EVENT_PATTERN.test(message || '')
}

/** 获取类别图标。 */
function categoryIcon(category: LogCategory) {
  return CATEGORY_ICON_MAP[category]
}

/** 获取类别显示名称。 */
function categoryLabel(category: LogCategory) {
  const meta = LOG_CATEGORIES.find(item => item.key === category)
  return meta ? t(meta.labelKey) : ''
}

/** 获取当前主题下的类别颜色。 */
function categoryColor(category: LogCategory) {
  return CATEGORY_COLOR_MAP[isDarkTheme.value ? 'dark' : 'light'][category]
}

/** 行首类别色轨颜色：异常级别优先用红/黄，普通行按类别着色。 */
function lineRailColor(item: LogEntry) {
  if (item.level === 'DEBUG' || item.level === 'TRACE') {
    return 'transparent'
  }
  if (item.level === 'ERROR' || item.level === 'CRITICAL') {
    return 'rgba(var(--v-theme-error), 0.7)'
  }
  if (item.level === 'WARNING') {
    return 'rgba(var(--v-theme-warning), 0.65)'
  }
  if (item.category === 'other') {
    return 'transparent'
  }
  return categoryColor(item.category)
}

/** DEBUG 明细不显示类别标记，保持日志安静。 */
function showsCategoryMarker(item: LogEntry) {
  return item.category !== 'other' && item.level !== 'DEBUG' && item.level !== 'TRACE'
}

/** 切换类别筛选。 */
function toggleCategory(category: LogCategory) {
  const selected = selectedCategories.value
  selectedCategories.value = selected.includes(category)
    ? selected.filter(item => item !== category)
    : [...selected, category]
}

/** 判断类别是否在筛选中。 */
function isCategorySelected(category: LogCategory) {
  return selectedCategories.value.includes(category)
}

/** 重置类别筛选。 */
function resetCategories() {
  selectedCategories.value = [...ALL_LOG_CATEGORIES]
}

/** 重启分隔线标记：后端启动时写入的原始分隔行（含全角横线与"系统启动"字样）。 */
const RESTART_MARK_PATTERN = /═{4,}.*系统启动.*═{4,}/

/** 判断原始日志行是否为重启分隔线。 */
function isRestartMarkLine(raw: string) {
  return RESTART_MARK_PATTERN.test(raw)
}

/** 创建重启分隔线展示条目。 */
function createRestartMarkEntry(raw: string): LogEntry {
  return {
    id: ++logSequence,
    raw,
    level: '',
    appName: '',
    timestamp: '',
    timestampMs: null,
    secondKey: '',
    secondDisplay: '',
    displayLevel: 'RESTART:',
    source: '',
    message: raw.replace(/═{4,}/g, '').trim(),
    structured: false,
    isRestartMark: true,
    category: 'other',
    isKeyEvent: false,
  }
}

/** 根据原始日志和解析结果创建展示条目。 */
function createLogEntry(raw: string, parsed?: ParsedLog | null): LogEntry {
  const level = parsed?.level ?? ''
  const appName = parsed?.appName ?? ''
  const timestamp = parsed?.timestamp ?? extractTimestamp(raw)
  const secondKey = getSecondKey(timestamp)
  const category = detectLogCategory(parsed?.source ?? '', parsed?.message ?? raw)

  return {
    id: ++logSequence,
    raw,
    level,
    appName,
    timestamp,
    timestampMs: getTimestampMs(timestamp),
    secondKey,
    secondDisplay: getSecondDisplay(secondKey),
    displayLevel: `${level || 'LOG'}:`,
    source: parsed?.source ?? '',
    message: parsed?.message ?? raw,
    structured: parsed?.structured ?? false,
    isRestartMark: false,
    category,
    isKeyEvent: isKeyEvent(category, parsed?.message ?? raw),
  }
}

/** 解析 Python 风格的日志行。 */
function parsePythonStyleLog(raw: string): ParsedLog | null {
  const match = raw.match(/^([A-Za-z]+):\s+(.*)$/)
  if (!match) {
    return null
  }

  const [, rawLevel, remainder] = match
  const level = normalizeLevel(rawLevel)
  if (!DEFAULT_LEVELS.includes(level)) {
    return null
  }

  const body = remainder.trim()
  const bodyMatch = body.match(
    /^(?:\[([^\]]+)\]\s+)?(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:,\d{3})?)\s+(?:-\s+)?([^\s]+)\s+-\s+(.*)$/,
  )

  return {
    level,
    appName: bodyMatch?.[1] ?? '',
    timestamp: bodyMatch?.[2] ?? extractTimestamp(body),
    source: bodyMatch?.[3] ?? '',
    message: bodyMatch?.[4] ?? extractMessage(body),
    structured: Boolean(bodyMatch),
  }
}

/** 解析中文方括号标记的日志行。 */
function parseBracketStyleLog(raw: string): ParsedLog | null {
  const match = raw.match(/^【([^】]+)】\s*(.*)$/)
  if (!match) {
    return null
  }

  const [, rawLevel, remainder] = match
  const level = normalizeLevel(rawLevel)
  const body = remainder.trim()
  const bodyMatch = body.match(
    /^(?:\[([^\]]+)\]\s+)?(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:,\d{3})?)\s+(?:-\s+)?([^\s]+)\s+-\s+(.*)$/,
  )

  return {
    level,
    appName: bodyMatch?.[1] ?? '',
    timestamp: bodyMatch?.[2] ?? extractTimestamp(body),
    source: bodyMatch?.[3] ?? '',
    message: bodyMatch?.[4] ?? extractMessage(body),
    structured: Boolean(bodyMatch),
  }
}

/** 解析以时间戳开头的日志行。 */
function parseTimestampFirstLog(raw: string): ParsedLog | null {
  const match = raw.match(new RegExp(`^(${TIMESTAMP_PATTERN.source})\\s+\\[?([A-Za-z]+)\\]?\\s*(.*)$`))
  if (!match) {
    return null
  }

  const [, timestamp, rawLevel, remainder] = match
  const level = normalizeLevel(rawLevel)
  if (!DEFAULT_LEVELS.includes(level)) {
    return null
  }

  const body = remainder.trim()
  const bodyMatch = body.match(/^(?:-\s+)?(?:\[([^\]]+)\]\s+)?([^\s]+)\s+-\s+(.*)$/)

  return {
    level,
    appName: bodyMatch?.[1] ?? '',
    timestamp,
    source: bodyMatch?.[2] ?? '',
    message: bodyMatch?.[3] ?? extractMessage(body),
    structured: Boolean(bodyMatch),
  }
}

/** 解析以内联级别开头的日志行。 */
function parseInlineLevelLog(raw: string): ParsedLog | null {
  const match = raw.match(/^\[?([A-Za-z]+)\]?:?\s+(.*)$/)
  if (!match) {
    return null
  }

  const [, rawLevel, remainder] = match
  const level = normalizeLevel(rawLevel)
  if (!DEFAULT_LEVELS.includes(level)) {
    return null
  }

  const body = remainder.trim()
  const timestamp = extractTimestamp(body)
  const bodyWithoutTimestamp = timestamp ? body.replace(timestamp, '').trim() : body
  const bodyMatch = bodyWithoutTimestamp.match(/^(?:\[([^\]]+)\]\s+)?([^\s]+)\s+-\s+(.*)$/)

  return {
    level,
    appName: bodyMatch?.[1] ?? '',
    timestamp,
    source: bodyMatch?.[2] ?? '',
    message: bodyMatch?.[3] ?? extractMessage(bodyWithoutTimestamp),
    structured: Boolean(bodyMatch),
  }
}

/** 将单行原始日志解析为展示条目。 */
function parseLogLine(log: string): LogEntry {
  const raw = stripAnsi(log).replace(/\r/g, '').trimEnd()
  if (isRestartMarkLine(raw)) {
    return createRestartMarkEntry(raw)
  }
  const parsed =
    parsePythonStyleLog(raw) ?? parseBracketStyleLog(raw) ?? parseTimestampFirstLog(raw) ?? parseInlineLevelLog(raw)

  return createLogEntry(raw, parsed)
}

/** 判断日志条目是否符合当前级别和关键字筛选。 */
function matchesLogFilter(item: LogEntry) {
  // 重启分隔线始终显示，作为重启前后的视觉分界
  if (item.isRestartMark) {
    return true
  }

  const matchesLevel = selectedLevel.value === 'ALL' || item.level === selectedLevel.value
  if (!matchesLevel) {
    return false
  }

  if (!selectedCategories.value.includes(item.category)) {
    return false
  }

  if (!normalizedSearchQuery.value) {
    return true
  }

  return [item.raw, item.level, item.appName, item.timestamp, item.source, item.message]
    .join(' ')
    .toLowerCase()
    .includes(normalizedSearchQuery.value)
}

/** 判断日志条目能否合并进当前时间分组。 */
function canMergeIntoGroup(group: LogGroup, item: LogEntry) {
  if (!group.secondKey || !item.secondKey) {
    return false
  }

  if (group.secondKey !== item.secondKey || group.level !== item.level) {
    return false
  }

  if (group.lastTimestampMs !== null && item.timestampMs !== null) {
    return item.timestampMs - group.lastTimestampMs <= GROUP_GAP_MS
  }

  return true
}

/** 判断日志视口是否接近底部。 */
function isNearBottom() {
  if (!logViewportRef.value) {
    return true
  }

  const { scrollTop, scrollHeight, clientHeight } = logViewportRef.value
  return scrollHeight - scrollTop - clientHeight <= SCROLL_BOTTOM_THRESHOLD
}

/** 将日志视口滚动到底部。 */
function scrollToBottom(behavior: ScrollBehavior = 'auto') {
  if (!logViewportRef.value) {
    return
  }

  logViewportRef.value.scrollTo({
    top: logViewportRef.value.scrollHeight,
    behavior,
  })
}

/** 启用日志末尾跟随并清空待查看计数。 */
function enableFollow(behavior: ScrollBehavior = 'auto') {
  followTail.value = true
  pendingLogCount.value = 0

  nextTick(() => {
    scrollToBottom(behavior)
  })
}

/** 将缓冲区中的日志批量写入展示列表。 */
function flushBuffer() {
  if (timeoutId) {
    clearTimeout(timeoutId)
    timeoutId = null
  }

  if (buffer.length === 0) {
    return
  }

  const incomingLogs = buffer
    .flatMap(item => item.split(/\r?\n/))
    .filter(item => item.length > 0)
    .map(parseLogLine)

  buffer.length = 0

  if (incomingLogs.length === 0) {
    return
  }

  const shouldFollow = isNearBottom()

  parsedLogs.value = [...parsedLogs.value, ...incomingLogs].slice(-MAX_LOG_LINES)

  // 首屏阶段：后端把历史日志合并为单条 SSE 消息，首批即包含完整历史，
  // 收到后立即结算显示（不等静默），让日志打开即可见
  if (!initialScrollReady.value) {
    followTail.value = true
    scheduleInitialSettle(0)
    return
  }

  followTail.value = shouldFollow

  if (shouldFollow) {
    enableFollow()
    return
  }

  pendingLogCount.value += incomingLogs.length
}

/** 安排一次延迟缓冲区刷新。 */
function scheduleFlush() {
  if (timeoutId) {
    return
  }

  // 首屏阶段使用更长合并窗口，让 SSE 逐行推送的历史日志尽量一次性渲染
  const delay = initialScrollReady.value ? FLUSH_DELAY : INITIAL_FLUSH_DELAY
  timeoutId = window.setTimeout(() => {
    flushBuffer()
  }, delay)
}

/** 接收并缓存 SSE 日志消息。 */
function handleSSEMessage(event: MessageEvent) {
  if (!event.data) {
    return
  }

  isConnected.value = true
  buffer.push(String(event.data))
  scheduleFlush()
}

const { manager, isConnected } = useSSE(
  `${import.meta.env.VITE_API_BASE_URL}system/logging?logfile=${encodeURIComponent(props.logfile ?? 'moviepilot.log')}&length=1000`,
  handleSSEMessage,
  listenerId,
  {
    backgroundCloseDelay: 5000,
    reconnectDelay: 3000,
    maxReconnectAttempts: 3,
    // 立即建连：日志弹窗强调"打开即见"，不再等 300ms 延迟
    connectDelay: 0,
  },
)

/** 暂停实时日志流。 */
function pauseStream() {
  if (isStreamPaused.value) {
    return
  }

  flushBuffer()
  isStreamPaused.value = true
  isConnected.value = false
  manager.removeMessageListener(listenerId)
}

/** 恢复实时日志流。 */
function resumeStream() {
  if (!isStreamPaused.value) {
    return
  }

  isStreamPaused.value = false
  isConnected.value = false
  manager.addMessageListener(listenerId, handleSSEMessage)
}

/** 切换实时日志流的暂停状态。 */
function toggleStreamState() {
  if (isStreamPaused.value) {
    resumeStream()
    return
  }

  pauseStream()
}

/** 根据滚动位置更新日志末尾跟随状态。 */
function handleScroll() {
  // 首屏结算期间由 scheduleInitialSettle 统一控制滚动与跟随状态
  if (!initialScrollReady.value) {
    return
  }

  if (isNearBottom()) {
    followTail.value = true
    pendingLogCount.value = 0
    return
  }

  followTail.value = false
}

/**
 * 日志视口键盘滚动：PageUp/PageDown 翻页，Home/End 到顶/到底，空格翻页。
 * 容器本身不接收键盘事件，需配合 tabindex="0" 聚焦后生效（与站点日志页面行为一致）。
 */
function handleViewportKeydown(event: KeyboardEvent) {
  const viewport = logViewportRef.value
  if (!viewport) return

  const pageStep = Math.max(viewport.clientHeight - 48, 120)
  let nextTop: number | null = null

  switch (event.key) {
    case 'PageUp':
      nextTop = viewport.scrollTop - pageStep
      break
    case 'PageDown':
      nextTop = viewport.scrollTop + pageStep
      break
    case ' ':
      // Shift+空格向上翻页，与浏览器默认行为一致
      nextTop = viewport.scrollTop + (event.shiftKey ? -pageStep : pageStep)
      break
    case 'Home':
      nextTop = 0
      break
    case 'End':
      nextTop = viewport.scrollHeight
      break
    default:
      return
  }

  // 阻止页面整体滚动，滚动范围收敛在日志视口内
  event.preventDefault()
  viewport.scrollTo({ top: nextTop, behavior: 'auto' })
  // 手动翻页即退出末尾跟随；滚回底部时 handleScroll 会自动恢复
  if (nextTop >= viewport.scrollHeight - viewport.clientHeight - SCROLL_BOTTOM_THRESHOLD) {
    followTail.value = true
    pendingLogCount.value = 0
  } else {
    followTail.value = false
  }
}

watch(lastVisibleLogId, (currentId, previousId) => {
  if (!followTail.value || currentId === previousId) {
    return
  }

  nextTick(() => {
    scrollToBottom()
  })
})

/**
 * 首屏日志稳定后一次性滚到底并显示。
 *
 * 初始历史日志会分多批（SSE 分包 + 缓冲刷新）到达，若每批都渲染并滚动，
 * 内容高度会连续变化，视觉上就是"跳一下"。这里在就绪前保持日志区不可见，
 * 等新日志静默一小段时间后，统一滚到底部再显示。
 */
function scheduleInitialSettle(delay = INITIAL_SETTLE_DELAY) {
  if (initialScrollReady.value) {
    return
  }
  if (initialSettleTimerId) {
    window.clearTimeout(initialSettleTimerId)
  }
  initialSettleTimerId = window.setTimeout(() => {
    // 还没有任何日志时保持隐藏，等首批数据到达后由 flushBuffer 重新调度，
    // 避免先显示空态、再追加内容造成跳变
    if (parsedLogs.value.length === 0) {
      return
    }
    nextTick(() => {
      scrollToBottom()
      // 再等一帧，确保滚动位置已提交到渲染层
      window.requestAnimationFrame(() => {
        initialScrollReady.value = true
        followTail.value = true
        pendingLogCount.value = 0
      })
    })
  }, delay)
}

onMounted(() => {
  // 立即进入挂载态：SSE 历史日志一到就有内容，避免额外的等待感
  isMounted.value = true
  nextTick(() => {
    scrollToBottom()
    scheduleInitialSettle()
  })
  // 兜底：即使日志持续不断（迟迟等不到静默），也强制显示，避免长时间空白
  initialReadyFallbackTimerId = window.setTimeout(() => {
    if (initialScrollReady.value) {
      return
    }
    nextTick(() => {
      scrollToBottom()
      window.requestAnimationFrame(() => {
        initialScrollReady.value = true
        followTail.value = true
        pendingLogCount.value = 0
      })
    })
  }, 800)
})

onUnmounted(() => {
  if (mountTimerId) {
    clearTimeout(mountTimerId)
  }
  if (initialSettleTimerId) {
    clearTimeout(initialSettleTimerId)
  }
  if (initialReadyFallbackTimerId) {
    clearTimeout(initialReadyFallbackTimerId)
  }

  flushBuffer()
})
</script>

<template>
  <VProgressLinear v-if="!isStreamPaused" class="logging-live-progress" indeterminate color="primary" height="1" />
  <div
    class="logging-view"
    :class="{ 'is-dark-theme': isDarkTheme, 'is-transparent-theme': isTransparentTheme }"
    :style="loggingViewStyle"
  >
    <div class="logging-toolbar">
      <VBtnToggle
        v-if="display.mdAndUp.value"
        v-model="selectedLevel"
        mandatory
        density="compact"
        variant="text"
        selected-class="logging-level-toggle__button--active"
        class="logging-level-toggle"
      >
        <VBtn
          v-for="level in levelOptions"
          :key="level"
          :value="level"
          :class="[`logging-level-toggle__button--${level.toLowerCase()}`]"
          class="logging-level-toggle__button"
        >
          {{ level === 'ALL' ? t('common.all') : level }}
        </VBtn>
      </VBtnToggle>

      <VSelect
        v-else
        v-model="selectedLevel"
        :items="levelOptions"
        density="compact"
        variant="plain"
        hide-details
        class="logging-level-select"
        :menu-props="{ width: 'auto' }"
      >
        <template #selection="{ item }">
          <span
            :class="item.value === 'ALL' ? 'text-primary' : `text-${logColorMap[item.value] || 'secondary'}`"
            class="font-weight-medium"
          >
            {{ item.value === 'ALL' ? t('logging.allLevels') : item.value }}
          </span>
        </template>
        <template #item="{ props, item }">
          <VListItem v-bind="props" density="compact">
            <template #title>
              <span
                :class="item.value === 'ALL' ? 'text-primary' : `text-${logColorMap[item.value] || 'secondary'}`"
                class="font-weight-medium"
              >
                {{ item.value === 'ALL' ? t('logging.allLevels') : item.value }}
              </span>
            </template>
          </VListItem>
        </template>
      </VSelect>

      <span class="logging-toolbar-divider" />

      <VMenu location="bottom start" :close-on-content-click="false">
        <template #activator="{ props: menuProps }">
          <button
            v-bind="menuProps"
            type="button"
            class="logging-category-pill"
            :class="{ 'is-filtered': isCategoryFiltered }"
            :title="t('logging.categories')"
          >
            <VIcon icon="mdi-tag-multiple-outline" size="14" />
            <span>{{ t('logging.categoryFilter') }}：{{ categoryFilterLabel }}</span>
            <VIcon icon="mdi-chevron-down" size="14" />
          </button>
        </template>
        <VList density="compact" class="logging-category-menu">
          <VListItem
            v-for="category in LOG_CATEGORIES"
            :key="category.key"
            @click="toggleCategory(category.key)"
          >
            <template #prepend>
              <span class="logging-category-swatch" :style="{ backgroundColor: categoryColor(category.key) }" />
            </template>
            <template #title>
              {{ categoryLabel(category.key) }}
            </template>
            <template #append>
              <VIcon v-if="isCategorySelected(category.key)" icon="mdi-check" size="16" />
            </template>
          </VListItem>
          <VListItem v-if="isCategoryFiltered" @click="resetCategories">
            <template #prepend>
              <VIcon icon="mdi-filter-remove-outline" size="16" />
            </template>
            <template #title>{{ t('logging.allCategories') }}</template>
          </VListItem>
        </VList>
      </VMenu>

      <VTextField
        v-model="searchQuery"
        class="logging-search"
        density="compact"
        variant="plain"
        hide-details
        clearable
        @click:clear="searchQuery = ''"
        prepend-inner-icon="mdi-magnify"
        :placeholder="t('logging.searchPlaceholder')"
      />
    </div>

    <div
      ref="logViewportRef"
      class="logging-shell is-wrap"
      :class="{ 'is-initializing': !initialScrollReady }"
      tabindex="0"
      @scroll.passive="handleScroll"
      @keydown="handleViewportKeydown"
    >
      <div v-if="!isMounted" class="logging-loading-overlay">
        <LoadingBanner :text="t('logging.initializing') + ' ...'" />
      </div>

      <div v-else-if="filteredGroups.length === 0" class="logging-empty">
        <VIcon :icon="parsedLogs.length === 0 ? 'mdi-console-line' : 'mdi-filter-remove-outline'" size="20" />
        <span>
          {{ parsedLogs.length === 0 ? t('logging.waitingForLogs') : t('common.noMatchingData') }}
        </span>
      </div>

      <div v-else class="logging-list">
        <template v-for="(line, index) in visibleLogLines" :key="line.key">
          <div v-if="showLineDayDivider(index)" class="logging-day">{{ line.day }}</div>

          <div v-if="line.item.isRestartMark" class="logging-record logging-record--restart">
            <div class="logging-restart-divider">
              <span class="logging-restart-divider__rule" />
              <VIcon icon="mdi-restart" size="14" />
              <span class="logging-restart-divider__text">{{ line.item.message }}</span>
              <span class="logging-restart-divider__rule" />
            </div>
          </div>

          <div v-else class="logging-record">
            <div class="logging-record-time">{{ line.time }}</div>

            <div
              class="logging-record-panel"
              :class="`is-level-${(line.item.level || 'plain').toLowerCase()}`"
            >
              <div
                class="logging-record-line"
                :class="`level-${(line.item.level || 'plain').toLowerCase()}`"
                :data-category="line.item.category"
              >
                <div class="logging-record-level" :class="`level-${(line.item.level || 'plain').toLowerCase()}`">
                  {{ line.item.displayLevel.replace(/:$/, '') }}
                </div>

                <div v-if="line.item.appName" class="logging-record-app">[{{ line.item.appName }}]</div>

                <span class="logging-record-category" :title="categoryLabel(line.item.category)">
                  <VIcon
                    v-if="showsCategoryMarker(line.item)"
                    :icon="categoryIcon(line.item.category)"
                    :style="{ color: categoryColor(line.item.category) }"
                    size="14"
                  />
                </span>

                <div class="logging-record-body">
                  {{ line.item.message }}
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */
.logging-view {
  --logging-shell-backdrop-filter: none;
  --logging-shell-background: linear-gradient(180deg, var(--logging-shell-bg), rgba(var(--v-theme-surface), 0.9));
  --logging-shell-bg: rgba(var(--v-theme-surface), 0.96);
  --logging-record-bg-even: rgba(var(--v-theme-surface-variant), 0.01);
  --logging-record-bg-odd: rgba(var(--v-theme-surface-variant), 0.005);
  --logging-text: rgba(var(--v-theme-on-surface), 0.88);
  --logging-toolbar-control-size: 2rem;
  --logging-muted: rgba(var(--v-theme-on-surface), 0.56);

  display: flex;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 20rem;
}

.logging-view.is-dark-theme {
  --logging-shell-bg: rgba(var(--v-theme-surface), 0.72);
  --logging-record-bg-even: rgba(var(--v-theme-on-surface), 0.02);
  --logging-record-bg-odd: rgba(var(--v-theme-on-surface), 0.008);
  --logging-border: rgba(var(--v-theme-on-surface), 0.12);
  --logging-shadow: inset 0 1px 0 rgba(255, 255, 255, 4%);
}

.logging-view.is-transparent-theme {
  --logging-shell-bg: transparent;
  --logging-record-bg-even: transparent;
  --logging-record-bg-odd: transparent;
  --logging-border: rgba(var(--v-theme-on-surface), 0.1);
  --logging-shadow: none;
}

.logging-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  padding-block: 0.5rem;
  padding-inline: 1.25rem;
}

.logging-search {
  flex: 1 1 9rem;
  min-inline-size: 5rem;
}

.logging-stream-action {
  color: var(--logging-muted);
}

.logging-stream-action.is-live {
  color: rgb(var(--v-theme-success));
}

/* 等级与分类之间的竖分隔 */
.logging-toolbar-divider {
  flex: 0 0 1px;
  align-self: center;
  background: rgba(var(--v-theme-on-surface), 0.1);
  block-size: 18px;
  inline-size: 1px;
}

/* 类别筛选按钮：与等级按钮同为浅灰圆角，筛选生效时高亮 */
.logging-category-pill {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  border: 0;
  border-radius: 8px;
  background: rgba(var(--v-theme-on-surface), 0.045);
  color: var(--logging-muted);
  cursor: pointer;
  font-size: 0.72rem;
  font-weight: 600;
  block-size: 1.75rem;
  padding-inline: 0.625rem;
  white-space: nowrap;
}

.logging-category-pill:hover {
  background: rgba(var(--v-theme-on-surface), 0.085);
}

.logging-category-pill.is-filtered {
  background: rgba(var(--v-theme-primary), 0.11);
  color: rgb(var(--v-theme-primary));
}

.logging-category-menu {
  min-inline-size: 9rem;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  background-color: rgb(var(--v-theme-surface)) !important;
  box-shadow: 0 8px 24px rgba(16, 20, 30, 0.12);
}

.logging-category-swatch {
  display: inline-block;
  flex: 0 0 auto;
  border-radius: 999px;
  block-size: 0.625rem;
  inline-size: 0.625rem;
  margin-inline-end: 0.75rem;
}

.logging-search :deep(.v-field) {
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.045) !important;
  box-shadow: none !important;
}

.logging-search :deep(.v-field__outline),
.logging-search :deep(.v-field__overlay) {
  display: none;
}

.logging-search :deep(.v-field__input) {
  font-size: 0.72rem;
  padding-inline-start: 0;
}

.logging-level-select {
  flex: 0 0 7rem;
  min-inline-size: 7rem;
}

.logging-level-toggle {
  flex: 0 0 auto;
  overflow: hidden;
  gap: 2px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  block-size: 1.75rem;
  box-shadow: none !important;
}

.logging-level-toggle :deep(.logging-level-toggle__button) {
  border: 0 !important;
  border-radius: 8px;
  block-size: 1.75rem;
  color: var(--logging-muted);
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0;
  min-inline-size: auto;
  padding-inline: 0.7rem;
  text-transform: none;
}

.logging-level-toggle :deep(.logging-level-toggle__button--debug) {
  color: rgb(var(--v-theme-secondary));
}

.logging-level-toggle :deep(.logging-level-toggle__button--info) {
  color: rgb(var(--v-theme-success));
}

.logging-level-toggle :deep(.logging-level-toggle__button--warning) {
  color: rgb(var(--v-theme-warning));
}

.logging-level-toggle :deep(.logging-level-toggle__button--error) {
  color: rgb(var(--v-theme-error));
}

.logging-level-toggle :deep(.logging-level-toggle__button--active) {
  background: rgba(var(--v-theme-primary), 0.16);
  color: rgb(var(--v-theme-primary));
}

.logging-level-select :deep(.v-field) {
  border-radius: var(--app-field-radius);
  background: transparent !important;
  box-shadow: none !important;
}

.logging-level-select :deep(.v-field__outline),
.logging-level-select :deep(.v-field__overlay) {
  display: none;
}

.logging-level-select :deep(.v-field__input) {
  padding-inline: 0;
}

@media (width >= 960px) {
  .logging-toolbar {
    padding-block-start: 0.25rem;
  }

  .logging-search,
  .logging-stream-action {
    align-self: center;
  }

  .logging-search :deep(.v-field) {
    display: flex;
    align-items: center;
    block-size: var(--logging-toolbar-control-size);
    min-block-size: var(--logging-toolbar-control-size);
  }

  .logging-search :deep(.v-field__field),
  .logging-search :deep(.v-field__input),
  .logging-search :deep(.v-field__prepend-inner),
  .logging-search :deep(.v-field__clearable) {
    align-items: center;
    min-block-size: var(--logging-toolbar-control-size);
  }

  .logging-search :deep(.v-field__input) {
    padding-block: 0;
  }

  .logging-search :deep(.v-field__prepend-inner),
  .logging-search :deep(.v-field__clearable) {
    padding-block: 0;
  }

  .logging-stream-action {
    block-size: var(--logging-toolbar-control-size);
    inline-size: var(--logging-toolbar-control-size);
  }
}

.logging-shell {
  position: relative;
  overflow: auto;
  flex: 1 1 auto;
  padding: 0.75rem 1.25rem;
  border: 1px solid var(--logging-border);
  -webkit-backdrop-filter: var(--logging-shell-backdrop-filter);
  backdrop-filter: var(--logging-shell-backdrop-filter);
  background: var(--logging-shell-background);
  box-shadow: var(--logging-shadow);
}

/* 键盘翻页（PageUp/PageDown/Home/End）需要在视口聚焦时生效，聚焦态给出正向反馈 */
.logging-shell:focus {
  outline: none;
  border-color: rgba(var(--v-theme-primary), 0.55);
}

.logging-shell:focus-visible {
  outline: 2px solid rgba(var(--v-theme-primary), 0.45);
  outline-offset: -2px;
}

/* 首屏滚动到底完成前隐藏内容，避免打开日志时的闪动 */
.logging-shell.is-initializing {
  visibility: hidden;
}

.logging-view.is-transparent-theme .logging-shell {
  backdrop-filter: none;
  background: transparent;
}

.logging-loading-overlay {
  position: sticky;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  backdrop-filter: blur(2px);
  background: linear-gradient(180deg, rgba(var(--v-theme-surface), 0.72), rgba(var(--v-theme-surface), 0.64));
  inset-block-start: 0;
  margin-block-end: 0.75rem;
  margin-inline: -0.875rem;
  padding-block: 0.5rem 0.75rem;
  padding-inline: 0.875rem;
}

.logging-view.is-dark-theme .logging-loading-overlay {
  background: linear-gradient(180deg, rgba(var(--v-theme-surface), 0.62), rgba(var(--v-theme-surface), 0.52));
}

.logging-view.is-transparent-theme .logging-loading-overlay {
  backdrop-filter: none;
  background: transparent;
}

.logging-loading-overlay :deep(.initial-loading-container) {
  min-block-size: 10rem;
}

.logging-live-progress :deep(.v-progress-linear__background) {
  opacity: 0.12;
}

.logging-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  block-size: 100%;
  color: var(--logging-muted);
  gap: 0.5rem;
  min-block-size: 16rem;
}

.logging-list {
  display: flex;
  flex-direction: column;
  gap: 0;
  min-inline-size: 100%;
}

.logging-day {
  position: sticky;
  z-index: 2;
  inset-block-start: 0;
  margin-inline: -0.75rem;
  padding: 0.3rem 0.75rem;
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.06);
  background: rgba(var(--v-theme-surface), 0.96);
  color: var(--logging-muted);
  font-size: 0.66rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
}

.logging-record {
  display: grid;
  align-items: start;
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.055);
  grid-template-columns: 4.6rem minmax(0, 1fr);
}

.logging-record--restart {
  display: block;
  border-block-end: 0;
}

.logging-record--restart .logging-restart-divider {
  grid-column: auto;
}

/* 重启分隔横幅：跨全宽展示，醒目区分本次启动前后的日志 */
.logging-restart-divider {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  grid-column: 1 / -1;
  margin-block: 0.375rem;
  padding-block: 0.375rem;
  color: rgb(var(--v-theme-primary));
}

.logging-restart-divider__rule {
  flex: 1 1 auto;
  block-size: 1px;
  background: currentColor;
  opacity: 0.45;
}

.logging-restart-divider__text {
  font-family: 'JetBrains Mono', 'Fira Code', Consolas, monospace;
  font-size: 0.8125rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  opacity: 0.95;
  white-space: nowrap;
}

.logging-record-time {
  color: var(--logging-muted);
  font-family: 'JetBrains Mono', 'Fira Code', Consolas, monospace;
  font-size: 0.72rem;
  font-weight: 500;
  line-height: 1.6;
  padding-block: 0.3rem;
  white-space: nowrap;
}

.logging-record-panel {
  display: flex;
  align-items: stretch;
  border: 0;
  border-radius: 0;
  gap: 0;
  min-inline-size: 0;
  /* 行首留白：异常级别的左侧色条与文字保持间隙，各级别文字对齐不变 */
  padding: 0;
  padding-inline-start: 0.5rem;
}

.logging-record-panel.is-even,
.logging-record-panel.is-odd {
  background: transparent;
}

/* 异常级别整行淡色底 + 左侧色条，方便快速扫到 */
.logging-record-panel.is-level-error {
  background: rgba(var(--v-theme-error), 0.035);
  box-shadow: inset 2px 0 0 rgb(var(--v-theme-error));
}

.logging-record-panel.is-level-warning {
  background: rgba(var(--v-theme-warning), 0.035);
  box-shadow: inset 2px 0 0 rgb(var(--v-theme-warning));
}

.logging-view.is-dark-theme .logging-record-panel {
  border-color: rgba(var(--v-theme-on-surface), 0.08);
}

.logging-record-accent {
  display: none;
}

.logging-record-lines {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.125rem;
  min-inline-size: 0;
}

.logging-record-line {
  display: flex;
  align-items: flex-start;
  color: var(--logging-text);
  font-family: 'JetBrains Mono', 'Fira Code', Consolas, monospace;
  font-size: 0.72rem;
  gap: 0.5rem;
  line-height: 1.55;
  min-inline-size: max-content;
  padding-block: 0.18rem;
}

.logging-shell.is-wrap .logging-record-line {
  min-inline-size: 0;
}

/* 行首类别色轨：其他类别透明，保证所有行左侧对齐 */
.logging-record-rail {
  display: none;
}

/* 类别图标占位：其他类别不显示图标但保留宽度，消息正文保持对齐 */
.logging-record-category {
  display: inline-flex;
  flex: 0 0 14px;
  align-items: center;
  justify-content: center;
  align-self: flex-start;
  block-size: 1.2em;
  inline-size: 14px;
  margin-block-start: 0.12em;
}

/* 关键事件不再加粗，保持统一字号 */
.logging-record-line.is-key-event .logging-record-body {
  font-weight: inherit;
}

.logging-record-level {
  flex: 0 0 3.6rem;
  font-size: 0.62rem;
  font-weight: 800;
  letter-spacing: 0.04em;
  min-inline-size: 3.6rem;
  padding-block-start: 0.1em;
}

.logging-record-body {
  color: var(--logging-text);
  min-inline-size: 0;
  white-space: pre;
}

.logging-record-app {
  flex: 0 0 auto;
  color: var(--logging-muted);
}

.logging-record-app {
  color: rgba(var(--v-theme-on-surface), 0.72);
}

.logging-shell.is-wrap .logging-record-body {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.logging-record-level.level-trace,
.logging-record-level.level-debug {
  color: rgb(var(--v-theme-secondary));
}

.logging-record-level.level-info {
  color: rgb(var(--v-theme-success));
}

.logging-record-level.level-warning {
  color: rgb(var(--v-theme-warning));
}

.logging-record-level.level-error,
.logging-record-level.level-critical {
  color: rgb(var(--v-theme-error));
}

.logging-record-level.level-plain {
  color: var(--logging-muted);
}

.logging-record-accent.level-trace,
.logging-record-accent.level-debug {
  background-color: rgb(var(--v-theme-secondary));
}

.logging-record-accent.level-info {
  background-color: rgb(var(--v-theme-success));
}

.logging-record-accent.level-warning {
  background-color: rgb(var(--v-theme-warning));
}

.logging-record-accent.level-error,
.logging-record-accent.level-critical {
  background-color: rgb(var(--v-theme-error));
}

.logging-record-accent.level-plain {
  background-color: rgba(var(--v-theme-on-surface), 0.24);
}

.logging-latest-action {
  position: sticky;
  display: flex;
  justify-content: flex-end;
  inset-block-end: 0.75rem;
  margin-block-start: 0.75rem;
  pointer-events: none;
}

.logging-latest-action :deep(.v-btn) {
  box-shadow: 0 8px 24px rgba(15, 23, 42, 16%);
  pointer-events: auto;
}

@media (width <= 960px) {
  .logging-view {
    flex: 1 1 auto;
    block-size: auto;
    min-block-size: 0;
  }

  .logging-record {
    gap: 0.375rem;
    grid-template-columns: 9.5rem minmax(0, 1fr);
  }

  .logging-record-level {
    flex-basis: 4.75rem;
    min-inline-size: 4.75rem;
  }
}

@media (width <= 640px) {
  .logging-view {
    gap: 0.5rem;
    min-block-size: 0;
  }

  .logging-record {
    gap: 0.25rem;
    grid-template-columns: minmax(0, 1fr);
  }

  .logging-record-time {
    padding-block: 0;
  }

  .logging-record-panel {
    padding-block: 0.5rem;
    padding-inline: 0.625rem;
  }

  .logging-record-line {
    gap: 0.5rem;
  }

  .logging-shell {
    padding: 0.625rem;
  }

  .logging-loading-overlay {
    margin-inline: -0.625rem;
    padding-inline: 0.625rem;
  }
}
</style>
