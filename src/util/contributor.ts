import type { LoaderFunctionArgs } from 'react-router-dom'

export const kinds = {
  pull: 'Merged pull request',
  review: 'Submitted review',
  issue: 'Opened issue',
  discussion: 'Started discussion',
  answer: 'Accepted answer',
}

export type Contribution = {
  kind: keyof typeof kinds
  date: string
  repo: string
  title: string
  url: string
  release: string | null
}

type CardPull = {
  number: number
  repo: string
  url: string
  title: string
  createdAt: string
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  additions: number
  deletions: number
  changedFiles: number
}

export type CardContributor = {
  login: string
  name: string
  card: {
    pullRequests: number
    additions: number
    deletions: number
    first: string
    latest: string
    repositories: string[]
    packages: { name: string; repo: string; pullRequests: number }[]
    pulls: CardPull[]
  }
}

export type Collection = {
  date: string
  repositories: {
    name: string
    description: string | null
    packages: string[]
  }[]
  people: CardContributor[]
}

export type Profile = CardContributor & {
  avatar: string | null
  events: Contribution[]
}

function append<T>(groups: Map<string, T[]>, key: string, item: T) {
  const group = groups.get(key)
  if (group) group.push(item)
  else groups.set(key, [item])
}

type WeeklyPulls = { count: number; latest: Contribution }
export type ActivityYear = {
  year: number
  end: string
  weeks?: Map<string, WeeklyPulls>
}

function calendarYears(
  byYear: Map<number, Map<string, WeeklyPulls>>,
  today: number,
) {
  const years: ActivityYear[] = []
  if (!byYear.size) return years

  const end = new Date(today).toISOString().slice(0, 10)
  const currentYear = Number(end.slice(0, 4))
  // Use the first year of recorded Compio pull requests for every profile.
  const firstYear = 2023
  for (let year = currentYear; year >= firstYear; year--) {
    years.push({
      year,
      end: year === currentYear ? end : `${year}-12-31`,
      weeks: byYear.get(year),
    })
  }
  return years
}

export function contributorHistory(events: Contribution[], today = Date.now()) {
  const releases = new Map<string, Contribution[]>()
  const unreleased: Contribution[] = []
  const byYear = new Map<number, Map<string, WeeklyPulls>>()
  const threads = new Map<string, Contribution[]>()
  let pullCount = 0

  // Events are newest first. Keep releases from different repositories separate.
  for (const event of events) {
    if (event.kind === 'pull') {
      pullCount++
      if (event.release)
        append(releases, `${event.repo}:${event.release}`, event)
      else unreleased.push(event)
      const date = new Date(event.date)
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
      const year = date.getUTCFullYear()
      const start = date.toISOString().slice(0, 10)
      let weeks = byYear.get(year)
      if (!weeks) {
        weeks = new Map()
        byYear.set(year, weeks)
      }
      const cell = weeks.get(start)
      if (cell) cell.count++
      else weeks.set(start, { count: 1, latest: event })
    } else if (event.kind === 'review' || event.kind === 'issue') {
      // A review URL has the pull request URL followed by a review fragment.
      append(threads, event.url.split('#', 1)[0], event)
    }
  }

  const pullGroups = [...releases.values()]
  if (unreleased.length) pullGroups.unshift(unreleased)
  const activityMonths = new Map<string, Contribution[][]>()
  for (const thread of threads.values()) {
    append(activityMonths, thread[0].date.slice(0, 7), thread)
  }
  return {
    pullCount,
    activityYears: calendarYears(byYear, today),
    pullGroups,
    activityMonths,
  }
}

export function profileDirectory(login: string) {
  return `/contributors/${encodeURIComponent(login.toLowerCase())}`
}

async function loadData<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal })
  if (!response.ok) throw response
  // Development and SPA hosts may return index.html for a missing file.
  if (response.headers.get('content-type')?.includes('text/html')) {
    throw new Response('Contributor data not found', { status: 404 })
  }
  return response.json()
}

export function loadCollection({ request }: LoaderFunctionArgs) {
  return loadData<Collection>('/contributors/collection.json', request.signal)
}

export async function loadProfile({
  params,
  request,
}: LoaderFunctionArgs): Promise<Profile> {
  const { login } = params
  if (!login || !/^[a-z\d][a-z\d_-]*$/i.test(login)) {
    throw new Response('Contributor not found', { status: 404 })
  }
  return loadData<Profile>(
    `${profileDirectory(login)}/profile.json`,
    request.signal,
  )
}
