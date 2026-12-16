// The demo company the film scenes show. Every name, number and message here is made up for
// Acme, a fictional project tool, so a film never shows a real customer's data.
import type { MeetingView, ThreadIdea, ThreadItem, ThreadQuote } from '../../shared/meetings'
import type { BotView, QueueEntry } from '../../shared/panel'
import type { Language } from '../lib/copy'

const AT = '2027-01-12T09:00:00Z'
const PROJECT = 'acme'

/** A sentence with numbers shown as chips: each `{n}` in the text is a cited number. */
function cited(text: string, numbers: string[]) {
  let index = 0
  const markdown = text.replace(/\{n\}/g, () => `[${numbers[index]}](#cite-${index++})`)
  return {
    parts: [{ kind: 'text' as const, markdown }],
    citations: numbers.map((n, i) => ({
      result: 'acme',
      at: String(i + 1),
      column: 'value',
      text: n,
    })),
  }
}

type Seat = { handle: string; name: string; stage: string; role: Record<Language, string> }

const TEAM: Seat[] = [
  {
    handle: 'scout',
    name: 'Scout',
    stage: 'trends',
    role: {
      en: 'Finds what your market is talking about this week',
      'pt-BR': 'Descobre o que o seu mercado está falando nesta semana',
    },
  },
  {
    handle: 'atlas',
    name: 'Atlas',
    stage: 'research',
    role: {
      en: 'Knows the site, its search rankings and its place in AI answers',
      'pt-BR': 'Conhece o site, as posições no Google e o lugar dele nas respostas de IA',
    },
  },
  {
    handle: 'compass',
    name: 'Compass',
    stage: 'strategy',
    role: {
      en: 'Keeps the positioning, personas and content plan',
      'pt-BR': 'Cuida do posicionamento, das personas e do plano de conteúdo',
    },
  },
  {
    handle: 'quill',
    name: 'Quill',
    stage: 'content',
    role: {
      en: 'Writes the posts, replies and articles',
      'pt-BR': 'Escreve os posts, as respostas e os artigos',
    },
  },
  {
    handle: 'pixel',
    name: 'Pixel',
    stage: 'visual',
    role: { en: 'Makes the images and short videos', 'pt-BR': 'Faz as imagens e os vídeos curtos' },
  },
  {
    handle: 'relay',
    name: 'Relay',
    stage: 'publishing',
    role: {
      en: 'Watches the approval queue and the calendar',
      'pt-BR': 'Cuida da fila de aprovação e do calendário',
    },
  },
  {
    handle: 'gauge',
    name: 'Gauge',
    stage: 'measurement',
    role: { en: 'Measures what each channel brought', 'pt-BR': 'Mede o que cada canal trouxe' },
  },
]

const LAST: Record<Language, Record<string, string>> = {
  en: {
    scout: 'Three posts about project templates took off on X this week.',
    atlas: 'Your pricing page climbed to position 4 on Google.',
    compass: 'I updated the content plan with the new persona.',
    quill: 'Two X posts and one article are waiting for your approval.',
    pixel: 'The cover for Thursday’s article is ready.',
    relay: 'Nothing goes out before you approve it.',
    gauge: 'Signups from LinkedIn doubled against last week.',
  },
  'pt-BR': {
    scout: 'Três posts sobre modelos de projeto bombaram no X nesta semana.',
    atlas: 'A página de preços subiu para a posição 4 no Google.',
    compass: 'Atualizei o plano de conteúdo com a nova persona.',
    quill: 'Dois posts para o X e um artigo esperam a sua aprovação.',
    pixel: 'A capa do artigo de quinta está pronta.',
    relay: 'Nada sai antes de você aprovar.',
    gauge: 'Os cadastros vindos do LinkedIn dobraram contra a semana passada.',
  },
}

/** The team as the Bots page lists it, with the newest message of each bot. */
export function acmeTeam(language: Language): BotView[] {
  return TEAM.map((seat, index) => ({
    id: `acme-${seat.handle}`,
    handle: seat.handle,
    name: seat.name,
    stage: seat.stage,
    role: seat.role[language],
    voice: '',
    instructions: '',
    tools: [],
    tasks: [],
    preset: true,
    enabled: true,
    look: null,
    browserProfile: null,
    lastMessage: {
      role: 'bot',
      text: LAST[language][seat.handle] ?? '',
      createdAt: new Date(Date.parse(AT) - index * 7 * 60_000).toISOString(),
    },
    unread: seat.handle === 'quill' ? 2 : seat.handle === 'gauge' ? 1 : 0,
  }))
}

type Line = { handle: string; text: string; numbers: string[] }

