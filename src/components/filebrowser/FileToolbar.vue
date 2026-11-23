<script lang="ts" setup>
import type { AxiosRequestConfig, AxiosInstance } from 'axios'
import type { ApiResponse, EndPoints, FileItem } from '@/api/types'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'
import { openSharedDialog } from '@/composables/useSharedDialog'

const FileNewFolderDialog = defineAsyncComponent(() => import('../dialog/FileNewFolderDialog.vue'))

// 国际化
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

/** 工具栏存储选择项，由文件浏览器从存储配置映射得到。 */
interface StorageOption {
  // 存储类型对应的展示图标
  icon: string
  // 存储显示名称
  title: string
  // 存储类型标识
  value: string
}

// 输入参数
const inProps = defineProps({
  storages: Array as PropType<StorageOption[]>,
  item: {
    type: Object as PropType<FileItem>,
    required: true,
  },
  itemstack: {
    type: Array as PropType<FileItem[]>,
    required: true,
  },
  endpoints: Object as PropType<EndPoints>,
  // Axios 实例是可调用函数，运行时 prop 类型需与其实际形态一致。
  axios: {
    type: Function as PropType<AxiosInstance>,
    required: true,
  },
  sort: {
    type: String,
    default: 'name',
  },
  showNewFolderButton: {
    type: Boolean,
    default: true,
  },
  // 是否显示目录树
  showTree: {
    type: Boolean,
    default: false,
  },
  // 搜索是否忽略大小写
  ignoreCase: {
    type: Boolean,
    default: true,
  },
  // 是否处于选择模式
  selectMode: {
    type: Boolean,
    default: false,
  },
  // 已选项目数量
  selectedCount: {
    type: Number,
    default: 0,
  },
  // 过滤关键词（搜索框支持 v-model:filter）
  filter: {
    type: String,
    default: '',
  },
})

// 对外事件
const emit = defineEmits([
  'storagechanged',
  'pathchanged',
  'loading',
  'foldercreated',
  'sortchanged',
  'toggle-tree',
  'toggle-ignore-case',
  'toggle-select-mode',
  'refresh',
  'batch-scrape',
  'batch-transfer',
  'batch-delete',
  'update:filter',
])

// 搜索关键词：由父组件托管，这里只做读写代理
const keyword = computed({
  get: () => inProps.filter,
  set: value => emit('update:filter', value ?? ''),
})

// 新建文件名称
const newFolderName = ref('')
let newFolderDialogController: ReturnType<typeof openSharedDialog> | null = null

// 调整排序方式
function changeSort() {
  const newSort = inProps.sort === 'name' ? 'time' : 'name'
  emit('sortchanged', newSort)
}

// 计算PATH面包屑
const pathSegments = computed(() => {
  let path_str = ''
  const isFolder = inProps.item.path?.endsWith('/')
  const segments = inProps.item.path?.split('/').filter(item => item)
  return (
    segments?.map((item, index) => {
      path_str += item + (index < segments.length - 1 || isFolder ? '/' : '')
      return {
        name: item,
        path: path_str,
      }
    }) ?? []
  )
})

// 当前存储
const storageObject = computed(() => {
  return inProps.storages?.find(item => item.value === inProps.item.storage)
})

// 切换存储
function changeStorage(code: string) {
  if (inProps.item.storage !== code) {
    emit('storagechanged', code)
  }
}

// 路径变化
function changePath(item: FileItem) {
  emit('pathchanged', item)
}

// 返回上一级
function goUp() {
  const segments = pathSegments.value ?? []
  const fileitem = inProps.itemstack[segments.length - 1]
  changePath(fileitem)
}

// 创建目录
async function mkdir() {
  emit('loading', true)
  try {
    const url = inProps.endpoints?.mkdir.url.replace(/{name}/g, newFolderName.value)

    const config: AxiosRequestConfig<FileItem> = {
      url,
      method: inProps.endpoints?.mkdir.method || 'post',
      data: inProps.item,
    }

    const result = await inProps.axios.request<unknown, ApiResponse<unknown>>(config)
    if (!result?.success) {
      return
    }

    newFolderDialogController?.close()
    newFolderDialogController = null
    newFolderName.value = ''
    emit('foldercreated')
  } catch (error) {
    console.error('创建目录失败:', error)
  } finally {
    emit('loading', false)
  }
}

