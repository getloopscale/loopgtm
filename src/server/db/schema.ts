import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

/** A site LoopGTM works on. A workspace holds several; every other table hangs from one. */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    /** The site's origin with a trailing slash, for example `https://www.getloopscale.com/`. */
    siteUrl: text('site_url').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('projects_site_url_idx').on(t.siteUrl)],
)

export type Heading = { level: number; text: string }

/** One page of a project's sitemap, as the last crawl that reached it saw it. */
export const pages = pgTable(
  'pages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    /** The HTTP status of the last fetch, or null when the fetch itself failed. */
    status: integer('status'),
    title: text('title'),
    description: text('description'),
    headings: jsonb('headings')
      .$type<Heading[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    text: text('text').notNull().default(''),
    /** Why the last fetch failed, when it did. */
    error: text('error'),
    /** A hash of status, title, description, headings and text: equal hashes mean nothing changed. */
    contentHash: text('content_hash').notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastCrawledAt: timestamp('last_crawled_at', { withTimezone: true }).notNull().defaultNow(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('pages_project_url_idx').on(t.projectId, t.url)],
)

/** One crawl of a project, with what it found. */
export const crawlRuns = pgTable(
  'crawl_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** `running`, `done` or `failed`. */
    state: text('state').notNull().default('running'),
    error: text('error'),
    pagesFound: integer('pages_found').notNull().default(0),
    pagesNew: integer('pages_new').notNull().default(0),
    pagesChanged: integer('pages_changed').notNull().default(0),
    pagesUnchanged: integer('pages_unchanged').notNull().default(0),
    pagesFailed: integer('pages_failed').notNull().default(0),
  },
  (t) => [index('crawl_runs_project_idx').on(t.projectId, t.startedAt)],
)
