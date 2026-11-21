<script lang="ts" setup>
import api from '@/api'
import type { Subscribe } from '@/api/types'
import { useGlobalSettingsStore } from '@/stores'
import { getDisplayImageUrl } from '@/utils/imageUtils'
import { useThemeCustomizer } from '@/composables/useThemeCustomizer'
import { useTheme } from 'vuetify'

// 全局设置（读取图片缓存开关）
const globalSettingsStore = useGlobalSettingsStore()

// 侧栏背景图来源与大小跟随主题定制器设置
const { settings: themeCustomizerSettings } = useThemeCustomizer()

// 深色主题下海报透明度按 0.85 系数弱化，避免背景过亮
const { current: currentTheme } = useTheme()
const posterOpacityStyle = computed(() => {
  const factor = currentTheme.value.dark ? 0.85 : 1
  return `calc(var(--sidebar-poster-opacity, 0.3) * ${factor})`
})

interface TodayUpdateItem {
  id: number
  title: string
  type: string
  tmdbid?: number | null
  image?: string | null
}

// 剧集封面（竖版海报）候选
const posterCandidates = ref<string[]>([])
// 背景海报（订阅卡片横向背景）候选
const backdropCandidates = ref<string[]>([])
const activeIndex = ref(0)

// 根据主题设置选择展示的图片列表
const backdropUrls = computed(() =>
  themeCustomizerSettings.value.sidebarPosterSource === 'poster' ? posterCandidates.value : backdropCandidates.value,
)

const activeBackdropUrl = computed(() => backdropUrls.value[activeIndex.value] || '')

// 背景海报取自电视剧订阅卡片的 backdrop，缺失时回退订阅海报
function getSubscribeBackdropUrl(item: Subscribe) {
  const raw = item.backdrop || item.poster
  if (!raw) return ''

  return getDisplayImageUrl(raw, globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE)
}

// 今日更新的竖版海报走后端图片代理
function getTodayPosterUrl(image?: string | null) {
  if (!image) return ''

  return `${import.meta.env.VITE_API_BASE_URL}system/img/0?imgurl=${encodeURIComponent(image)}`
}

// 从「今天更新的剧集」解析候选图片；来源为背景海报时优先取该剧集订阅的 backdrop
async function loadTodayBackdrops() {
  try {
    const [todayPayload, subscribeList] = (await Promise.all([
      api.get('dashboard/today'),
      api.get('subscribe/'),
    ])) as [{ items?: TodayUpdateItem[] }, Subscribe[]]

    const subByTmdbid = new Map<number, Subscribe>()
    const subByTitle = new Map<string, Subscribe>()
    for (const sub of subscribeList ?? []) {
      if (sub.type !== '电视剧') continue
      if (sub.tmdbid && !subByTmdbid.has(sub.tmdbid)) subByTmdbid.set(sub.tmdbid, sub)
      if (sub.name && !subByTitle.has(sub.name)) subByTitle.set(sub.name, sub)
    }

    const posterUrls: string[] = []
    const backdropUrls: string[] = []
    const seen = new Set<string>()
    for (const item of todayPayload?.items ?? []) {
      const key = `${item.tmdbid || ''}|${item.title}`
      if (seen.has(key)) continue
      seen.add(key)

      const posterUrl = getTodayPosterUrl(item.image)
      if (posterUrl) posterUrls.push(posterUrl)

      const sub = (item.tmdbid && subByTmdbid.get(item.tmdbid)) || subByTitle.get(item.title)
      const subscribeUrl = sub ? getSubscribeBackdropUrl(sub) : ''
      if (subscribeUrl) {
        backdropUrls.push(subscribeUrl)
      } else if (posterUrl) {
        backdropUrls.push(posterUrl)
      }
    }

    posterCandidates.value = posterUrls.slice(0, 10)
    backdropCandidates.value = backdropUrls.slice(0, 10)
    if (activeIndex.value >= backdropUrls.value.length) {
      activeIndex.value = 0
    }
  } catch (error) {
    console.warn('读取今日更新背景图失败:', error)
  }
}

// 刷新页面时按会话序号轮换一张，叠加半小时时间片，保证刷新与定时切换都能看到不同背景
function initActiveIndex() {
  if (!backdropUrls.value.length) return

  let seq = Number(sessionStorage.getItem('mp-sidebar-poster-seq') || '0')
  if (!Number.isFinite(seq)) seq = 0
  sessionStorage.setItem('mp-sidebar-poster-seq', String(seq + 1))

  const halfHourBucket = Math.floor(Date.now() / (30 * 60 * 1000))
  activeIndex.value = (seq + halfHourBucket) % backdropUrls.value.length
}

let rotateTimer: ReturnType<typeof setInterval> | null = null

onMounted(async () => {
  await loadTodayBackdrops()
  initActiveIndex()

  rotateTimer = setInterval(async () => {
    await loadTodayBackdrops()
    if (!backdropUrls.value.length) return
    activeIndex.value = (activeIndex.value + 1) % backdropUrls.value.length
  }, 30 * 60 * 1000)
})

// 切换图片类型时保持轮换位置有效
watch(
  () => themeCustomizerSettings.value.sidebarPosterSource,
  () => {
    if (activeIndex.value >= backdropUrls.value.length) {
      activeIndex.value = 0
    }
  },
)

onBeforeUnmount(() => {
  if (rotateTimer) clearInterval(rotateTimer)
  rotateTimer = null
})
</script>

<template>
  <div v-if="activeBackdropUrl" class="sidebar-today-backdrop" aria-hidden="true">
    <Transition name="sidebar-poster-fade">
      <span
        :key="activeBackdropUrl"
        class="sidebar-today-backdrop__poster"
        :style="{ backgroundImage: `url('${activeBackdropUrl}')`, opacity: posterOpacityStyle }"
      />
    </Transition>
  </div>
</template>

<style lang="scss" scoped>
.sidebar-today-backdrop {
  position: absolute;
  z-index: 0;
  overflow: hidden;
  block-size: var(--sidebar-poster-height, 34%);
  inset-block-end: 0;
  inset-inline: 0;
  pointer-events: none;
  -webkit-mask-image: linear-gradient(
    180deg,
    transparent 0%,
    rgb(0, 0, 0) 38%,
    rgb(0, 0, 0) 78%,
    transparent 100%
  );
  mask-image: linear-gradient(
    180deg,
    transparent 0%,
    rgb(0, 0, 0) 38%,
    rgb(0, 0, 0) 78%,
    transparent 100%
  );
}

.sidebar-today-backdrop__poster {
  position: absolute;
  inset: 0;
  background-position: center;
  background-size: cover;
  opacity: var(--sidebar-poster-opacity, 0.3);
  filter: blur(1.2px) saturate(0.95) brightness(1.05);
}

.sidebar-poster-fade-enter-active,
.sidebar-poster-fade-leave-active {
  transition: opacity 0.8s ease;
}

.sidebar-poster-fade-enter-from,
.sidebar-poster-fade-leave-to {
  opacity: 0 !important;
}

// 与侧栏底色融合，避免底部和顶部落差
.sidebar-today-backdrop::after {
  position: absolute;
  background: linear-gradient(
    180deg,
    rgb(var(--v-theme-surface)) 0%,
    rgba(var(--v-theme-surface), 0.72) 22%,
    rgba(var(--v-theme-surface), 0.25) 55%,
    rgba(var(--v-theme-surface), 0.08) 80%,
    rgb(var(--v-theme-surface)) 100%
  );
  content: '';
  inset: 0;
}
</style>
