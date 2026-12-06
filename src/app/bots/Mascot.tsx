import { useEffect, useRef, type CSSProperties } from 'react'

import type { BotLook } from '../../shared/bot-look'
import { MASCOT_SHAPES, mascotLook } from './mascot-look'

/**
 * What the mascot is doing. `idle` breathes, blinks and glances around; `listening` looks down at
 * the box the owner is typing in; `thinking` looks up while the bot works on an answer; `writing`
 * reads along while the answer appears; `happy` bounces once when the answer arrives; `asleep` is a
 * bot that is turned off.
 */
export type MascotMood = 'idle' | 'listening' | 'thinking' | 'writing' | 'happy' | 'asleep'

const SLEEPING = { color: '#6B6B74', line: '#4C4C54' }
const EYE = '#141416'
/** How far the eyes move toward the pointer, in units of the 64 by 64 box. */
const GAZE_REACH = 2.6

function openEyes(y: number) {
  const eye = (x: number) => `M${x - 3.8} ${y}a3.8 4.8 0 1 0 7.6 0a3.8 4.8 0 1 0 -7.6 0Z`
  const shine = (x: number) => `M${x - 0.4} ${y - 2}a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0Z`
  return { eyes: `${eye(25)} ${eye(39)}`, shine: `${shine(25.6)} ${shine(39.6)}` }
}

/** Small numbers from the handle, so mascots side by side never blink together. */
function rhythm(handle: string) {
  let h = 7
  for (let i = 0; i < handle.length; i++) h = (h * 33 + handle.charCodeAt(i)) % 9973
  return { blinkSeconds: 3.8 + (h % 25) / 10, offsetSeconds: (h % 40) / 10 }
}

/**
 * A bot's face, drawn in SVG and moved with CSS. `still` draws it without motion, for the small
 * faces beside each message; `followPointer` turns its eyes toward the pointer. Motion stops when
 * the system asks for reduced motion. `morph` makes a new shape or color spring in, for the picker
 * where the owner chooses the face.
 */
export function Mascot({
  bot,
  size,
  mood = 'idle',
  still = false,
  followPointer = false,
  morph = false,
  className = '',
}: {
  bot: { handle: string; stage: string; preset: boolean; look?: BotLook | null }
  size: number
  mood?: MascotMood
  still?: boolean
  followPointer?: boolean
  morph?: boolean
  className?: string
}) {
  const look = mascotLook(bot)
  const shape = MASCOT_SHAPES[look.shape]
  const asleep = mood === 'asleep'
  const { color, line } = asleep ? SLEEPING : look
  const { eyes, shine } = openEyes(shape.eyeY)
  const y = shape.eyeY
  const gaze = useRef<SVGGElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const tracking = followPointer && !still && !asleep

  useEffect(() => {
    if (!tracking) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    let frame = 0
    function onMove(event: PointerEvent) {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const box = svg.current?.getBoundingClientRect()
        if (!box || !gaze.current) return
        const dx = event.clientX - (box.left + box.width / 2)
        const dy = event.clientY - (box.top + box.height / 2)
        const distance = Math.hypot(dx, dy) || 1
        const pull = Math.min(1, distance / 240)
        const x = (dx / distance) * GAZE_REACH * pull
        const yy = (dy / distance) * GAZE_REACH * pull
        gaze.current.style.transform = `translate(${x.toFixed(2)}px, ${yy.toFixed(2)}px)`
      })
    }
    window.addEventListener('pointermove', onMove)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
      if (gaze.current) gaze.current.style.transform = ''
    }
  }, [tracking])

  const { blinkSeconds, offsetSeconds } = rhythm(bot.handle)
  const style = {
    '--mascot-blink': `${blinkSeconds}s`,
    '--mascot-offset': `-${offsetSeconds}s`,
  } as CSSProperties

  return (
    <svg
      ref={svg}
      viewBox="-4 -8 72 72"
      width={size}
      height={size}
      aria-hidden="true"
      data-mood={mood}
      className={`mascot ${still ? 'mascot-still' : ''} ${className}`}
      style={style}
    >
      <g
        key={morph ? `${look.shape}-${color}` : undefined}
        className={morph ? 'mascot-morph' : undefined}
      >
        <g className="mascot-body">
          <path d={shape.body} fill={color} stroke={color} strokeWidth={4} strokeLinejoin="round" />
          {look.accessory && shape.crest ? (
            <path
              d={shape.crest}
              fill={color}
              stroke={color}
              strokeWidth={2}
              strokeLinejoin="round"
            />
          ) : null}
          {look.accessory && shape.accent ? (
            <path
              d={shape.accent}
              fill="none"
              stroke={line}
              strokeWidth={3}
              strokeLinecap="round"
            />
          ) : null}
          <g ref={gaze} className="mascot-gaze">
            <g className="mascot-look">
              {asleep ? (
                <path
                  d={`M21 ${y}h7 M36 ${y}h7`}
                  stroke={EYE}
                  strokeWidth={3}
                  strokeLinecap="round"
                />
              ) : mood === 'happy' ? (
                <path
                  d={`M21.5 ${y + 1}q3.5 -5 7 0 M35.5 ${y + 1}q3.5 -5 7 0`}
                  fill="none"
                  stroke={EYE}
                  strokeWidth={3}
                  strokeLinecap="round"
                />
              ) : (
                <g className="mascot-eyes">
                  <path d={eyes} fill={EYE} />
                  <path d={shine} fill="#FFFFFF" />
                </g>
              )}
              {asleep ? null : (
                <path
                  d={mood === 'thinking' ? `M30 ${y + 8}h4` : `M28.5 ${y + 7}q3.5 3 7 0`}
                  fill="none"
                  stroke={EYE}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                />
              )}
            </g>
          </g>
        </g>
      </g>
      {mood === 'thinking' && !still ? (
        <g className="mascot-dots" fill={color}>
          <circle cx={46} cy={-2} r={2.6} />
          <circle cx={54} cy={-4} r={2.6} />
          <circle cx={62} cy={-6} r={2.6} />
        </g>
      ) : null}
      {asleep && !still ? (
        <text className="mascot-z" x={50} y={6} fill={line} fontSize={12} fontWeight={700}>
          z
        </text>
      ) : null}
    </svg>
  )
}
