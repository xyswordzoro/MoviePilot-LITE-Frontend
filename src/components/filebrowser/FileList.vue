<script lang="ts" setup>
import type { AxiosRequestConfig, AxiosInstance } from 'axios'
import type { PropType } from 'vue'
import { useConfirm } from '@/composables/useConfirm'
import { useToast } from 'vue-toastification'
import { formatBytes } from '@core/utils/formatters'
import type { ApiResponse, Context, EndPoints, FileItem, ManualScrapeOptions } from '@/api/types'
import api from '@/api'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'
import { useBackground } from '@/composables/useBackground'
import { usePWA } from '@/composables/usePWA'
import { useAvailableHeight } from '@/composables/useAvailableHeight'
import { useKeepAliveRefresh, type KeepAliveRefreshContext } from '@/composables/useKeepAliveRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'

const FileRenameDialog = defineAsyncComponent(() => import('../dialog/FileRenameDialog.vue'))
const MediaInfoDialog = defineAsyncComponent(() => import('../dialog/MediaInfoDialog.vue'))
const ProgressDialog = defineAsyncComponent(() => import('../dialog/ProgressDialog.vue'))
const ReorganizeDialog = defineAsyncComponent(() => import('../dialog/ReorganizeDialog.vue'))
const ScrapeDialog = defineAsyncComponent(() => import('../dialog/ScrapeDialog.vue'))

// 国际化
const { t } = useI18n()
const { useProgressSSE } = useBackground()

// 显示器宽度
const display = useDisplay()

const { appMode } = usePWA()

// 计算列表可用高度
const { availableHeight: listAvailableHeight } = useAvailableHeight(100, 300)

// 输入参数
const inProps = defineProps({
  icons: Object,
  endpoints: Object as PropType<EndPoints>,
  // Axios 实例是可调用函数，运行时 prop 类型需与其实际形态一致。
  axios: {
    type: Function as PropType<AxiosInstance>,
    required: true,
  },
  refreshpending: Boolean,
  item: {
    type: Object as PropType<FileItem>,
    required: true,
  },
  sort: String,
  showTree: Boolean,
  // 大小写敏感开关（由工具栏托管，支持 v-model:ignoreCase）
  ignoreCase: {
    type: Boolean,
    default: true,
  },
  // 选择模式（由工具栏托管，支持 v-model:selectMode）
  selectMode: {
    type: Boolean,
    default: false,
  },
  // 过滤关键词（由工具栏搜索框托管，支持 v-model:filter）
  filter: {
    type: String,
    default: '',
  },
  active: {
    type: Boolean,
    default: true,
  },
})

// 对外事件
const emit = defineEmits([
  'loading',
  'pathchanged',
  'refreshed',
  'filedeleted',
  'renamed',
  'items-updated',
  'update:ignoreCase',
  'update:selectMode',
  'update:filter',
  'update:selectedCount',
])

// 确认框
const createConfirm = useConfirm()

// 提示框
const $toast = useToast()

// 是否选择模式：状态由工具栏托管，这里只做读写代理
const selectMode = computed({
  get: () => inProps.selectMode,
  set: value => emit('update:selectMode', value),
})

// 是否正在加载
const loading = ref(true)

// 重命名loading
const renameLoading = ref(false)

// 识别进度文本
const progressText = ref(t('common.pleaseWait'))

// 识别进度
const progressValue = ref(0)

// 内容列表
const items = ref<FileItem[]>([])

// 过滤条件：状态由工具栏搜索框托管，这里只做读写代理
const filter = computed({
  get: () => inProps.filter,
  set: value => emit('update:filter', value),
})

// 是否忽略大小写：状态由工具栏托管，这里只做读写代理
const ignoreCase = computed({
  get: () => inProps.ignoreCase,
  set: value => emit('update:ignoreCase', value),
})

// 新名称
const newName = ref('')

// 处理目录内所有文件
const renameAll = ref(false)

// 当前操作项
const currentItem = ref<FileItem>()

// 选中的项目
const selected = ref<FileItem[]>([])

// 选中数量同步给工具栏
watch(
  () => selected.value.length,
  count => emit('update:selectedCount', count),
  { immediate: true },
)

// 生成文件项稳定键，用于去重和状态同步。
function getFileItemKey(item?: FileItem) {
  return [item?.storage ?? inProps.item.storage ?? '', item?.type ?? '', item?.path ?? ''].join('|')
}

