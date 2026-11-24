<!-- eslint-disable sonarjs/no-duplicate-string -->
<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import api from '@/api'
import { useGlobalSettingsStore } from '@/stores'
import { DownloaderConf, MediaServerConf } from '@/api/types'
import DownloaderCard from '@/components/cards/DownloaderCard.vue'
import MediaServerCard from '@/components/cards/MediaServerCard.vue'
import { copyToClipboard } from '@/@core/utils/navigator'
import { useI18n } from 'vue-i18n'
import { downloaderOptions, mediaServerOptions } from '@/api/constants'
import { useDisplay, useTheme } from 'vuetify'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'

const display = useDisplay()
const theme = useTheme()

const isTransparentTheme = computed(() => theme.name.value === 'transparent')
const globalSettingsStore = useGlobalSettingsStore()

// 国际化
const { t } = useI18n()

const props = defineProps({
  active: {
    type: Boolean,
    default: true,
  },
})

// 下载器/媒体服务器排序按需加载，降低系统设置页入口解析量。
const Draggable = defineAsyncComponent(() => import('vuedraggable').then(module => module.default))

// 系统设置项
const SystemSettings = ref<any>({
  // 基础设置
  Basic: {
    DB_TYPE: 'sqlite',
    APP_DOMAIN: null,
    API_TOKEN: null,
    WALLPAPER: 'tmdb',
    GITHUB_TOKEN: null,
    CUSTOMIZE_WALLPAPER_API_URL: null,
    PROXY_HOST: null,
    GLOBAL_IMAGE_CACHE: false,
    AUDIO_INPUT_PROVIDER: 'openai',
    AUDIO_INPUT_API_KEY: null,
    AUDIO_INPUT_BASE_URL: null,
    AUDIO_INPUT_MODEL: 'gpt-4o-mini-transcribe',
    AUDIO_INPUT_LANGUAGE: 'zh',
    AUDIO_OUTPUT_PROVIDER: 'openai',
    AUDIO_OUTPUT_API_KEY: null,
    AUDIO_OUTPUT_BASE_URL: null,
    AUDIO_OUTPUT_MODEL: 'gpt-4o-mini-tts',
    AUDIO_OUTPUT_VOICE: 'alloy',
    AUDIO_OUTPUT_INCLUDE_TEXT: false,
  },
  // TMDB / 日志 / 实验室设置
  // （大内存模式、数据库WAL、资源自动更新、GitHub/PIP加速、数据清理已改为环境变量配置，不再提供 UI）
  Advanced: {
    // TMDB
    RECOGNIZE_PLUGIN_FIRST: false,
    TMDB_API_DOMAIN: null,
    TMDB_API_KEY: null,
    TMDB_IMAGE_DOMAIN: null,
    TMDB_LOCALE: null,
    SCRAP_FOLLOW_TMDB: true,
    FANART_ENABLE: false,
    FANART_LANG: 'zh,en',
    // 日志
    DEBUG: false,
    LOG_LEVEL: 'INFO',
    LOG_MAX_FILE_SIZE: '5',
    LOG_BACKUP_COUNT: '3',
    RSS_LOG_ENABLE: true,
    // 实验室
    RUST_ACCEL: false,
    TRANSFER_THREADS: 1,
  },
})

const audioProviderItems = computed(() => [
  { title: t('setting.system.audioProviderOpenAiAudio'), value: 'openai' },
  { title: t('setting.system.audioProviderChatAudio'), value: 'openai_chat_audio' },
  { title: t('setting.system.audioProviderMimo'), value: 'mimo' },
  { title: t('setting.system.audioProviderMinimax'), value: 'minimax' },
])

// 刮削配置
const scrapingConfig = [
  {
    section: 'movie',
    items: [
      { key: 'movie_nfo', label: 'setting.system.movieNfo' },
      { key: 'movie_poster', label: 'setting.system.moviePoster' },
      { key: 'movie_backdrop', label: 'setting.system.movieBackdrop' },
      { key: 'movie_logo', label: 'setting.system.movieLogo' },
      { key: 'movie_disc', label: 'setting.system.movieDisc' },
      { key: 'movie_banner', label: 'setting.system.movieBanner' },
      { key: 'movie_thumb', label: 'setting.system.movieThumb' },
    ],
  },
  {
    section: 'tv',
    items: [
      { key: 'tv_nfo', label: 'setting.system.tvNfo' },
      { key: 'tv_poster', label: 'setting.system.tvPoster' },
      { key: 'tv_backdrop', label: 'setting.system.tvBackdrop' },
      { key: 'tv_banner', label: 'setting.system.tvBanner' },
      { key: 'tv_logo', label: 'setting.system.tvLogo' },
      { key: 'tv_thumb', label: 'setting.system.tvThumb' },
    ],
  },
  {
    section: 'season',
    items: [
      { key: 'season_nfo', label: 'setting.system.seasonNfo' },
      { key: 'season_poster', label: 'setting.system.seasonPoster' },
      { key: 'season_banner', label: 'setting.system.seasonBanner' },
      { key: 'season_thumb', label: 'setting.system.seasonThumb' },
    ],
  },
  {
    section: 'episode',
    items: [
      { key: 'episode_nfo', label: 'setting.system.episodeNfo' },
      { key: 'episode_thumb', label: 'setting.system.episodeThumb' },
    ],
  },
]

