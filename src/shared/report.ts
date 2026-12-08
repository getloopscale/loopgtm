/**
 * What the weekly report routine asks an analyst bot, in the project's language. Its numbers come
 * from the metric catalog, so each one links to the result it was read from.
 */
export const WEEKLY_REPORT_INSTRUCTION: Record<'en' | 'pt-BR', string> = {
  en: 'Weekly report. Compare the last complete week with the week before: visits, signups and where they came from, Google clicks and impressions, the keywords that moved most, and how often AI assistants cite the site. Draw one chart of visits and signups over the last 8 weeks and one table of signups by source. End with the three changes that matter most and one thing to do this week.',
  'pt-BR':
    'Relatório da semana. Compare a última semana completa com a anterior: visitas, cadastros e de onde vieram, cliques e impressões no Google, as palavras-chave que mais mudaram de posição e quantas vezes os assistentes de IA citam o site. Desenhe um gráfico de visitas e cadastros das últimas 8 semanas e uma tabela de cadastros por fonte. Termine com as três mudanças que mais importam e uma coisa para fazer nesta semana.',
}

/** When the weekly report runs: Mondays at 9:00 in the owner's time zone. */
export const WEEKLY_REPORT_SCHEDULE = { kind: 'weekly', day: 1, time: '09:00' } as const