// 按存储、类型和路径去重文件项。
function dedupeFileItems(fileItems: FileItem[]) {
  const uniqueItems = new Map<string, FileItem>()
  fileItems.forEach(item => {
    uniqueItems.set(getFileItemKey(item), item)
  })

  return Array.from(uniqueItems.values())
}

// 列表刷新后将选中项同步为最新文件对象。
function syncSelectedItems(nextItems: FileItem[] = items.value) {
  if (!selected.value.length) return

  const currentItemMap = new Map(nextItems.map(item => [getFileItemKey(item), item]))
  selected.value = dedupeFileItems(selected.value)
    .map(item => currentItemMap.get(getFileItemKey(item)))
    .filter((item): item is FileItem => !!item)
}

const selectedKeys = computed(() => new Set(selected.value.map(item => getFileItemKey(item))))

// 判断文件项当前是否已选中。
function isSelected(item: FileItem) {
  return selectedKeys.value.has(getFileItemKey(item))
}

// 更新单个文件项的选中状态。
function setItemSelected(item: FileItem, checked: boolean) {
  const itemKey = getFileItemKey(item)

  if (checked) {
    if (!selectedKeys.value.has(itemKey)) {
      selected.value = [...selected.value, item]
    }
    return
  }

  selected.value = selected.value.filter(selectedItem => getFileItemKey(selectedItem) !== itemKey)
}

// 识别结果
const nameTestResult = ref<Context>()

let renameDialogController: ReturnType<typeof openSharedDialog> | null = null
let progressDialogController: ReturnType<typeof openSharedDialog> | null = null

// 打开共享进度弹窗并记录控制器，方便 SSE 更新文本和进度值。
function openProgressDialog(text = progressText.value, value = progressValue.value) {
  progressDialogController?.close()
  progressDialogController = openSharedDialog(ProgressDialog, { text, value }, {}, { closeOn: false })
}

// 关闭当前共享进度弹窗。
function closeProgressDialog() {
  progressDialogController?.close()
  progressDialogController = null
}

// 弹出菜单
const dropdownItems = ref<{ [key: string]: any }[]>([])

// 进度是否激活
const progressActive = ref(false)