// 刮削策略设置
const ScrapingPolicies = ref<Record<string, 'skip' | 'missingOnly' | 'overwrite'>>(
  Object.fromEntries(scrapingConfig.flatMap(section => section.items.map(item => [item.key, 'missingOnly']))),
)

// 是否发送请求的总开关
const isRequest = ref(true)

// 选中的媒体服务器
const mediaServers = ref<MediaServerConf[]>([])

// 旧版全局媒体服务器同步间隔，仅用于未单独设置时的默认值提示
const legacyMediaServerSyncInterval = ref<number | null>(null)

// 下载器
const downloaders = ref<DownloaderConf[]>([])

// 提示框
const $toast = useToast()

const savingBasic = ref(false)
const savingTmdb = ref(false)
const savingLog = ref(false)
const savingLab = ref(false)
const rustAccelAvailable = ref(false)


const rustAccelHint = computed(() =>
  rustAccelAvailable.value ? t('setting.system.rustAccelHint') : t('setting.system.rustAccelUnavailableHint'),
)

// 元数据语言
const tmdbLanguageItems = [
  { title: t('setting.system.tmdbLanguage.zhCN'), value: 'zh' },
  { title: t('setting.system.tmdbLanguage.zhTW'), value: 'zh-TW' },
  { title: t('setting.system.tmdbLanguage.en'), value: 'en' },
]

// Fanart语言选项
const fanartLanguageItems = [
  { title: t('setting.system.fanartLanguage.zh'), value: 'zh' },
  { title: t('setting.system.fanartLanguage.en'), value: 'en' },
  { title: t('setting.system.fanartLanguage.ja'), value: 'ja' },
  { title: t('setting.system.fanartLanguage.ko'), value: 'ko' },
  { title: t('setting.system.fanartLanguage.de'), value: 'de' },
  { title: t('setting.system.fanartLanguage.fr'), value: 'fr' },
  { title: t('setting.system.fanartLanguage.es'), value: 'es' },
  { title: t('setting.system.fanartLanguage.it'), value: 'it' },
  { title: t('setting.system.fanartLanguage.pt'), value: 'pt' },
  { title: t('setting.system.fanartLanguage.ru'), value: 'ru' },
]

// 日志等级
const logLevelItems = [
  { title: t('setting.system.logLevelItems.debug'), value: 'DEBUG' },
  { title: t('setting.system.logLevelItems.info'), value: 'INFO' },
  { title: t('setting.system.logLevelItems.warning'), value: 'WARNING' },
  { title: t('setting.system.logLevelItems.error'), value: 'ERROR' },
  { title: t('setting.system.logLevelItems.critical'), value: 'CRITICAL' },
]

// 调用API查询下载器设置
async function loadDownloaderSetting() {
  try {
    const result: { [key: string]: any } = await api.get('system/setting/Downloaders')
    downloaders.value = result.data?.value ?? []
  } catch (error) {
    console.log(error)
  }
}

// 调用API保存下载器设置
async function saveDownloaderSetting() {
  try {
    // 提取启用的下载器
    const enabledDownloaders = downloaders.value.filter(item => item.enabled)
    // 有启动的下载器时
    if (enabledDownloaders.length > 0) {
      downloaders.value = handleDefaultDownloaders(enabledDownloaders, downloaders.value)
    }
    const result: { [key: string]: any } = await api.post('system/setting/Downloaders', downloaders.value)
    if (result.success) $toast.success(t('setting.system.downloaderSaveSuccess'))
    else $toast.error(t('setting.system.downloaderSaveFailed'))

    await loadDownloaderSetting()
  } catch (error) {
    console.log(error)
  }
}

// 处理默认下载器状态
function handleDefaultDownloaders(enabledDownloaders: any[], downloaders: any[]) {
  const enabledDefaultDownloader = enabledDownloaders.find(item => item.default)
  if (enabledDownloaders.length > 0 && !enabledDefaultDownloader) {
    downloaders = downloaders.map(item => {
      if (item === enabledDownloaders[0]) {
        $toast.info(t('setting.system.defaultDownloaderNotice', { name: item.name }))
        return { ...item, default: true }
      }
      // 清除其他下载器的默认下载器状态
      return { ...item, default: false }
    })
  }
  return downloaders
}