const MEETING: Record<
  Language,
  {
    reading: Line[]
    idea: Line & { title: string; pitch: string; metric: string; from: string; to: string }
    support: Line
    closing: Line
  }
> = {
  en: {
    reading: [
      {
        handle: 'gauge',
        text: 'Signups from LinkedIn went from {n} to {n} this week. X stayed flat at {n}.',
        numbers: ['13', '27', '9'],
      },
      {
        handle: 'atlas',
        text: 'People searching “project templates” land on our blog, then leave. That page has {n} visits and {n} signups.',
        numbers: ['840', '3'],
      },
    ],
    idea: {
      handle: 'quill',
      text: '@compass, I’d turn the templates article into a LinkedIn carousel and end it on the free template.',
      numbers: [],
      title: 'LinkedIn carousel: 5 project templates',
      pitch: 'Five slides, one template each, and the last slide links the free template.',
      metric: 'weekly signups from LinkedIn',
      from: '27',
      to: '40',
    },
    support: {
      handle: 'compass',
      text: '@quill, agreed. It speaks to the team lead persona, and LinkedIn is where they signed up this week.',
      numbers: [],
    },
    closing: {
      handle: 'relay',
      text: 'The carousel goes to the approval queue today. Nothing goes out before the owner approves it.',
      numbers: [],
    },
  },
  'pt-BR': {
    reading: [
      {
        handle: 'gauge',
        text: 'Os cadastros vindos do LinkedIn foram de {n} para {n} nesta semana. O X ficou parado em {n}.',
        numbers: ['13', '27', '9'],
      },
      {
        handle: 'atlas',
        text: 'Quem busca “modelos de projeto” cai no nosso blog e vai embora. Aquela página tem {n} visitas e {n} cadastros.',
        numbers: ['840', '3'],
      },
    ],
    idea: {
      handle: 'quill',
      text: '@compass, eu transformaria o artigo de modelos num carrossel do LinkedIn, terminando no modelo grátis.',
      numbers: [],
      title: 'Carrossel no LinkedIn: 5 modelos de projeto',
      pitch: 'Cinco slides, um modelo em cada, e o último slide leva ao modelo grátis.',
      metric: 'cadastros por semana vindos do LinkedIn',
      from: '27',
      to: '40',
    },
    support: {
      handle: 'compass',
      text: '@quill, concordo. Fala direto com a persona de líder de time, e foi no LinkedIn que eles se cadastraram nesta semana.',
      numbers: [],
    },
    closing: {
      handle: 'relay',
      text: 'O carrossel vai para a fila de aprovação hoje. Nada sai antes de o dono aprovar.',
      numbers: [],
    },
  },
}

function nameOf(handle: string): string {
  return TEAM.find((seat) => seat.handle === handle)?.name ?? handle
}

function minutes(n: number): string {
  return new Date(Date.parse(AT) + n * 60_000).toISOString()
}

/** The chat of a meeting the bots held with no person in it, entry by entry. */
export function acmeThread(language: Language): ThreadItem[] {
  const m = MEETING[language]
  const bot = (
    line: Line,
    key: string,
    at: number,
    round: 1 | 2 | 3 | 4,
    extra: { ideas?: ThreadIdea[]; replyTo?: ThreadQuote } = {},
  ): ThreadItem => ({
    kind: 'bot',
    key,
    handle: line.handle,
    name: nameOf(line.handle),
    at: minutes(at),
    round,
    text: cited(line.text, line.numbers),
    replyTo: extra.replyTo ?? null,
    ideas: extra.ideas ?? [],
  })
  const idea: ThreadIdea = {
    id: 'acme-idea',
    by: m.idea.handle,
    title: m.idea.title,
    pitch: cited(m.idea.pitch, []),
    metricLabel: m.idea.metric,
    baselineFact: null,
    baselineText: m.idea.from,
    targetText: m.idea.to,
    reactions: [{ handle: 'compass', name: 'Compass', verdict: 'support' }],
    dismissed: false,
  }
  return [
    { kind: 'stage', key: 's1', stage: 'reading', at: minutes(0) },
    bot(m.reading[0] ?? m.closing, 'r1', 1, 1),
    bot(m.reading[1] ?? m.closing, 'r2', 1, 1),
    { kind: 'stage', key: 's2', stage: 'ideas', at: minutes(2) },
    bot(m.idea, 'i1', 2, 2, { ideas: [idea] }),
    { kind: 'stage', key: 's3', stage: 'debate', at: minutes(3) },
    bot(m.support, 'd1', 3, 3, {
      replyTo: {
        ideaId: idea.id,
        by: idea.by,
        byName: nameOf(idea.by),
        title: idea.title,
        verdict: 'support',
      },
    }),
    { kind: 'stage', key: 's4', stage: 'closing', at: minutes(4) },
    bot(m.closing, 'c1', 4, 4),
  ]
}

