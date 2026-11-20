<script lang="ts" setup>
import api from '@/api'
import type { Subscribe } from '@/api/types'
import { useGlobalSettingsStore } from '@/stores'
import { getDisplayImageUrl } from '@/utils/imageUtils'

// 全局设置（读取图片缓存开关）
const globalSettingsStore = useGlobalSettingsStore()

const backdropUrls = ref<string[]>([])
const activeIndex = ref(0)

const activeBackdropUrl = computed(() => backdropUrls.value[activeIndex.value] || '')

// 使用电视剧订阅卡片的横向背景图（backdrop，缺失时回退海报）
function getBackdropUrl(item: Subscribe) {
  const raw = item.backdrop || item.poster
  if (!raw) return ''

  return getDisplayImageUrl(raw, globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE)
}

async function loadSubscribeBackdrops() {
  try {
    const list: Subscribe[] = await api.get('subscribe/')
    const urls = (list ?? [])
      .filter(item => item.type === '电视剧')
      .map(getBackdropUrl)
      .filter(Boolean)
      .slice(0, 12)
    backdropUrls.value = urls
    if (activeIndex.value >= backdropUrls.value.length) {
      activeIndex.value = 0
    }
  } catch (error) {
    console.warn('读取订阅背景图失败:', error)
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
  await loadSubscribeBackdrops()
  initActiveIndex()

  rotateTimer = setInterval(async () => {
    await loadSubscribeBackdrops()
    if (!backdropUrls.value.length) return
    activeIndex.value = (activeIndex.value + 1) % backdropUrls.value.length
  }, 30 * 60 * 1000)
})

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
        :style="{ backgroundImage: `url('${activeBackdropUrl}')` }"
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

:global(.v-theme--dark) .sidebar-today-backdrop__poster {
  opacity: calc(var(--sidebar-poster-opacity, 0.3) * 0.85);
}
</style>
