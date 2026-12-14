/** The aspect ratios a video is rendered in. */
export const VIDEO_RATIOS = ['9:16', '1:1', '16:9'] as const
export type VideoRatio = (typeof VIDEO_RATIOS)[number]

const VIDEO_URL =
  /^\/api\/projects\/([0-9a-f-]{36})\/videos\/([0-9a-f-]{36})\?ratio=(9:16|1:1|16:9)$/

/**
 * The address of a video on a card: the file the Videos page plays, so the queue shows the very
 * video that will be posted. Images on a card are addressed as `/api/images/<id>`.
 */
export function videoMediaUrl(projectId: string, videoId: string, ratio: VideoRatio): string {
  return `/api/projects/${projectId}/videos/${videoId}?ratio=${ratio}`
}

/** The video a card's media address points to, or null when it is not a video. */
export function cardVideo(
  url: string,
): { projectId: string; videoId: string; ratio: VideoRatio } | null {
  const match = VIDEO_URL.exec(url)
  if (!match) return null
  const ratio = VIDEO_RATIOS.find((r) => r === match[3])
  return ratio ? { projectId: match[1]!, videoId: match[2]!, ratio } : null
}
