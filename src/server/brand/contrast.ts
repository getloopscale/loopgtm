import { contrast } from '../../shared/brand'

export { contrast }

/** The ink colour when it reads on the background (WCAG 4.5:1), else white or near black. */
export function readableInk(ground: string, ink: string) {
  if (contrast(ground, ink) >= 4.5) return ink
  return contrast(ground, '#ffffff') >= contrast(ground, '#111111') ? '#ffffff' : '#111111'
}