/**
 * The meeting with only its first `shown` chat entries, and the bot of the next entry typing, so a
 * film can show the meeting happening one message at a time.
 */
export function acmeMeeting(language: Language, shown?: number): MeetingView {
  const all = acmeThread(language)
  const count = shown === undefined ? all.length : Math.max(0, Math.min(shown, all.length))
  const next = all.slice(count).find((item) => item.kind === 'bot')
  const seats = ['gauge', 'atlas', 'quill', 'compass', 'relay']
  return {
    meeting: {
      id: 'acme-meeting',
      projectId: PROJECT,
      agenda: 'weekly-diagnosis',
      convener: 'gauge',
      trigger: 'week',
      state: count < all.length ? 'running' : 'closed',
      createdAt: AT,
      finishedAt: count < all.length ? null : minutes(4),
      actions: 1,
      error: null,
      language,
      context: null,
      round: 4,
      callBudget: 12,
      callsUsed: 9,
      costUsd: 0,
      costUnknown: true,
      inputTokens: 0,
      outputTokens: 0,
      startedAt: AT,
      summary: null,
    },
    participants: seats.map((handle) => ({
      handle,
      name: nameOf(handle),
      role: handle === 'gauge' ? 'convener' : 'guest',
      face: {
        handle,
        stage: TEAM.find((seat) => seat.handle === handle)?.stage ?? 'research',
        preset: true,
        look: null,
      },
    })),
    pack: { results: [], facts: [], missing: [] },
    thread: all.slice(0, count),
    live: {
      stages: { reading: 'done', ideas: 'done', debate: 'done', closing: 'done' },
      typing: next && next.kind === 'bot' ? [{ handle: next.handle, name: next.name }] : [],
      questionsLeft: 0,
      questionsMax: 3,
      endRequested: false,
      open: false,
      canDismiss: false,
    },
    cited: [],
    shaping: [],
    actions: [],
  }
}

const POST: Record<
  Language,
  { body: string; rationale: string; story: NonNullable<QueueEntry['story']> }
> = {
  en: {
    body: 'Your team doesn’t need another blank board.\n\nWe made 5 project templates from the plans our customers run every week: launch, hiring, sprint, onboarding and quarterly goals.\n\nPick one, rename it, and your Monday is planned.',
    rationale:
      'People searching for project templates read the blog but rarely sign up. This post sends them to the free templates.',
    story: {
      reader: 'A team lead who plans every project from a blank board',
      pain: 'Every Monday I rebuild the same plan from zero.',
      turn: 'A template made from real plans gives them the structure in one click.',
      proof: 'The templates page lists the 5 templates and what each one includes.',
      source: 'acme.example/templates',
      offer: 'Try a free template.',
    },
  },
  'pt-BR': {
    body: 'O seu time não precisa de mais um quadro em branco.\n\nFizemos 5 modelos de projeto a partir dos planos que nossos clientes rodam toda semana: lançamento, contratação, sprint, onboarding e metas do trimestre.\n\nEscolha um, troque o nome, e a sua segunda-feira está planejada.',
    rationale:
      'Quem busca modelos de projeto lê o blog mas quase não se cadastra. Este post leva essas pessoas aos modelos grátis.',
    story: {
      reader: 'Um líder de time que planeja todo projeto a partir de um quadro em branco',
      pain: 'Toda segunda eu monto o mesmo plano do zero.',
      turn: 'Um modelo feito de planos reais entrega a estrutura em um clique.',
      proof: 'A página de modelos lista os 5 modelos e o que cada um traz.',
      source: 'acme.example/modelos',
      offer: 'Experimente um modelo grátis.',
    },
  },
}

/** A post Quill wrote, waiting in the approval queue. */
export function acmeQueueEntry(language: Language): QueueEntry {
  const post = POST[language]
  return {
    projectName: 'Acme',
    story: post.story,
    draft: {
      id: 'acme-draft',
      projectId: PROJECT,
      agent: 'quill',
      channel: 'linkedin',
      title: null,
      body: post.body,
      media: [],
      rationale: post.rationale,
      status: 'draft',
      version: 1,
      scheduledFor: null,
      approvedBy: null,
      skipReason: null,
      publishAttempts: 0,
      externalUrl: null,
      error: null,
      createdAt: minutes(6),
      decidedAt: null,
      publishedAt: null,
    },
  }
}
