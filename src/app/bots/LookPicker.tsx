import { BOT_COLOR_NAMES, BOT_COLORS, BOT_SHAPES, type BotLook } from '../../shared/bot-look'
import { useCopy } from '../lib/copy'
import { Mascot } from './Mascot'

const titled = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** Picks a bot's face: one of the shapes, drawn in the picked color, and one of the colors. */
export function LookPicker({
  look,
  onChange,
  name,
}: {
  look: BotLook
  onChange: (look: BotLook) => void
  /** Names the radio groups, so two pickers on a page do not share them. */
  name: string
}) {
  const { t } = useCopy()
  const c = t.bots
  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-xs text-muted-foreground">{c.shape}</legend>
        <div className="flex flex-wrap gap-1.5">
          {BOT_SHAPES.map((shape) => (
            <label
              key={shape}
              className={`flex size-9 cursor-pointer items-center justify-center rounded-lg border has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${look.shape === shape ? 'border-foreground/60 bg-muted' : 'border-border hover:bg-muted/60'}`}
            >
              <input
                type="radio"
                name={`${name}-shape`}
                value={shape}
                checked={look.shape === shape}
                onChange={() => onChange({ ...look, shape })}
                aria-label={c.shapeOf(titled(shape))}
                className="sr-only"
              />
              <Mascot
                bot={{ handle: shape, stage: 'custom', preset: false, look: { ...look, shape } }}
                size={28}
                still
              />
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-xs text-muted-foreground">{c.color}</legend>
        <div className="flex flex-wrap gap-1.5">
          {BOT_COLOR_NAMES.map((color) => (
            <label
              key={color}
              className={`size-6 cursor-pointer rounded-full has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${look.color === color ? 'ring-2 ring-foreground ring-offset-2 ring-offset-card' : ''}`}
              style={{ background: BOT_COLORS[color].color }}
            >
              <input
                type="radio"
                name={`${name}-color`}
                value={color}
                checked={look.color === color}
                onChange={() => onChange({ ...look, color })}
                aria-label={c.colorNames[color]}
                className="sr-only"
              />
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  )
}