// 将 glob 模式转换为正则表达式
function globToRegex(pattern: string, flags: string = ''): RegExp {
  const regexStr = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${regexStr}$`, flags)
}

// 通用过滤
const filteredItems = computed(() => {
  const filterValue = filter.value
  if (!filterValue) {
    return items.value
  }

  // 通配符模式
  if (filterValue.includes('*') || filterValue.includes('?')) {
    const flags = ignoreCase.value ? 'i' : ''
    const regex = globToRegex(filterValue, flags)
    return items.value.filter(item => regex.test(item.name ?? ''))
  }

  // 子字符串模式
  if (ignoreCase.value) {
    const lowerCaseFilter = filterValue.toLowerCase()
    return items.value.filter(item => (item.name ?? '').toLowerCase().includes(lowerCaseFilter))
  } else {
    return items.value.filter(item => (item.name ?? '').includes(filterValue))
  }
})

// 目录过滤
const dirs = computed(() => filteredItems.value.filter(item => item.type === 'dir'))

// 文件过滤
const files = computed(() => filteredItems.value.filter(item => item.type === 'file'))

// 虚拟列表数据，保持引用稳定，避免模板内联展开数组导致虚拟列表重算。
const displayItems = computed(() => [...dirs.value, ...files.value])
// 是否文件
const isFile = computed(() => inProps.item.type == 'file')

// 需要整理的文件项
const transferItems = ref<FileItem[]>([])

// 当前图片地址
const currentImgLink = ref('')

let imageRequestSeed = 0
// request seed 决定响应提交和内部 loading 归属；外部 loading 按非静默调用配对，重叠时也分别完成事件收口。
let listLoadingRequestSeed = 0
let listRequestSeed = 0

// 释放当前图片预览使用的临时对象地址。
function revokeCurrentImgLink() {
  if (!currentImgLink.value) return

  URL.revokeObjectURL(currentImgLink.value)
  currentImgLink.value = ''
}

// 是否为图片文件
const isImage = computed(() => {
  const ext = inProps.item.path?.split('.').pop()?.toLowerCase()
  return ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'].includes(ext ?? '')
})

// 退出选择模式时清空已选项目
watch(selectMode, value => {
  if (!value) selected.value = []
})

// 退出多选模式
function exitSelectMode() {
  selectMode.value = false
  selected.value = []
}

// 调API加载文件夹内的内容
async function list_files(context: KeepAliveRefreshContext = {}) {
  const requestSeed = ++listRequestSeed
  const silentRefresh = Boolean(context.silent && items.value.length > 0)

  if (!silentRefresh) {
    listLoadingRequestSeed = requestSeed
    loading.value = true
    emit('loading', true)
  }

  try {
    // 参数
    const url = inProps.endpoints?.list.url.replace(/{sort}/g, inProps.sort || 'name')

    const config: AxiosRequestConfig<FileItem> = {
      url,
      method: inProps.endpoints?.list.method || 'get',
      data: inProps.item,
    }

    // 加载数据
    const data = (await inProps.axios.request<FileItem[], FileItem[]>(config)) ?? []
    if (requestSeed !== listRequestSeed) return

    items.value = data
    syncSelectedItems(data)

    // 通知父组件文件列表更新
    emit('items-updated', items.value)
  } catch (error) {
    console.error(error)
  } finally {
    if (!silentRefresh) {
      emit('loading', false)
      if (requestSeed === listLoadingRequestSeed) loading.value = false
    }
  }
}

// 请求删除文件项，由单项或批量操作分别决定反馈和刷新策略。
async function requestDeleteItem(item: FileItem) {
  const config: AxiosRequestConfig<FileItem> = {
    url: inProps.endpoints?.delete.url,
    method: inProps.endpoints?.delete.method || 'post',
    data: item,
  }
  return inProps.axios.request<ApiResponse<unknown>, ApiResponse<unknown>>(config)
}

// 删除项目
async function deleteItem(item: FileItem, confirm: boolean = true) {
  if (confirm) {
    const confirmed = await createConfirm({
      title: t('common.confirm'),
      content: t('file.confirmFileDelete', {
        type: item.type === 'dir' ? t('file.directory') : t('file.file'),
        name: item.name,
      }),
    })
    if (!confirmed) return
  }

  // 加载中
  emit('loading', true)

  try {
    const result = await requestDeleteItem(item)
    if (!result.success) {
      $toast.error(result.message || t('common.error'))
      return false
    }

    emit('filedeleted')
    await list_files()
    return true
  } catch (error) {
    console.error(error)
    $toast.error(error instanceof Error ? error.message : t('common.error'))
    return false
  } finally {
    emit('loading', false)
  }
}

// 批量删除
async function batchDelete() {
  if (!selected.value.length) return

  const confirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('file.confirmBatchDelete', { count: selected.value.length }),
  })

  if (!confirmed) return

  // 显示进度条
  progressValue.value = 0
  openProgressDialog(progressText.value, progressValue.value)
  emit('loading', true)

  try {
    const selectedItems = dedupeFileItems(selected.value)
    const failedItems: FileItem[] = []

    // 删除选中的项目
    for (const [index, item] of selectedItems.entries()) {
      progressText.value = t('file.deleting', { name: item.name })
      progressValue.value = Math.round(((index + 1) / selectedItems.length) * 100)
      progressDialogController?.updateProps({ text: progressText.value, value: progressValue.value })
      try {
        const result = await requestDeleteItem(item)
        if (!result.success) failedItems.push(item)
      } catch (error) {
        console.error(error)
        failedItems.push(item)
      }
    }

    if (failedItems.length) {
      selected.value = failedItems
      $toast.error(`${t('common.error')}: ${failedItems.map(item => item.name).join(', ')}`)
    } else {
      exitSelectMode()
    }
  } finally {
    // 关闭进度条
    closeProgressDialog()

    // 重新加载
    try {
      await list_files({ silent: true })
    } finally {
      emit('loading', false)
    }
  }
}

// 切换路径
function changePath(item: FileItem) {
  item.path = inProps.item.path + item.name + (item.type === 'dir' ? '/' : '')
  emit('pathchanged', item)
}

// 点击列表项
function listItemClick(item: FileItem) {
  if (selectMode.value) {
    setItemSelected(item, !isSelected(item))
    return false
  }
  changePath(item)
}

// 新窗口中下载文件
async function download(item: FileItem) {
  const url = inProps.endpoints?.download.url
  // 下载文件
  const config: AxiosRequestConfig<FileItem> = {
    url,
    method: inProps.endpoints?.download.method || 'post',
    data: item,
    responseType: 'blob',
  }
  // 加载数据
  const result: Blob = await inProps.axios.request<Blob, Blob>(config)
  if (result) {
    const downloadUrl = URL.createObjectURL(result)
    window.open(downloadUrl, '_blank')
    setTimeout(() => {
      URL.revokeObjectURL(downloadUrl)
    }, 60000)
  }
}

// 获取图片地址
async function getImgLink(item: FileItem) {
  const requestSeed = ++imageRequestSeed
  const url = inProps.endpoints?.image.url
  // 下载文件
  const config: AxiosRequestConfig<FileItem> = {
    url,
    method: inProps.endpoints?.image.method || 'post',
    data: item,
    responseType: 'blob',
  }
  // 加载二进制数据
  const result: Blob = await inProps.axios.request<Blob, Blob>(config)
  if (result && requestSeed === imageRequestSeed) {
    // 创建图片地址
    revokeCurrentImgLink()
    currentImgLink.value = URL.createObjectURL(result)
  }
}

// 如果当前是图片且是文件，则获取图片地址
watch(
  () => inProps.item,
  async () => {
    imageRequestSeed += 1
    revokeCurrentImgLink()
    if (isImage.value && isFile.value) {
      await getImgLink(inProps.item)
    }
  },
  { immediate: true },
)

// 显示重命名弹窗
function showRenmae(item: FileItem) {
  currentItem.value = item
  newName.value = item.name
  renameAll.value = false
  openRenameDialog()
}

// 打开共享重命名弹窗，并双向同步当前文件名和递归选项。
function openRenameDialog() {
  renameDialogController = openSharedDialog(
    FileRenameDialog,
    {
      item: currentItem.value,
      loading: renameLoading.value,
      name: newName.value,
      recursive: renameAll.value,
    },
    {
      'auto-name': get_recommend_name,
      rename,
      'update:name': (value: string) => {
        newName.value = value
        renameDialogController?.updateProps({ name: value })
      },
      'update:recursive': (value: boolean) => {
        renameAll.value = value
        renameDialogController?.updateProps({ recursive: value })
      },
    },
    { closeOn: ['close'] },
  )
}

// 调用API获取新名称
async function get_recommend_name() {
  renameLoading.value = true
  renameDialogController?.updateProps({ loading: true })
  try {
    const result: { [key: string]: any } = await api.get('transfer/name', {
      params: {
        path: `${inProps.item.path}${currentItem.value?.name}`,
        filetype: currentItem.value?.type ?? 'file',
      },
    })
    if (result.success && result.data) {
      newName.value = result.data.name
    } else {
      $toast.error(result.message)
    }
  } catch (error) {
    console.error(error)
  }
  renameLoading.value = false
  renameDialogController?.updateProps({ loading: false, name: newName.value })
}

// 仅在后端确认成功后关闭编辑弹窗并通知刷新；失败时保留输入以便重试。
async function rename() {
  emit('loading', true)
  const recursive = renameAll.value

  // 显示进度条
  progressValue.value = 0
  if (recursive) {
    progressText.value = t('file.renamingAll', { path: currentItem.value?.path })
  } else {
    progressText.value = t('file.renaming', { name: currentItem.value?.name })
  }
  openProgressDialog(progressText.value, progressValue.value)
  if (recursive) {
    startLoadingProgress()
  }

  try {
    let url = inProps.endpoints?.rename.url.replace(/{newname}/g, encodeURIComponent(newName.value))
    if (recursive) url += '&recursive=true'

    const config: AxiosRequestConfig<FileItem> = {
      url,
      method: inProps.endpoints?.rename.method || 'post',
      data: currentItem.value,
    }
    const result: { [key: string]: any } = await inProps.axios.request<any, { [key: string]: any }>(config)
    if (!result.success) {
      $toast.error(result.message || t('common.error'))
      return
    }

    newName.value = ''
    renameAll.value = false
    renameDialogController?.close()
    renameDialogController = null
    emit('renamed')
  } catch (error) {
    console.error(error)
    $toast.error(error instanceof Error ? error.message : t('common.error'))
  } finally {
    if (recursive) stopLoadingProgress()
    closeProgressDialog()
    emit('loading', false)
  }
}

// 显示整理对话框
function showTransfer(item: FileItem) {
  transferItems.value = [item]
  openTransferDialog()
}

// 显示批量整理对话框
function showBatchTransfer() {
  transferItems.value = dedupeFileItems(selected.value)
  openTransferDialog()
}

// 整理完成
function transferDone() {
  exitSelectMode()
  list_files()
}

// 打开共享文件整理弹窗，整理完成后刷新当前目录。
function openTransferDialog() {
  openSharedDialog(
    ReorganizeDialog,
    {
      items: transferItems.value,
      target_storage: inProps.item.storage,
    },
    {
      done: transferDone,
    },
    { closeOn: ['close', 'done'] },
  )
}

// 将文件修改时间（timestape）转换为本地时间
function formatTime(timestape: number) {
  return new Date(timestape * 1000).toLocaleString()
}

// 行内时间展示：YYYY-MM-DD HH:mm
function formatRowTime(timestape?: number) {
  if (!timestape) return ''
  const date = new Date(timestape * 1000)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// 文件类型分组：仅用于图标与底色区分
type FileKind = 'dir' | 'video' | 'subtitle' | 'image' | 'audio' | 'archive' | 'other'

const FILE_KIND_ICONS: Record<FileKind, string> = {
  dir: 'mdi-folder',
  video: 'mdi-filmstrip',
  subtitle: 'mdi-subtitles-outline',
  image: 'mdi-file-image-box',
  audio: 'mdi-music-note',
  archive: 'mdi-folder-zip-outline',
  other: 'mdi-file-outline',
}

const VIDEO_EXTS = ['mp4', 'mkv', 'avi', 'wmv', 'mov', 'flv', 'rmvb', 'ts', 'm2ts', 'm4v', 'webm', 'mpg', 'mpeg', 'iso']
const SUBTITLE_EXTS = ['srt', 'ass', 'ssa', 'sub', 'sup', 'idx']
const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'ico', 'svg']
const AUDIO_EXTS = ['mp2', 'mp3', 'm4a', 'wma', 'aac', 'ogg', 'flac', 'wav']
const ARCHIVE_EXTS = ['zip', 'rar', 'bak', 'tar', 'gz', 'bz2', '7z']

/** 根据扩展名归类文件，决定图标底色和类型徽标。 */
function getFileKind(item: FileItem): FileKind {
  if (item.type === 'dir') return 'dir'
  const ext = item.extension?.toLowerCase() ?? ''
  if (VIDEO_EXTS.includes(ext)) return 'video'
  if (SUBTITLE_EXTS.includes(ext)) return 'subtitle'
  if (IMAGE_EXTS.includes(ext)) return 'image'
  if (AUDIO_EXTS.includes(ext)) return 'audio'
  if (ARCHIVE_EXTS.includes(ext)) return 'archive'
  return 'other'
}

// 目录统计条数据
const dirCount = computed(() => items.value.filter(item => item.type === 'dir').length)
const fileCount = computed(() => items.value.filter(item => item.type === 'file').length)
const totalFileSize = computed(() =>
  items.value.reduce((sum, item) => sum + (item.type === 'file' ? Number(item.size) || 0 : 0), 0),
)

// 统计文案：展示在列头右端
const statText = computed(() =>
  fileCount.value > 0
    ? t('file.statSummary', {
        folders: dirCount.value,
        files: fileCount.value,
        size: formatBytes(totalFileSize.value),
      })
    : t('file.statSummaryNoSize', { folders: dirCount.value, files: fileCount.value }),
)

// 监听refreshPending变化
watch(
  () => inProps.refreshpending,
  async () => {
    if (inProps.refreshpending) {
      await list_files()
      emit('refreshed')
    }
  },
)

// 监听item变化
watch(
  () => inProps.item,
  async () => {
    // 清空列表
    items.value = []
    selected.value = []
    // 关闭弹窗
    nameTestResult.value = undefined
    // 重置菜单
    dropdownItems.value = [
      {
        title: t('file.recognize'),
        value: 1,
        show: true,
        props: {
          prependIcon: 'mdi-text-recognition',
          click: (_item: FileItem) => {
            recognize(_item.path || '')
          },
        },
      },
      {
        title: t('file.scrape'),
        value: 2,
        show: true,
        props: {
          prependIcon: 'mdi-auto-fix',
          click: (_item: FileItem) => {
            showScrape(_item)
          },
        },
      },
      {
        title: t('file.rename'),
        value: 3,
        show: true,
        props: {
          prependIcon: 'mdi-rename',
          click: showRenmae,
        },
      },
      {
        title: t('file.reorganize'),
        value: 4,
        show: true,
        props: {
          prependIcon: 'mdi-folder-arrow-right',
          click: showTransfer,
        },
      },
      {
        title: t('common.delete'),
        value: 5,
        show: true,
        props: {
          prependIcon: 'mdi-delete-outline',
          color: 'error',
          click: deleteItem,
        },
      },
    ]
    await list_files()
  },
  { immediate: true },
)

// 调用API识别
async function recognize(path: string) {
  try {
    // 显示进度条
    progressText.value = t('file.recognizing', { path })
    progressValue.value = 0
    openProgressDialog(progressText.value, progressValue.value)
    nameTestResult.value = await api.get('media/recognize_file', {
      params: {
        path,
      },
    })
    // 关闭进度条
    closeProgressDialog()
    if (!nameTestResult.value) $toast.error(t('file.recognizeFailed', { path }))
    if (nameTestResult.value?.meta_info?.name) {
      openSharedDialog(MediaInfoDialog, { context: nameTestResult.value }, {}, { closeOn: ['close'] })
    }
  } catch (error) {
    closeProgressDialog()
    console.error(error)
  }
}

// 调用 API 按请求级媒体条件刮削单个文件项。
async function scrape(item: FileItem, options: ManualScrapeOptions) {
  try {
    progressText.value = t('file.scraping', { path: item.path })
    progressDialogController?.updateProps({ text: progressText.value })

    const result: { [key: string]: any } = await api.post(`media/scrape/${inProps.item.storage}`, item, {
      params: options,
    })

    if (!result.success) $toast.error(result.message)
    else $toast.success(t('file.scrapeCompleted', { path: item.path }))
  } catch (error) {
    console.error(error)
  }
}

// 按同一媒体条件依次刮削选中的文件项。
async function scrapeItems(itemsToScrape: FileItem[], options: ManualScrapeOptions) {
  const normalizedItems = dedupeFileItems(itemsToScrape)
  if (!normalizedItems.length) return

  progressText.value = t('file.scraping', { path: normalizedItems[0].path })
  progressValue.value = 0
  openProgressDialog(progressText.value, progressValue.value)
  try {
    for (const [index, item] of normalizedItems.entries()) {
      await scrape(item, options)
      progressValue.value = Math.round(((index + 1) / normalizedItems.length) * 100)
      progressDialogController?.updateProps({ value: progressValue.value })
    }
  } finally {
    closeProgressDialog()
    if (selectMode.value) exitSelectMode()
    list_files({ silent: true })
  }
}

// 打开单项手动刮削弹窗。
function showScrape(item: FileItem) {
  openScrapeDialog([item])
}

// 打开批量手动刮削弹窗。
function showBatchScrape() {
  openScrapeDialog(dedupeFileItems(selected.value))
}

// 打开手动刮削弹窗，并将确认结果交给文件列表执行。
function openScrapeDialog(itemsToScrape: FileItem[]) {
  if (!itemsToScrape.length) return
  openSharedDialog(
    ScrapeDialog,
    { items: itemsToScrape },
    {
      scrape: (options: ManualScrapeOptions) => scrapeItems(itemsToScrape, options),
    },
    { closeOn: ['close', 'scrape'] },
  )
}

// 进度SSE消息处理函数
function handleProgressMessage(event: MessageEvent) {
  const progress = JSON.parse(event.data)
  if (progress) {
    progressText.value = progress.text_i18n || progress.text
    progressValue.value = progress.value
    progressDialogController?.updateProps({ text: progressText.value, value: progressValue.value })
  }
}

// 使用进度SSE连接
const progressSSE = useProgressSSE(
  `${import.meta.env.VITE_API_BASE_URL}system/progress/batchrename`,
  handleProgressMessage,
  'file-batch-rename-progress',
  progressActive,
)

// 使用SSE监听加载进度
function startLoadingProgress() {
  progressText.value = t('common.pleaseWait')
  progressActive.value = true
  progressSSE.start()
}

// 停止监听加载进度
function stopLoadingProgress() {
  progressActive.value = false
  progressSSE.stop()
}

useKeepAliveRefresh(list_files, {
  active: computed(() => inProps.active),
})

// 工具栏通过 ref 调用列表的刷新与批量操作
defineExpose({
  refresh: () => list_files(),
  showBatchScrape,
  showBatchTransfer,
  batchDelete,
})

onUnmounted(() => {
  imageRequestSeed += 1
  listLoadingRequestSeed = ++listRequestSeed
  revokeCurrentImgLink()
  stopLoadingProgress()
  closeProgressDialog()
  renameDialogController?.close()
})
</script>

<template>
  <div>
    <VCard class="d-flex flex-column w-full h-full file-list">
      <!-- 单文件视图的操作按钮；目录浏览的控件已全部上移到工具栏 -->
      <div v-if="!loading && isFile" class="file-filter-row">
        <VSpacer />
        <IconBtn @click="recognize(inProps.item.path || '')">
          <VIcon color="primary"> mdi-text-recognition </VIcon>
        </IconBtn>
        <IconBtn v-if="items.length > 0" @click="download(items[0])">
          <VIcon color="primary"> mdi-download </VIcon>
        </IconBtn>
      </div>
      <LoadingBanner v-if="loading" />
      <!-- 文件详情 -->
      <VCardText v-else-if="isFile && !isImage && items.length > 0" class="text-center break-all">
        <div v-if="items[0]?.thumbnail" class="flex justify-center">
          <VImg max-width="15rem" cover :src="items[0]?.thumbnail" class="rounded border">
            <template #placeholder>
              <VSkeletonLoader class="object-cover w-full h-full" />
            </template>
          </VImg>
        </div>
        <div class="text-xl text-high-emphasis mt-3">{{ items[0]?.name }}</div>
        <p class="mt-2" v-if="items[0]?.size && items[0].modify_time">
          {{ t('file.size') }}：{{ formatBytes(items[0]?.size || 0) }}<br />
          {{ t('file.modifyTime') }}：{{ formatTime(items[0]?.modify_time || 0) }}
        </p>
      </VCardText>
      <!-- 图片 -->
      <VCardText v-else-if="isFile && isImage && items.length > 0" class="grow d-flex justify-center align-center">
        <VImg :src="currentImgLink" max-width="100%" max-height="100%" />
      </VCardText>
      <!-- 目录和文件列表 -->
      <VCardText v-else-if="dirs.length || files.length" class="p-0 flex-grow-1 overflow-hidden">
        <div v-if="display.mdAndUp.value" class="file-list-head">
          <span />
          <span>{{ t('file.fileName') }}</span>
          <span class="file-list-head__size">{{ t('file.size') }}</span>
          <span class="file-list-head__stat">{{ statText }}</span>
        </div>
        <div
          class="file-list-container"
          :style="{ height: `${listAvailableHeight}px`, maxHeight: `${listAvailableHeight}px` }"
        >
          <VVirtualScroll :items="displayItems" :item-height="56" style="block-size: 100%">
            <template #default="{ item }">
              <VHover>
                <template #default="hover">
                  <div
                    v-bind="hover.props"
                    class="file-row"
                    :class="[`kind-${getFileKind(item)}`, { 'is-hovered': hover.isHovering }]"
                    @click="listItemClick(item)"
                  >
                    <div class="file-row__prepend">
                      <VCheckbox
                        v-if="selectMode"
                        :model-value="isSelected(item)"
                        @update:model-value="setItemSelected(item, !!$event)"
                        @click.stop
                      />
                      <span v-else class="file-row__icon">
                        <VIcon :icon="FILE_KIND_ICONS[getFileKind(item)]" />
                      </span>
                    </div>
                    <div class="file-row__name">
                      <div class="file-row__title" v-text="item.name" />
                      <div v-if="item.modify_time" class="file-row__sub">
                        {{ t('file.modifiedAt', { time: formatRowTime(item.modify_time) }) }}
                      </div>
                    </div>
                    <div class="file-row__size" :class="{ 'is-dim': !item.size || item.type !== 'file' }">
                      {{ item.type === 'file' && item.size ? formatBytes(item.size) : '—' }}
                    </div>
                    <div class="file-row__actions">
                      <IconBtn v-if="display.smAndDown.value && !selectMode">
                        <VIcon icon="mdi-dots-vertical" />
                        <VMenu activator="parent" close-on-content-click>
                          <VList>
                            <template v-for="(menu, i) in dropdownItems" :key="i">
                              <VListItem
                                v-if="menu.show"
                                :base-color="menu.props.color"
                                @click="menu.props.click(item)"
                              >
                                <template #prepend>
                                  <VIcon :icon="menu.props.prependIcon" />
                                </template>
                                <VListItemTitle v-text="menu.title" />
                              </VListItem>
                            </template>
                          </VList>
                        </VMenu>
                      </IconBtn>
                      <template v-else-if="hover.isHovering && display.mdAndUp.value && !selectMode">
                        <IconBtn @click.stop="recognize(item.path)">
                          <VIcon icon="mdi-text-recognition" />
                        </IconBtn>
                        <IconBtn @click.stop="showScrape(item)">
                          <VIcon icon="mdi-auto-fix" />
                        </IconBtn>
                        <IconBtn @click.stop="showRenmae(item)">
                          <VIcon icon="mdi-rename" />
                        </IconBtn>
                        <IconBtn @click.stop="showTransfer(item)">
                          <VIcon icon="mdi-folder-arrow-right" />
                        </IconBtn>
                        <IconBtn @click.stop="deleteItem(item)">
                          <VIcon icon="mdi-delete-outline" color="error" />
                        </IconBtn>
                      </template>
                    </div>
                  </div>
                </template>
              </VHover>
            </template>
          </VVirtualScroll>
        </div>
      </VCardText>
      <VCardText v-else-if="filter" class="grow d-flex justify-center align-center grey--text py-5">
        {{ t('file.noFiles') }}
      </VCardText>
      <VCardText v-else-if="!loading" class="grow d-flex justify-center align-center grey--text py-5">
        {{ t('file.emptyDirectory') }}
      </VCardText>
    </VCard>
  </div>
</template>

<style scoped>
.file-list {
  border-radius: 0 !important;
  box-shadow: none !important;
}

.file-list-container {
  overflow: hidden auto;
  border-radius: 0 !important;
  block-size: 100%;
  max-block-size: 100%;
}

/* 单文件视图操作行 */
.file-filter-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding-block: 2px;
}

/* 列头：与行网格同列宽对齐 */
.file-list-head {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 110px 170px;
  align-items: center;
  background: rgba(var(--v-theme-surface-variant), 0.04);
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.07);
  color: rgba(var(--v-theme-on-surface), 0.5);
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  padding-block: 6px;
  padding-inline-end: 18px;
  padding-inline-start: 12px;
}

.file-list-head__size {
  text-align: right;
}

/* 列头右端的目录统计 */
.file-list-head__stat {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.42);
  font-size: 0.68rem;
  font-weight: 500;
  letter-spacing: 0;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 文件行网格：图标 | 名称 | 大小 | 操作 */
.file-row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 110px 170px;
  align-items: center;
  block-size: 56px;
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.05);
  cursor: pointer;
  padding-block: 8px;
  padding-inline: 12px 18px;
  transition: background-color 0.15s ease;
}

.file-row:hover,
.file-row.is-hovered {
  background: rgba(var(--v-theme-primary), 0.06);
}

.file-row__prepend {
  display: flex;
  align-items: center;
  justify-content: center;
  inline-size: 44px;
}

.file-row__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  block-size: 36px;
  inline-size: 36px;
  font-size: 19px;
}

.kind-dir .file-row__icon { background: rgba(245, 158, 11, 0.09); color: #e8b04a; }
.kind-video .file-row__icon { background: rgba(59, 130, 246, 0.08); color: #7fb0f5; }
.kind-subtitle .file-row__icon { background: rgba(139, 92, 246, 0.08); color: #ab93ef; }
.kind-image .file-row__icon { background: rgba(16, 185, 129, 0.08); color: #62cfae; }
.kind-audio .file-row__icon { background: rgba(20, 184, 166, 0.08); color: #68cabe; }
.kind-archive .file-row__icon { background: rgba(124, 58, 237, 0.07); color: #a58bea; }
.kind-other .file-row__icon { background: rgba(var(--v-theme-on-surface), 0.05); color: rgba(var(--v-theme-on-surface), 0.42); }

.file-row__name {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-inline-size: 0;
}

.file-row__title {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.92);
  font-size: 0.85rem;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-row__sub {
  display: flex;
  align-items: center;
  gap: 8px;
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.45);
  font-size: 0.7rem;
  white-space: nowrap;
}

.file-row__size {
  color: rgba(var(--v-theme-on-surface), 0.68);
  font-size: 0.74rem;
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.file-row__size.is-dim {
  color: rgba(var(--v-theme-on-surface), 0.28);
}

/* 悬停浮现操作按钮时隐藏大小，避免拥挤 */
.file-row:hover .file-row__size,
.file-row.is-hovered .file-row__size {
  opacity: 0;
}

.file-row__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

@media (width < 960px) {
  .file-list-head {
    display: none;
  }

  .file-row {
    grid-template-columns: 44px minmax(0, 1fr) 40px;
  }

  .file-row__size {
    display: none;
  }
}
</style>