function openNewFolderDialog() {
  newFolderName.value = ''
  newFolderDialogController = openSharedDialog(
    FileNewFolderDialog,
    { name: newFolderName.value },
    {
      create: mkdir,
      'update:name': (value: string) => {
        newFolderName.value = value
        newFolderDialogController?.updateProps({ name: value })
      },
    },
    { closeOn: ['close'] },
  )
}

// 计算排序图标
const sortIcon = computed(() => {
  if (inProps.sort === 'time') return 'mdi-sort-clock-ascending-outline'
  else return 'mdi-sort-alphabetical-ascending'
})

// 排序菜单文案：显示点击后将切换到的排序方式
const sortLabel = computed(() => (inProps.sort === 'name' ? t('file.sortByTime') : t('file.sortByName')))

onUnmounted(() => {
  newFolderDialogController?.close()
})

defineExpose({
  openNewFolderDialog,
})
</script>

<template>
  <VToolbar
    flat
    dense
    height="42"
    class="file-browser-toolbar rounded-t-lg border-b overflow-hidden"
    data-glass-optical-surface
  >
    <VToolbarItems class="overflow-hidden">
      <div class="storage-chip">
        <button type="button" class="storage-chip__main" @click="changePath(inProps.itemstack[0])">
          <VIcon :icon="storageObject?.icon" size="18" />
          <span>{{ storageObject?.title }}</span>
        </button>
        <VMenu v-if="(storages?.length || 0) > 1" offset-y>
          <template #activator="{ props }">
            <button type="button" v-bind="props" class="storage-chip__chevron">
              <VIcon icon="mdi-menu-down" size="18" />
            </button>
          </template>
          <VList>
            <VListItem
              v-for="(item, index) in storages"
              :key="index"
              :disabled="item.value === storageObject?.value"
              @click="changeStorage(item.value)"
            >
              <template #prepend>
                <VIcon :icon="item.icon" />
              </template>
              <VListItemTitle>{{ item.title }}</VListItemTitle>
            </VListItem>
          </VList>
        </VMenu>
      </div>
      <template v-for="(segment, index) in pathSegments" :key="index">
        <button
          type="button"
          class="file-crumb"
          :class="{ 'file-crumb--current': index === pathSegments.length - 1 }"
          @click="changePath(inProps.itemstack[index + 1])"
        >
          <VIcon v-if="index === pathSegments.length - 1" icon="mdi-folder-open-outline" size="15" />
          <span>{{ segment.name }}</span>
        </button>
      </template>
    </VToolbarItems>
    <div class="flex-grow-1" />

    <!-- 搜索框常驻工具栏 -->
    <VTextField
      v-model="keyword"
      class="toolbar-search"
      density="compact"
      variant="plain"
      hide-details
      clearable
      :placeholder="t('file.filterPlaceholder')"
    />

    <!-- 其余操作收进三点菜单 -->
    <VMenu location="bottom end" :close-on-content-click="true">
      <template #activator="{ props: menuProps }">
        <button type="button" v-bind="menuProps" class="toolbar-btn" :title="t('file.moreActions')">
          <VIcon icon="mdi-dots-horizontal" size="18" />
        </button>
      </template>
      <VList density="compact" class="toolbar-menu">
        <!-- 选中项的批量操作 -->
        <template v-if="selectedCount > 0">
          <VListSubheader class="toolbar-menu__subheader">已选 {{ selectedCount }} 项</VListSubheader>
          <VListItem @click="emit('batch-scrape')">
            <template #prepend>
              <VIcon icon="mdi-auto-fix" size="18" />
            </template>
            <VListItemTitle>{{ t('file.scrape') }}</VListItemTitle>
          </VListItem>
          <VListItem @click="emit('batch-transfer')">
            <template #prepend>
              <VIcon icon="mdi-folder-arrow-right" size="18" />
            </template>
            <VListItemTitle>{{ t('file.reorganize') }}</VListItemTitle>
          </VListItem>
          <VListItem base-color="error" @click="emit('batch-delete')">
            <template #prepend>
              <VIcon icon="mdi-delete-outline" size="18" />
            </template>
            <VListItemTitle>{{ t('file.delete') }}</VListItemTitle>
          </VListItem>
          <VDivider class="my-1" />
        </template>

        <VListItem @click="emit('toggle-select-mode')">
          <template #prepend>
            <VIcon :icon="selectMode ? 'mdi-selection-remove' : 'mdi-select'" size="18" />
          </template>
          <VListItemTitle>{{ t('file.selectMode') }}</VListItemTitle>
          <template #append>
            <VIcon v-if="selectMode" icon="mdi-check" size="16" />
          </template>
        </VListItem>
        <VListItem @click="emit('refresh')">
          <template #prepend>
            <VIcon icon="mdi-refresh" size="18" />
          </template>
          <VListItemTitle>{{ t('common.refresh') }}</VListItemTitle>
        </VListItem>
        <VListItem @click="emit('toggle-ignore-case')">
          <template #prepend>
            <VIcon icon="mdi-format-letter-case" size="18" />
          </template>
          <VListItemTitle>{{ t('file.ignoreCase') }}</VListItemTitle>
          <template #append>
            <VIcon v-if="ignoreCase" icon="mdi-check" size="16" />
          </template>
        </VListItem>
        <VListItem v-if="display.mdAndUp.value" @click="emit('toggle-tree')">
          <template #prepend>
            <VIcon :icon="showTree ? 'mdi-file-tree' : 'mdi-file-tree-outline'" size="18" />
          </template>
          <VListItemTitle>{{ t('file.directoryTree') }}</VListItemTitle>
          <template #append>
            <VIcon v-if="showTree" icon="mdi-check" size="16" />
          </template>
        </VListItem>

        <VDivider class="my-1" />

        <VListItem @click="changeSort">
          <template #prepend>
            <VIcon :icon="sortIcon" size="18" />
          </template>
          <VListItemTitle>{{ sortLabel }}</VListItemTitle>
        </VListItem>
        <VListItem v-if="pathSegments.length > 0" @click="goUp">
          <template #prepend>
            <VIcon icon="mdi-arrow-up-bold-outline" size="18" />
          </template>
          <VListItemTitle>{{ t('file.moveUp') }}</VListItemTitle>
        </VListItem>
        <VListItem v-if="showNewFolderButton" @click="openNewFolderDialog">
          <template #prepend>
            <VIcon icon="mdi-folder-plus-outline" size="18" />
          </template>
          <VListItemTitle>{{ t('file.newFolder') }}</VListItemTitle>
        </VListItem>
      </VList>
    </VMenu>
  </VToolbar>
