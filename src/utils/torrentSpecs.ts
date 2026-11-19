import type { Context } from '@/api/types'

export type TorrentSpecTone = 'resolution' | 'codec' | 'source' | 'subtitle' | 'plain'

export interface TorrentSpec {
  text: string
  tone: TorrentSpecTone
}

/** 卡片/列表最多展示的规格数量，其余折叠为 +N */
export const MAX_TORRENT_SPECS = 4

/** 分类标签不适合作为规格展示 */
const EXCLUDED_LABELS = new Set(['动漫', '电视剧', '电影', '合集', '纪录片', '综艺', '动画'])

/** 字幕类标签用绿色突出 */
const SUBTITLE_LABEL_RE = /中字|中英|简中|繁中|字幕|双语/i

/**
 * 从识别元数据与种子标签中提取少量关键规格，避免整排彩色标签造成视觉噪音。
 */
export function buildTorrentSpecs(torrent?: Context['torrent_info'], meta?: Context['meta_info']): {
  specs: TorrentSpec[]
  extra: number
} {
  const specs: TorrentSpec[] = []
  const labels = (torrent?.labels || []).filter(label => label && !EXCLUDED_LABELS.has(label))

  if (meta?.resource_pix) {
    specs.push({ text: meta.resource_pix, tone: 'resolution' })
  }
  if (meta?.video_encode) {
    specs.push({ text: meta.video_encode, tone: 'codec' })
  }
  const source = meta?.web_source || meta?.edition
  if (source) {
    specs.push({ text: source, tone: 'source' })
  }

  let usedLabels = 0
  for (const label of labels) {
    if (specs.length >= MAX_TORRENT_SPECS) break
    specs.push({ text: label, tone: SUBTITLE_LABEL_RE.test(label) ? 'subtitle' : 'plain' })
    usedLabels += 1
  }

  return {
    specs,
    extra: Math.max(labels.length - usedLabels, 0),
  }
}