// 调用API查询媒体服务器设置
async function loadMediaServerSetting() {
  try {
    const result: { [key: string]: any } = await api.get('system/setting/MediaServers')
    mediaServers.value = result.data?.value ?? []
  } catch (error) {
    console.log(error)
  }
}

// 调用API保存媒体服务器设置
async function saveMediaServerSetting() {
  try {
    const result: { [key: string]: any } = await api.post('system/setting/MediaServers', mediaServers.value)
    if (result.success) $toast.success(t('setting.system.mediaServerSaveSuccess'))
    else $toast.error(t('setting.system.mediaServerSaveFailed'))

    await loadMediaServerSetting()
  } catch (error) {
    console.log(error)
  }
}

// 加载系统设置
async function loadSystemSettings() {
  try {
    const result: { [key: string]: any } = await api.get('system/env')
    if (result.success) {
      const defaultSyncInterval = Number(result.data.MEDIASERVER_SYNC_INTERVAL ?? Number.NaN)
      legacyMediaServerSyncInterval.value = Number.isFinite(defaultSyncInterval) ? defaultSyncInterval : null
      // 将API返回的值赋值给SystemSettings
      for (const sectionKey of Object.keys(SystemSettings.value) as Array<keyof typeof SystemSettings.value>) {
        Object.keys(SystemSettings.value[sectionKey]).forEach((key: string) => {
          if (result.data.hasOwnProperty(key)) (SystemSettings.value[sectionKey] as any)[key] = result.data[key]
        })
      }
      const accelAvailable = Boolean(result.data.RUST_ACCEL_AVAILABLE ?? result.data.RUST_ACCEL_ENABLED)
      rustAccelAvailable.value = accelAvailable
      if (!accelAvailable) SystemSettings.value.Advanced.RUST_ACCEL = false
    }
  } catch (error) {
    console.log(error)
  }
}

// 调用API保存设置
async function saveSystemSetting(value: { [key: string]: any }) {
  try {
    const result: { [key: string]: any } = await api.post('system/env', value)
    if (result.success) {
      return true
    } else {
      $toast.error(t('setting.system.saveFailed', { message: result?.message }))
      return false
    }
  } catch (error) {
    console.log(error)
  }
  return false
}

// 保存基础设置
async function saveBasicSettings() {
  savingBasic.value = true
  try {
    if (await saveSystemSetting(SystemSettings.value.Basic)) {
      // 更新全局设置store，使Web Agent图标实时生效
      globalSettingsStore.setData({ ...globalSettingsStore.getData, ...SystemSettings.value.Basic })
      $toast.success(t('setting.system.basicSaveSuccess'))
    }
  } finally {
    savingBasic.value = false
  }
}

// 保存 TMDB 设置（含刮削开关）
async function saveTMDBSettings() {
  savingTmdb.value = true
  try {
    const tmdbKeys = [
      'RECOGNIZE_PLUGIN_FIRST',
      'TMDB_API_DOMAIN',
      'TMDB_API_KEY',
      'TMDB_IMAGE_DOMAIN',
      'TMDB_LOCALE',
      'SCRAP_FOLLOW_TMDB',
      'FANART_ENABLE',
      'FANART_LANG',
    ]
    const payload = Object.fromEntries(
      tmdbKeys.filter(key => key in SystemSettings.value.Advanced).map(key => [key, SystemSettings.value.Advanced[key]]),
    )
    const tmdbResult = await saveSystemSetting(payload)
    const scrapingResult = await saveScrapingSwitchs()

    if (tmdbResult && scrapingResult) {
      $toast.success(t('setting.system.settingsSaveSuccess'))
    }
  } finally {
    savingTmdb.value = false
  }
}

// 保存日志设置
async function saveLogSettings() {
  savingLog.value = true
  try {
    const logKeys = ['DEBUG', 'LOG_LEVEL', 'LOG_MAX_FILE_SIZE', 'LOG_BACKUP_COUNT', 'RSS_LOG_ENABLE']
    const payload = Object.fromEntries(logKeys.map(key => [key, SystemSettings.value.Advanced[key]]))
    if (await saveSystemSetting(payload)) {
      $toast.success(t('setting.system.settingsSaveSuccess'))
    }
  } finally {
    savingLog.value = false
  }
}

