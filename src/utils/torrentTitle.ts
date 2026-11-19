import type { Context } from '@/api/types'

const CJK_RE = /[\u4e00-\u9fff]/
const CATEGORY_RE = /^(?:(?:3d|4k)\s*)?(?:国漫|动漫|动画|电视剧|电影|综艺|纪录片|合集|动态漫|短剧)$/i
const CATEGORY_PREFIX_RE =
  /^(?:(?:3d|4k)\s*)?(?:国漫|动漫|动画|电视剧|电影|综艺|纪录片|合集|动态漫|短剧)\s*[:：]\s*/i
const META_PREFIX_RE = /^(导演|主演|类型|地区|语言|字幕|简介|片名|更新至|连载|状态)\s*[:：]/
const SEGMENT_SPLIT_RE = /\s*[/|｜丨]\s*/

/** 去掉「[图创连载]」这类前置标记 */
function cleanSegment(segment: string): string {
  return segment.replace(/^[\[【(（][^\]】)）]*[\]】)）]\s*/, '').trim()
}

/** 去掉年份、分辨率、集数等后缀，只保留作品名 */
function trimTitle(segment: string): string {
  return segment
    .split(/[【\[“"]/)[0]
    .split(/\s+(?:19|20)\d{2}\b/)[0]
    .split(/\s*\b(?:4k|8k|2160p|1080p|720p)\b/i)[0]
    .split(/(?:全|共)\s*\d+\s*集/)[0]
    .split(/更新至\s*\d+/)[0]
    .split(/第\s*[\d一二三四五六七八九十百]+\s*(?:[-~至]\s*[\d一二三四五六七八九十百]+)?\s*[集季话]/)[0]
    .replace(/(?<=[\u4e00-\u9fff])\.(?=[\u4e00-\u9fff])/g, ' ')
    .replace(/[\s·\-—_：:，,、]+$/g, '')
    .trim()
}

/**
 * 优先使用媒体库或识别结果中的中文名，其次从中文简介中提取作品名。
 * 站点发布名经常是英文（如 Fights Break Sphere），这里统一显示中文。
 */
export function resolveTorrentTitle(
  media?: Context['media_info'],
  meta?: Context['meta_info'],
  torrent?: Context['torrent_info'],
): string {
  const mediaCnName = media?.cn_name?.trim()
  if (mediaCnName) return mediaCnName

  const mediaTitle = media?.title?.trim()
  if (mediaTitle && CJK_RE.test(mediaTitle)) return mediaTitle

  const metaCnName = meta?.cn_name?.trim()
  if (metaCnName) return metaCnName

  const source = meta?.subtitle || torrent?.description || ''
  for (const raw of source.split(SEGMENT_SPLIT_RE)) {
    const segment = cleanSegment(raw).replace(CATEGORY_PREFIX_RE, '')
    if (!segment || !CJK_RE.test(segment) || CATEGORY_RE.test(segment) || META_PREFIX_RE.test(segment)) {
      continue
    }
    const title = trimTitle(segment)
    if (title && CJK_RE.test(title)) return title
  }

  return mediaTitle || meta?.name || ''
}
