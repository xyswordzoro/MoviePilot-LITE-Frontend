<script lang="ts" setup>
import api from '@/api'

interface TodayUpdateItem {
  image?: string | null
}

interface TodayUpdatesPayload {
  items?: TodayUpdateItem[]
}

const posterUrls = ref<string[]>([])
const activeIndex = ref(0)

const activePosterUrl = computed(() => posterUrls.value[activeIndex.value] || '')

function getPosterUrl(image?: string | null) {
  if (!image) return ''

  return `${import.meta.env.VITE_API_BASE_URL}system/img/0?imgurl=${encodeURIComponent(image)}`
}

async function loadTodayPosters() {
  try {
    const payload: TodayUpdatesPayload = await api.get('dashboard/today')
    const images = (payload?.items ?? [])
      .map(item => item.image)
      .filter((image): image is string => Boolean(image))
      .slice(0, 10)
    posterUrls.value = images.map(image => getPosterUrl(image)).filter(Boolean)
    if (activeIndex.value >= posterUrls.value.length) {
      activeIndex.value = 0
    }
  } catch (error) {
    console.warn('读取今日更新海报失败:', error)
  }
}

// 刷新页面时按会话序号轮换一张，叠加半小时时间片，保证刷新与定时切换都能看到不同海报
function initActiveIndex() {
  if (!posterUrls.value.length) return

  let seq = Number(sessionStorage.getItem('mp-sidebar-poster-seq') || '0')
  if (!Number.isFinite(seq)) seq = 0
  sessionStorage.setItem('mp-sidebar-poster-seq', String(seq + 1))

  const halfHourBucket = Math.floor(Date.now() / (30 * 60 * 1000))
  activeIndex.value = (seq + halfHourBucket) % posterUrls.value.length
}

let rotateTimer: ReturnType<typeof setInterval> | null = null

onMounted(async () => {
  await loadTodayPosters()
  initActiveIndex()

  rotateTimer = setInterval(async () => {
    await loadTodayPosters()
    if (!posterUrls.value.length) return
    activeIndex.value = (activeIndex.value + 1) % posterUrls.value.length
  }, 30 * 60 * 1000)
})

onBeforeUnmount(() => {
  if (rotateTimer) clearInterval(rotateTimer)
  rotateTimer = null
})
</script>

<template>
  <div v-if="activePosterUrl" class="sidebar-today-backdrop" aria-hidden="true">
    <Transition name="sidebar-poster-fade">
      <span
        :key="activePosterUrl"
        class="sidebar-today-backdrop__poster"
        :style="{ backgroundImage: `url('${activePosterUrl}')` }"
      />
    </Transition>
  </div>
</template>

<style lang="scss" scoped>
.sidebar-today-backdrop {
  position: absolute;
  z-index: 0;
  overflow: hidden;
  block-size: 46%;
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
  background-position: center 22%;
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

:global(.v-theme--dark) .sidebar-today-backdrop__poster {
  opacity: calc(var(--sidebar-poster-opacity, 0.3) * 0.85);
}
</style>