// 保存实验室设置
async function saveLabSettings() {
  savingLab.value = true
  try {
    if (!rustAccelAvailable.value) SystemSettings.value.Advanced.RUST_ACCEL = false
    const payload = {
      TRANSFER_THREADS: SystemSettings.value.Advanced.TRANSFER_THREADS,
      RUST_ACCEL: SystemSettings.value.Advanced.RUST_ACCEL,
    }
    if (await saveSystemSetting(payload)) {
      $toast.success(t('setting.system.settingsSaveSuccess'))
    }
  } finally {
    savingLab.value = false
  }
}

// 快捷复制到剪贴板
async function copyValue(value: string) {
  try {
    let success
    success = copyToClipboard(value)
    if (await success) $toast.success(t('setting.system.copySuccess'))
    else $toast.error(t('setting.system.copyFailed'))
  } catch (error) {
    $toast.error(t('setting.system.copyError'))
    console.log(error)
  }
}

// 登录首页壁纸来源
const wallpaperItems = [
  { title: t('setting.system.wallpaperItems.tmdb'), value: 'tmdb' },
  { title: t('setting.system.wallpaperItems.bing'), value: 'bing' },
  { title: t('setting.system.wallpaperItems.mediaserver'), value: 'mediaserver' },
  { title: t('setting.system.wallpaperItems.customize'), value: 'customize' },
  { title: t('setting.system.wallpaperItems.pure'), value: 'pure' },
  { title: t('setting.system.wallpaperItems.none'), value: '' },
]

// 创建随机字符串
function createRandomString() {
  const charset = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_'
  const array = new Uint8Array(32)
  window.crypto.getRandomValues(array)
  SystemSettings.value.Basic.API_TOKEN = Array.from(array, byte => charset[byte % charset.length]).join('')
}

// 添加下载器
function addDownloader(downloader: string) {
  let name = `下载器${downloaders.value.length + 1}`
  while (downloaders.value.some(item => item.name === name)) {
    name = `下载器${parseInt(name.split('下载器')[1]) + 1}`
  }
  downloaders.value.push({
    name: name,
    type: downloader,
    default: false,
    enabled: false,
    config: {},
  })
}

// 删除下载器
function removeDownloader(ele: DownloaderConf) {
  const index = downloaders.value.indexOf(ele)
  downloaders.value.splice(index, 1)
}

// 下载器变化
function onDownloaderChange(downloader: DownloaderConf, name: string) {
  const index = downloaders.value.findIndex(item => item.name === name)
  if (index !== -1) downloaders.value[index] = downloader
}

// 添加媒体服务器
function addMediaServer(mediaserver: string) {
  let name = `服务器${mediaServers.value.length + 1}`
  while (mediaServers.value.some(item => item.name === name)) {
    name = `服务器${parseInt(name.split('服务器')[1]) + 1}`
  }
  mediaServers.value.push({
    name: name,
    type: mediaserver,
    enabled: false,
    config: {},
  })
}

// 删除媒体服务器
function removeMediaServer(ele: MediaServerConf) {
  const index = mediaServers.value.indexOf(ele)
  if (index !== -1) mediaServers.value.splice(index, 1)
}

// 变更媒体服务器
function onMediaServerChange(mediaserver: MediaServerConf, name: string) {
  const index = mediaServers.value.findIndex(item => item.name === name)
  if (index !== -1) mediaServers.value[index] = mediaserver
}

// Fanart语言多选处理
const fanartLanguageSelection = computed({
  get: () => {
    if (!SystemSettings.value.Advanced.FANART_LANG) return []
    return SystemSettings.value.Advanced.FANART_LANG.split(',')
      .filter(Boolean)
      .map((lang: any) => lang.trim())
  },
  set: (val: string[]) => {
    SystemSettings.value.Advanced.FANART_LANG = val.join(',')
  },
})

// 加载刮削开关设置
async function loadScrapingSwitchs() {
  try {
    const result: { [key: string]: any } = await api.get('system/setting/ScrapingSwitchs')
    if (result.success && result.data?.value) {
      const loadedSwitches = result.data.value
      for (const key in loadedSwitches) {
        if (typeof loadedSwitches[key] === 'boolean') {
          // 兼容旧数据
          loadedSwitches[key] = loadedSwitches[key] ? 'missingOnly' : 'skip'
        }
      }
      ScrapingPolicies.value = { ...ScrapingPolicies.value, ...loadedSwitches }
    }
  } catch (error) {
    console.log(error)
  }
}

// 保存刮削开关设置
async function saveScrapingSwitchs() {
  try {
    const result: { [key: string]: any } = await api.post('system/setting/ScrapingSwitchs', ScrapingPolicies.value)
    if (result.success) {
      return true
    } else {
      $toast.error(t('setting.system.scrapingSwitchSaveFailed', { message: result?.message }))
      return false
    }
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.system.scrapingSwitchSaveError'))
    return false
  }
}

