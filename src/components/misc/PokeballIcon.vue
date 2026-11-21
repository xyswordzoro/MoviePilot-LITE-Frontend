<template>
  <!-- 精灵球风格动漫图标：黑白配色，跟随 currentColor -->
  <svg class="pokeball-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <circle cx="12" cy="12" r="9" fill="rgba(255, 255, 255, 0.92)" />
    <path d="M3 12a9 9 0 0 1 18 0Z" fill="currentColor" />
    <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8" />
    <path d="M3 12h18" stroke="currentColor" stroke-width="1.8" />
    <circle cx="12" cy="12" r="2.6" fill="rgba(255, 255, 255, 0.92)" stroke="currentColor" stroke-width="1.8" />
    <circle cx="12" cy="12" r="0.9" fill="currentColor" />
  </svg>
</template>

<style scoped>
.pokeball-icon {
  display: block;
  block-size: 100%;
  inline-size: 100%;
}
</style>
