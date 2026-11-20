<script lang="ts" setup>
import api from '@/api'

interface TodayUpdateItem {
  image?: string | null
}

interface TodayUpdatesPayload {
  items?: TodayUpdateItem[]
}

const posterUrls = ref<string[]>([])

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
      .slice(0, 3)
    posterUrls.value = images.map(image => getPosterUrl(image)).filter(Boolean)
  } catch (error) {
    console.warn('读取今日更新海报失败:', error)
  }
}

let refreshTimer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  loadTodayPosters()
  refreshTimer = setInterval(loadTodayPosters, 10 * 60 * 1000)
})

onBeforeUnmount(() => {
  if (refreshTimer) clearInterval(refreshTimer)
  refreshTimer = null
})
</script>

<template>
  <div v-if="posterUrls.length" class="sidebar-today-backdrop" aria-hidden="true">
    <div class="sidebar-today-backdrop__grid">
      <span
        v-for="(url, index) in posterUrls"
        :key="`${url}-${index}`"
        class="sidebar-today-backdrop__poster"
        :style="{ backgroundImage: `url('${url}')` }"
      />
    </div>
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

.sidebar-today-backdrop__grid {
  display: flex;
  block-size: 100%;
  opacity: var(--sidebar-poster-opacity, 0.3);
  filter: blur(1.2px) saturate(0.95) brightness(1.05);
}

.sidebar-today-backdrop__poster {
  flex: 1 1 0;
  min-inline-size: 0;
  background-position: center 22%;
  background-size: cover;
}

.sidebar-today-backdrop__poster + .sidebar-today-backdrop__poster {
  margin-inline-start: -10px;
  mask-image: linear-gradient(90deg, transparent 0%, rgb(0, 0, 0) 24%);
  -webkit-mask-image: linear-gradient(90deg, transparent 0%, rgb(0, 0, 0) 24%);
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

:global(.v-theme--dark) .sidebar-today-backdrop__grid {
  opacity: calc(var(--sidebar-poster-opacity, 0.3) * 0.85);
}
</style>