// 加载数据
async function loadPageData() {
  await Promise.all([loadDownloaderSetting(), loadMediaServerSetting(), loadSystemSettings(), loadScrapingSwitchs()])
}

onMounted(loadPageData)

onActivated(async () => {
  isRequest.value = true
})

onDeactivated(() => {
  isRequest.value = false
})

useSilentSettingRefresh(
  async () => {
    if (savingBasic.value) return
    await loadPageData()
  },
  {
    active: computed(() => props.active),
  },
)

</script>

<template>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.system.basicSettings') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.system.basicSettingsDesc') }}</VCardSubtitle>
        </VCardItem>
        <VCardText>
          <VForm @submit.prevent="() => {}">
            <VRow>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="SystemSettings.Basic.APP_DOMAIN"
                  :label="t('setting.system.appDomain')"
                  :hint="t('setting.system.appDomainHint')"
                  placeholder="http://localhost:3000"
                  persistent-hint
                  prepend-inner-icon="mdi-web"
                />
              </VCol>

              <VCol cols="12" md="6">
                <VRow>
                  <VCol cols="12" :md="SystemSettings.Basic.WALLPAPER === 'customize' ? 6 : 12">
                    <VSelect
                      v-model="SystemSettings.Basic.WALLPAPER"
                      :label="t('setting.system.wallpaper')"
                      :hint="t('setting.system.wallpaperHint')"
                      persistent-hint
                      :items="wallpaperItems"
                      prepend-inner-icon="mdi-image"
                    />
                  </VCol>

                  <VCol v-if="SystemSettings.Basic.WALLPAPER === 'customize'" cols="12" md="6">
                    <VTextField
                      v-model="SystemSettings.Basic.CUSTOMIZE_WALLPAPER_API_URL"
                      :label="t('setting.system.customizeWallpaperApi')"
                      :hint="t('setting.system.customizeWallpaperApiHint')"
                      :placeholder="t('setting.system.customizeWallpaperApi')"
                      persistent-hint
                      :rules="[v => !!v || t('setting.system.customizeWallpaperApiRequired')]"
                      prepend-inner-icon="mdi-api"
                    />
                  </VCol>
                </VRow>
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="SystemSettings.Basic.API_TOKEN"
                  :label="t('setting.system.apiToken')"
                  :hint="t('setting.system.apiTokenHint')"
                  :placeholder="t('setting.system.apiTokenMinChars')"
                  persistent-hint
                  prepend-inner-icon="mdi-key"
                  :append-inner-icon="SystemSettings.Basic.API_TOKEN ? 'mdi-content-copy' : 'mdi-reload'"
                  @click:append-inner="
                    SystemSettings.Basic.API_TOKEN ? copyValue(SystemSettings.Basic.API_TOKEN) : createRandomString()
                  "
                  :rules="[
                    (v: string) => !!v || t('setting.system.apiTokenRequired'),
                    (v: string) => v.length >= 16 || t('setting.system.apiTokenLength'),
                  ]"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="SystemSettings.Basic.GITHUB_TOKEN"
                  :label="t('setting.system.githubToken')"
                  :placeholder="t('setting.system.githubTokenFormat')"
                  :hint="t('setting.system.githubTokenHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-github"
                >
                </VTextField>
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="SystemSettings.Basic.PROXY_HOST"
                  :label="t('setting.system.proxyHost')"
                  :hint="t('setting.system.proxyHostHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-server-network"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VSwitch
                  v-model="SystemSettings.Basic.GLOBAL_IMAGE_CACHE"
                  :label="t('setting.system.globalImageCache')"
                  :hint="t('setting.system.globalImageCacheHint')"
                  persistent-hint
                />
              </VCol>
            </VRow>
          </VForm>
        </VCardText>
        <VCardText>
          <VForm @submit.prevent="() => {}">
            <div class="setting-actions mt-4">
              <VBtn
                type="submit"
                @click="saveBasicSettings"
                prepend-icon="mdi-content-save"
                :loading="savingBasic"
                class="text-no-wrap"
              >
                {{ t('common.save') }}
              </VBtn>
            </div>
          </VForm>
        </VCardText>
      </VCard>
    </VCol>
  </VRow>

  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.system.downloaders') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.system.downloadersDesc') }}</VCardSubtitle>
        </VCardItem>
        <VCardText>
          <Draggable
            v-model="downloaders"
            handle=".cursor-move"
            item-key="name"
            tag="div"
            :component-data="{ 'class': 'grid gap-3 grid-app-card' }"
          >
            <template #item="{ element }">
              <DownloaderCard
                :downloader="element"
                :downloaders="downloaders"
                @close="removeDownloader(element)"
                @change="onDownloaderChange"
                :allow-refresh="isRequest"
              />
            </template>
          </Draggable>
        </VCardText>
        <VCardText>
          <VForm @submit.prevent="() => {}">
            <div class="d-flex flex-wrap gap-4 mt-4">
              <VBtn type="submit" @click="saveDownloaderSetting" prepend-icon="mdi-content-save">
                {{ t('common.save') }}
              </VBtn>
              <VBtn color="success" variant="tonal">
                <VIcon icon="mdi-plus" />
                <VMenu activator="parent" close-on-content-click>
                  <VList>
                    <VListItem v-for="item in downloaderOptions" @click="addDownloader(item.value)">
                      <VListItemTitle>{{ item.title }}</VListItemTitle>
                    </VListItem>
                    <VListItem @click="addDownloader('custom')">
                      <VListItemTitle>{{ t('setting.system.custom') }}</VListItemTitle>
                    </VListItem>
                  </VList>
                </VMenu>
              </VBtn>
            </div>
          </VForm>
        </VCardText>
      </VCard>
    </VCol>
  </VRow>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.system.mediaServers') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.system.mediaServersDesc') }}</VCardSubtitle>
        </VCardItem>
        <VCardText>
          <Draggable
            v-model="mediaServers"
            handle=".cursor-move"
            item-key="name"
            tag="div"
            :component-data="{ 'class': 'grid gap-3 grid-app-card' }"
          >
            <template #item="{ element }">
              <MediaServerCard
                :mediaserver="element"
                :mediaservers="mediaServers"
                :default-sync-interval="legacyMediaServerSyncInterval ?? undefined"
                @close="removeMediaServer(element)"
                @change="onMediaServerChange"
              />
            </template>
          </Draggable>
        </VCardText>
        <VCardText>
          <VForm @submit.prevent="() => {}">
            <div class="d-flex flex-wrap gap-4 mt-4">
              <VBtn type="submit" @click="saveMediaServerSetting" prepend-icon="mdi-content-save">
                {{ t('common.save') }}
              </VBtn>
              <VBtn color="success" variant="tonal">
                <VIcon icon="mdi-plus" />
                <VMenu activator="parent" close-on-content-click>
                  <VList>
                    <VListItem v-for="item in mediaServerOptions" @click="addMediaServer(item.value)">
                      <VListItemTitle>{{ item.title }}</VListItemTitle>
                    </VListItem>
                    <VListItem @click="addMediaServer('custom')">
                      <VListItemTitle>{{ t('setting.system.custom') }}</VListItemTitle>
                    </VListItem>
                  </VList>
                </VMenu>
              </VBtn>
            </div>
          </VForm>
        </VCardText>
      </VCard>
    </VCol>
  </VRow>

  <!-- TMDB 设置 -->
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.system.tmdbSettings') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.system.tmdbSettingsDesc') }}</VCardSubtitle>
        </VCardItem>
        <VCardText>
          <VRow>
            <VCol cols="12" md="6">
              <VCombobox
                v-model="SystemSettings.Advanced.TMDB_API_DOMAIN"
                :label="t('setting.system.tmdbApiDomain')"
                :hint="t('setting.system.tmdbApiDomainHint')"
                persistent-hint
                :placeholder="t('setting.system.tmdbApiDomainPlaceholder')"
                :items="['api.themoviedb.org', 'api.tmdb.org']"
                :rules="[(v: string) => !!v || t('setting.system.tmdbApiDomainRequired')]"
                prepend-inner-icon="mdi-api"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="SystemSettings.Advanced.TMDB_API_KEY"
                :label="t('setting.system.tmdbApiKey')"
                :hint="t('setting.system.tmdbApiKeyHint')"
                persistent-hint
                :placeholder="t('setting.system.tmdbApiKeyPlaceholder')"
                :rules="[(v: string) => !!v || t('setting.system.tmdbApiKeyRequired')]"
                prepend-inner-icon="mdi-key-variant"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VCombobox
                v-model="SystemSettings.Advanced.TMDB_IMAGE_DOMAIN"
                :label="t('setting.system.tmdbImageDomain')"
                :hint="t('setting.system.tmdbImageDomainHint')"
                persistent-hint
                :placeholder="t('setting.system.tmdbImageDomainPlaceholder')"
                :items="['image.tmdb.org']"
                :rules="[(v: string) => !!v || t('setting.system.tmdbImageDomainRequired')]"
                prepend-inner-icon="mdi-image"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VSelect
                v-model="SystemSettings.Advanced.TMDB_LOCALE"
                :label="t('setting.system.tmdbLocale')"
                :hint="t('setting.system.tmdbLocaleHint')"
                persistent-hint
                :placeholder="t('setting.system.tmdbLocalePlaceholder')"
                :items="tmdbLanguageItems"
                prepend-inner-icon="mdi-translate"
              />
            </VCol>
          </VRow>
          <VRow>
            <VCol cols="12" md="6">
              <VSwitch
                v-model="SystemSettings.Advanced.SCRAP_FOLLOW_TMDB"
                :label="t('setting.system.scrapFollowTmdb')"
                :hint="t('setting.system.scrapFollowTmdbHint')"
                persistent-hint
              />
            </VCol>
          </VRow>
          <VRow>
            <VCol cols="12" md="6">
              <VSwitch
                v-model="SystemSettings.Advanced.RECOGNIZE_PLUGIN_FIRST"
                :label="t('setting.system.recognizePluginFirst')"
                :hint="t('setting.system.recognizePluginFirstHint')"
                persistent-hint
              />
            </VCol>
          </VRow>
          <VRow>
            <VCol cols="12" md="6">
              <VSwitch
                v-model="SystemSettings.Advanced.FANART_ENABLE"
                :label="t('setting.system.fanartEnable')"
                :hint="t('setting.system.fanartEnableHint')"
                persistent-hint
              />
            </VCol>
            <VCol v-if="SystemSettings.Advanced.FANART_ENABLE" cols="12" md="6">
              <VSelect
                v-model="fanartLanguageSelection"
                :label="t('setting.system.fanartLang')"
                :hint="t('setting.system.fanartLangHint')"
                persistent-hint
                :items="fanartLanguageItems"
                multiple
                chips
                closable-chips
                prepend-inner-icon="mdi-translate"
              />
            </VCol>
          </VRow>

          <!-- 刮削开关设置 -->
          <VRow class="mt-4">
            <VCol cols="12">
              <VExpansionPanels>
                <VExpansionPanel>
                  <VExpansionPanelTitle class="text-lg">
                    <VIcon icon="mdi-checkbox-multiple-outline" class="me-2" />
                    {{ t('setting.system.scrapingSwitchSettings') }}
                    <!-- 帮助图标 -->
                    <VTooltip location="bottom" open-delay="200">
                      <template #activator="{ props: tooltipProps }">
                        <VBtn
                          v-bind="tooltipProps"
                          icon="mdi-help-circle"
                          size="small"
                          variant="text"
                          color="medium-emphasis"
                          class="ml-2"
                          @click.stop
                        />
                      </template>
                      <div class="d-flex flex-column gap-2 py-2">
                        <div class="d-flex align-center">
                          <VIcon icon="mdi-file-remove" color="error" class="mr-2" />
                          <span>{{ t('setting.system.policy.skipDesc') }}</span>
                        </div>
                        <div class="d-flex align-center">
                          <VIcon icon="mdi-file-plus" color="success" class="mr-2" />
                          <span>{{ t('setting.system.policy.missingOnlyDesc') }}</span>
                        </div>
                        <div class="d-flex align-center">
                          <VIcon icon="mdi-file-replace" color="primary" class="mr-2" />
                          <span>{{ t('setting.system.policy.overwriteDesc') }}</span>
                        </div>
                      </div>
                    </VTooltip>
                  </VExpansionPanelTitle>
                  <VExpansionPanelText>
                    <VRow v-for="section in scrapingConfig" :key="section.section">
                      <VCol cols="12">
                        <VListSubheader class="text-lg">
                          {{ t(`setting.system.${section.section}`) }}
                        </VListSubheader>
                      </VCol>
                      <VCol v-for="item in section.items" :key="item.key" cols="12" md="4">
                        <div class="d-flex align-center">
                          <VBtnToggle
                            :model-value="ScrapingPolicies[item.key]"
                            @update:model-value="ScrapingPolicies[item.key] = $event"
                            color="primary"
                            variant="tonal"
                            size="small"
                            rounded="lg"
                          >
                            <VBtn value="skip" color="error" size="small">
                              <VIcon icon="mdi-file-remove" />
                            </VBtn>
                            <VBtn value="missingOnly" color="success" size="small">
                              <VIcon icon="mdi-file-plus" />
                            </VBtn>
                            <VBtn value="overwrite" color="primary" size="small">
                              <VIcon icon="mdi-file-replace" />
                            </VBtn>
                          </VBtnToggle>
                          <span class="ml-2">{{ t(item.label) }}</span>
                        </div>
                      </VCol>
                      <VDivider v-if="section.section !== 'episode'" class="my-4" />
                    </VRow>
                  </VExpansionPanelText>
                </VExpansionPanel>
              </VExpansionPanels>
            </VCol>
          </VRow>
        </VCardText>
        <VCardActions class="app-dialog-actions">
          <VBtn
            color="primary"
            variant="flat"
            prepend-icon="mdi-content-save"
            :loading="savingTmdb"
            @click="saveTMDBSettings"
            class="px-5"
          >
            {{ t('common.save') }}
          </VBtn>
        </VCardActions>
      </VCard>
    </VCol>
  </VRow>

  <!-- 日志设置 -->
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.system.log') }}</VCardTitle>
        </VCardItem>
        <VCardText>
          <VRow>
            <VCol cols="12" md="6">
              <VSwitch
                v-model="SystemSettings.Advanced.DEBUG"
                :label="t('setting.system.debug')"
                :hint="t('setting.system.debugHint')"
                persistent-hint
              />
            </VCol>
            <VCol cols="12" md="6">
              <VSelect
                v-if="!SystemSettings.Advanced.DEBUG"
                v-model="SystemSettings.Advanced.LOG_LEVEL"
                :label="t('setting.system.logLevel')"
                :hint="t('setting.system.logLevelHint')"
                persistent-hint
                :items="logLevelItems"
                prepend-inner-icon="mdi-format-list-bulleted"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="SystemSettings.Advanced.LOG_MAX_FILE_SIZE"
                :label="t('setting.system.logMaxFileSize')"
                :hint="t('setting.system.logMaxFileSizeHint')"
                persistent-hint
                min="1"
                type="number"
                :suffix="t('setting.system.mb')"
                :rules="[
                  (v: any) => v === 0 || !!v || t('setting.system.logMaxFileSizeRequired'),
                  (v: any) => v >= 1 || t('setting.system.logMaxFileSizeMin'),
                ]"
                prepend-inner-icon="mdi-file-document"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="SystemSettings.Advanced.LOG_BACKUP_COUNT"
                :label="t('setting.system.logBackupCount')"
                :hint="t('setting.system.logBackupCountHint')"
                persistent-hint
                min="1"
                type="number"
                :rules="[
                  (v: any) => v === 0 || !!v || t('setting.system.logBackupCountRequired'),
                  (v: any) => v >= 1 || t('setting.system.logBackupCountMin'),
                ]"
                prepend-inner-icon="mdi-backup-restore"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VSwitch
                v-model="SystemSettings.Advanced.RSS_LOG_ENABLE"
                :label="t('setting.system.rssLogEnable')"
                :hint="t('setting.system.rssLogEnableHint')"
                persistent-hint
              />
            </VCol>
          </VRow>
        </VCardText>
        <VCardActions class="app-dialog-actions">
          <VBtn
            color="primary"
            variant="flat"
            prepend-icon="mdi-content-save"
            :loading="savingLog"
            @click="saveLogSettings"
            class="px-5"
          >
            {{ t('common.save') }}
          </VBtn>
        </VCardActions>
      </VCard>
    </VCol>
  </VRow>

  <!-- 实验室 -->
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.system.lab') }}</VCardTitle>
        </VCardItem>
        <VCardText>
          <VRow>
            <VCol cols="12" md="6">
              <VTextField
                v-model.number="SystemSettings.Advanced.TRANSFER_THREADS"
                :label="t('setting.system.transferThreads')"
                :hint="t('setting.system.transferThreadsHint')"
                persistent-hint
                type="number"
                min="1"
                prepend-inner-icon="mdi-swap-horizontal"
              />
            </VCol>
          </VRow>
          <VRow>
            <VCol cols="12" md="6">
              <VSwitch
                v-model="SystemSettings.Advanced.RUST_ACCEL"
                :label="t('setting.system.rustAccel')"
                :hint="rustAccelHint"
                :disabled="!rustAccelAvailable"
                persistent-hint
              />
            </VCol>
          </VRow>
        </VCardText>
        <VCardActions class="app-dialog-actions">
          <VBtn
            color="primary"
            variant="flat"
            prepend-icon="mdi-content-save"
            :loading="savingLab"
            @click="saveLabSettings"
            class="px-5"
          >
            {{ t('common.save') }}
          </VBtn>
        </VCardActions>
      </VCard>
    </VCol>
  </VRow>

</template>

<style scoped>
.ai-agent-settings-card {
  border-color: rgba(var(--v-theme-primary), 0.15);
  background: linear-gradient(180deg, rgba(var(--v-theme-primary), 0.04) 0%, rgba(var(--v-theme-surface), 0.92) 100%);
}

.ai-agent-settings-card-transparent {
  border-color: rgba(var(--v-theme-primary), 0);
  background-color: rgba(var(--v-theme-surface), 0) !important;
}

.setting-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.setting-actions__secondary {
  flex-shrink: 0;
}

.llm-test-trigger {
  min-inline-size: 0;
}

.agent-mcp-summary__content {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.agent-mcp-summary__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

@media (max-width: 600px) {
  .agent-mcp-summary__content {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>
