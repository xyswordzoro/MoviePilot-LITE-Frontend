import DownloadingPage from '@/pages/downloading.vue'
import { fireEvent, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h, type PropType } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface StubTask {
  hash?: string
  name?: string
  state?: string
}

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiDelete: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
    delete: (...args: unknown[]) => mocks.apiDelete(...args),
  },
}))

const tasks = [
  { hash: 'h-paused', name: '暂停任务', title: 'paused.torrent', state: 'paused', progress: 10, upspeed: '0 B', size: 1024, downloader: 'qb-main', media: {} },
  { hash: 'h-seeding', name: '做种任务', title: 'seeding.torrent', state: 'completed', progress: 100, upspeed: '2 MB', size: 2048, downloader: 'qb-main', media: {} },
  { hash: 'h-active', name: '下载中任务', title: 'active.torrent', state: 'downloading', progress: 42, upspeed: '0 B', size: 4096, downloader: 'qb-main', media: {} },
]

/** 卡片桩：只暴露名称与删除按钮，避免依赖真实卡片的内部实现。 */
const CardStub = defineComponent({
  name: 'DownloadingCard',
  props: {
    info: { type: Object as PropType<StubTask>, default: () => ({}) },
    downloaderName: { type: String, default: '' },
  },
  emits: ['delete'],
  setup(props, { emit }) {
    return () =>
      h('div', { class: 'card-stub' }, [
        h('span', { class: 'card-name' }, props.info?.name ?? ''),
        h('button', { class: 'card-delete', onClick: () => emit('delete', props.info) }, 'del'),
      ])
  },
})

async function renderPage() {
  return renderWithProviders(DownloadingPage, {
    initialRoute: '/downloading',
    initialState: { user: { superUser: true, userName: 'admin' } },
    global: {
      stubs: {
        DownloadingCard: CardStub,
        NoDataFound: true,
        LoadingBanner: true,
      },
    },
  })
}

function mockApi() {
  mocks.apiGet.mockImplementation(async (path: string) => {
    if (path === 'download/') return tasks
    if (path === 'download/clients') return [{ name: 'qb-main', type: 'qbittorrent' }]
    if (path === 'dashboard/downloader') return { download_speed: 0, upload_speed: 0, free_space: 1_000_000 }
    return null
  })
}

describe('下载管理页', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiDelete.mockReset()
    mockApi()
  })

  it('按状态统计任务数量并渲染全部任务', async () => {
    await renderPage()

    await waitFor(() => expect(document.querySelectorAll('.card-stub')).toHaveLength(3))
    const tabsText = document.querySelector('.downloading-page__bar')?.textContent ?? ''
    expect(tabsText).toContain('全部')
    expect(tabsText).toContain('暂停')
    expect(tabsText).toContain('做种中')
    expect(tabsText).toContain('下载中')
  })

  it('点击状态标签后只显示对应状态的任务', async () => {
    await renderPage()
    await waitFor(() => expect(document.querySelectorAll('.card-stub')).toHaveLength(3))

    const chips = Array.from(document.querySelectorAll('.v-chip')) as HTMLElement[]
    const pausedChip = chips.find(chip => chip.textContent?.includes('暂停'))
    expect(pausedChip).toBeTruthy()
    await fireEvent.click(pausedChip as HTMLElement)

    await waitFor(() => expect(document.querySelectorAll('.card-stub')).toHaveLength(1))
    expect(document.querySelector('.card-name')?.textContent).toBe('暂停任务')
  })

  it('开启「仅 MOVIEPILOT」后按本系统标签重新请求', async () => {
    await renderPage()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalled())

    // 菜单内容懒渲染，先打开「更多」菜单再操作开关
    const activator = document.querySelector('.downloading-page__bar .v-btn') as HTMLElement | null
    expect(activator).toBeTruthy()
    await fireEvent.click(activator as HTMLElement)
    await waitFor(() => expect(document.querySelectorAll('input[type="checkbox"]').length).toBeGreaterThan(0))

    mocks.apiGet.mockClear()
    const switches = Array.from(document.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[]
    await fireEvent.click(switches[0])

    await waitFor(() => {
      const called = mocks.apiGet.mock.calls.some(
        ([path, options]) =>
          path === 'download/' && (options as { params?: Record<string, string> })?.params?.include_all_tags === 'false',
      )
      expect(called).toBe(true)
    })
  })

  it('删除请求先确认范围，默认只移除任务', async () => {
    mocks.apiDelete.mockResolvedValue({ success: true })
    await renderPage()
    await waitFor(() => expect(document.querySelectorAll('.card-stub')).toHaveLength(3))

    // 卡片按进度倒序，先定位到目标任务再点删除
    const targetCell = Array.from(document.querySelectorAll('.card-stub')).find(cell =>
      cell.textContent?.includes('暂停任务'),
    ) as HTMLElement | undefined
    expect(targetCell).toBeTruthy()
    await fireEvent.click(targetCell!.querySelector('.card-delete') as HTMLButtonElement)

    await waitFor(() => expect(document.body.textContent).toContain('删除下载任务'))
    const confirmButton = Array.from(document.querySelectorAll('.v-btn')).find(btn =>
      btn.textContent?.includes('确认删除'),
    ) as HTMLElement | undefined
    expect(confirmButton).toBeTruthy()
    await fireEvent.click(confirmButton as HTMLElement)

    await waitFor(() => {
      expect(mocks.apiDelete).toHaveBeenCalledWith('download/h-paused', {
        params: { name: 'qb-main', delete_file: false },
      })
    })
  })
})
