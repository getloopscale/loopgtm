/** Words too common to tell two titles or topics apart. */
export const STOP_WORDS = new Set(
  'a an and are as at be by for from has have how in into is it its of on or says that the their this to was what when where which who why will with you your about after more than they them then also just like over new'.split(
    ' ',
  ),
)

/** The words of a text, lowercased, letters and digits only, in any script. */
export function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}
