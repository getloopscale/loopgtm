import { z } from 'zod'

/** Where a promo video sends people at the end, such as the waitlist; null ends on the site. */
export const videoCtaSchema = z
  .url()
  .refine((u) => new URL(u).protocol === 'https:', 'The address must be https')
  .nullable()

export type VideoCta = z.infer<typeof videoCtaSchema>