</template>

<style scoped>
/* 工具栏图标按钮：统一描边方块 */
.toolbar-btn {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
  color: rgba(var(--v-theme-on-surface), 0.62);
  cursor: pointer;
  block-size: 28px;
  inline-size: 28px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.toolbar-btn:hover {
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgb(var(--v-theme-on-surface));
}

/* 工具栏搜索框：紧凑圆角，与胶囊按钮同一高度 */
.toolbar-search {
  flex: 0 1 15rem;
  max-inline-size: 15rem;
  min-inline-size: 6.5rem;
  margin-inline-end: 4px;
}

.toolbar-search :deep(.v-field) {
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.045) !important;
  box-shadow: none !important;
}

.toolbar-search :deep(.v-field__outline),
.toolbar-search :deep(.v-field__overlay) {
  display: none;
}

.toolbar-search :deep(.v-field__input) {
  min-block-size: 28px;
  font-size: 0.78rem;
  padding-block: 0;
  padding-inline: 14px 10px;
}

/* 清空按钮与右侧边缘留出呼吸空间 */
.toolbar-search :deep(.v-field__clearable) {
  padding-inline-end: 6px;
}

.toolbar-search :deep(.v-field__prepend-inner) {
  padding-inline-end: 4px;
}

/* 三点菜单面板 */
.toolbar-menu {
  min-inline-size: 11rem;
}

.toolbar-menu__subheader {
  color: rgb(var(--v-theme-primary));
  font-size: 0.72rem;
  font-weight: 700;
}

/* 存储胶囊：主体点击回到根目录，多存储时尾部分隔出下拉箭头 */
.storage-chip {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  overflow: hidden;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
  margin-inline-start: 4px;
}

.storage-chip__main {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  background: transparent;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
  font-size: 0.8rem;
  font-weight: 600;
  padding-block: 3px;
  padding-inline: 10px;
  white-space: nowrap;
}

.storage-chip__chevron {
  display: flex;
  align-items: center;
  border: 0;
  border-inline-start: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.55);
  cursor: pointer;
  padding-block: 3px;
  padding-inline: 3px;
}

/* 面包屑分段：浅灰圆角胶囊，当前目录高亮主题色 */
.file-crumb {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.68);
  cursor: pointer;
  font-size: 0.8rem;
  font-weight: 600;
  padding-block: 3px;
  padding-inline: 9px;
  white-space: nowrap;
}

.file-crumb:hover {
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgb(var(--v-theme-on-surface));
}

.file-crumb--current {
  background: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
}
</style>
