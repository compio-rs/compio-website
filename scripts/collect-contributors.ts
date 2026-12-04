import { execFileSync } from 'node:child_process'
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'

import type {
  Collection,
  Contribution,
  Profile,
} from '../src/util/contributor.ts'

const API = 'https://api.github.com'
const USER = 'login name avatar: avatarUrl(size: 256)'
const AUTHOR = `author { ... on User { ${USER} } }`
const PAGE = 'pageInfo { hasNextPage endCursor }'
const REVIEW = `${AUTHOR} submittedAt url`
const GIT_AUTHOR = `user { ${USER} }`
const EXCLUDE_UPSTREAM = ['--not', '--glob=refs/upstream/*']
// GitHub can return Claude and Copilot as users rather than bots.
const EXCLUDED_LOGINS: Record<string, true> = {
  claude: true,
  copilot: true,
  ghost: true,
}
const token = process.env.GITHUB_TOKEN

type Repository = {
  name: string
  full_name: string
  node_id: string
  clone_url: string
  default_branch: string
  description: string | null
  private: boolean
  disabled: boolean
  fork: boolean
  archived: boolean
  has_discussions: boolean
}
type PackagePaths = Record<string, string[]>
type Catalog = {
  repositories: Record<string, PackagePaths>
  migrations: Record<string, [repo: string, name: string]>
  imported_history: Record<string, string>
}
type Connection<T> = {
  nodes: T[]
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
}
type User = { login: string; name: string | null; avatar: string }
// GitHub returns an empty object when the author is not a User.
type Actor = User | { login?: undefined } | null
type Topic = { author: Actor; createdAt: string; title: string; url: string }
type Discussion = Topic &
  (
    | { answer: null }
    | { answer: { author: Actor; url: string }; answerChosenAt: string }
  )
type Review = { author: Actor; submittedAt: string | null; url: string }
type CommitAuthor = { user: User | null }
type PullMember = {
  commit: { id: string; oid: string; authors: Connection<CommitAuthor> }
}
type PullRef = { id: string; createdAt: string; url: string }
type Pull = PullRef &
  Topic & {
    mergedAt: string | null
    additions: number
    deletions: number
    mergeCommit: { oid: string } | null
    commits: Connection<PullMember>
    reviews: Connection<Review>
  }
type PullDetail = Profile['card']['pulls'][number]
type PullDetailNode = Omit<PullDetail, 'repo'> & {
  id: string
  repository: { nameWithOwner: string }
}
type Credit = {
  repo: string
  date: string
  additions: number
  deletions: number
}
type PackageCredit = { repo: string; name: string; pulls: Set<string> }
type Person = {
  login: string
  name: string
  avatar: string
  events: Map<string, Contribution>
  credits: Map<string, Credit>
  packages: Map<string, PackageCredit>
  pulls?: [first: PullRef, latest: PullRef]
}
type Profiles = Map<string, Person>
type Git = (args: string[], input?: string) => Buffer
type PathPrefix = [name: string, prefix: Buffer]

async function requestJson<T>(
  url: string,
  timeout: number,
  init?: RequestInit,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeout),
    })
    if (response.ok) return (await response.json()) as T
    if (attempt === 2 || ![502, 503, 504].includes(response.status))
      throw new Error(`${url}: HTTP ${response.status} ${response.statusText}`)
    await response.body?.cancel()
    await delay(1000 * 2 ** attempt)
  }
}

async function graphql<T>(query: string, variables: object): Promise<T> {
  const result = await requestJson<{ data: T; errors?: unknown[] }>(
    `${API}/graphql`,
    90_000,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'compio-contributor-profiles',
      },
      body: JSON.stringify({ query, variables }),
    },
  )
  // Do not publish partial data from a successful HTTP response.
  if (result.errors?.length)
    throw new Error(`GitHub GraphQL: ${JSON.stringify(result.errors)}`)
  return result.data
}

function pageFields(fields: string): string {
  return `{ ${PAGE} nodes { ${fields} } }`
}

async function* nodes<T>(
  nodeId: string,
  nodeType: string,
  field: string,
  fields: string,
  page?: Connection<T>,
): AsyncGenerator<T> {
  // Pull requests include nested commits and reviews, so keep their pages smaller.
  const pageSize = field === 'pullRequests' ? 20 : 50
  let query: string | undefined
  let seen: Set<string> | undefined
  let after: string | null = null
  while (true) {
    if (!page) {
      query ??= `query($id: ID!, $after: String) {
        node(id: $id) { ... on ${nodeType} {
          page: ${field}(first: ${pageSize}, after: $after) ${pageFields(fields)}
        } }
      }`
      page = (
        await graphql<{ node: { page: Connection<T> } }>(query, {
          id: nodeId,
          after,
        })
      ).node.page
    }
    yield* page.nodes
    if (!page.pageInfo.hasNextPage) return
    after = page.pageInfo.endCursor
    if (!after || seen?.has(after))
      throw new Error(`Incomplete ${nodeType}.${field} pagination`)
    seen ??= new Set()
    seen.add(after)
    page = undefined
  }
}

async function* repositories(
  included: ReadonlySet<string>,
): AsyncGenerator<Repository> {
  // An installation token can hide repositories. Discover them without a token.
  for (let page = 1; ; page++) {
    const url = `${API}/orgs/compio-rs/repos?type=public&sort=full_name&per_page=100&page=${page}`
    const repos = await requestJson<Repository[]>(url, 60_000)
    for (const repo of repos) {
      if (
        !repo.private &&
        !repo.disabled &&
        (included.has(repo.name) || (!repo.fork && !repo.archived))
      ) {
        yield repo
      }
    }
    if (repos.length < 100) return
  }
}

function packageHistory(
  git: Git,
  branch: string,
  whole: ReadonlySet<string>,
  prefixes: PathPrefix[],
) {
  const history = new Map<string, ReadonlySet<string>>()
  if (!whole.size && !prefixes.length) return history
  const ref = `refs/heads/${branch}`
  const refs = git(['for-each-ref', '--format=%(refname)', ref])
    .toString()
    .split('\n')
  if (!refs.includes(ref)) return history
  if (!prefixes.length) {
    for (const oid of git(['rev-list', ref, ...EXCLUDE_UPSTREAM])
      .toString()
      .split('\n')) {
      if (oid) history.set(oid, whole)
    }
    return history
  }

  const data = git([
    'log',
    '--format=%x00%H',
    '--name-only',
    '-z',
    '--no-renames',
    '--diff-merges=off',
    ref,
    ...EXCLUDE_UPSTREAM,
    '--',
  ])
  // Each commit starts with a NUL and its hash. Git puts one LF before its paths.
  let offset = 1
  while (offset < data.length) {
    const oidEnd = data.indexOf(0, offset)
    const oid = data.toString('ascii', offset, oidEnd)
    offset = oidEnd + 1
    if (data[offset] === 10) offset++
    let names: Set<string> | undefined
    while (offset < data.length && data[offset] !== 0) {
      const end = data.indexOf(0, offset)
      for (const [name, prefix] of prefixes) {
        const prefixEnd = offset + prefix.length
        if (
          (prefixEnd === end || (prefixEnd < end && data[prefixEnd] === 47)) &&
          !(names ?? whole).has(name) &&
          data.compare(prefix, 0, prefix.length, offset, prefixEnd) === 0
        ) {
          names ??= new Set(whole)
          names.add(name)
        }
      }
      offset = end + 1
    }
    history.set(oid, names ?? whole)
    offset++
  }
  return history
}

function releaseLabels(git: Git) {
  const tags = git([
    'for-each-ref',
    '--sort=refname',
    '--sort=creatordate',
    '--format=%(refname:lstrip=2) %(objecttype) %(objectname) %(*objecttype) %(*objectname)',
    'refs/tags',
  ]).toString()
  const releases: [tag: string, oid: string][] = []
  for (const line of tags.split('\n')) {
    const [tag, kind, oid, peeledKind, peeledOid] = line.split(/\s+/)
    if (kind === 'commit') releases.push([tag, oid])
    else if (peeledKind === 'commit') releases.push([tag, peeledOid])
  }
  const labels = new Map<string, string>()
  if (!releases.length) return labels
  const history = git(
    ['rev-list', '--parents', '--branches', ...EXCLUDE_UPSTREAM, '--stdin'],
    releases.map(([, oid]) => `${oid}\n`).join(''),
  ).toString()
  const parents = new Map<string, string[]>()
  for (const line of history.split('\n')) {
    if (!line) continue
    const [oid, ...ancestors] = line.split(' ')
    parents.set(oid, ancestors)
  }
  // Use the first tag by creator date that contains the commit.
  for (const [tag, oid] of releases) {
    const pending = [oid]
    for (
      let current = pending.pop();
      current !== undefined;
      current = pending.pop()
    ) {
      const ancestors = parents.get(current)
      if (!ancestors || labels.has(current)) continue
      labels.set(current, tag)
      pending.push(...ancestors)
    }
  }
  return labels
}

async function commitHistory(
  repo: Repository,
  packages: PackagePaths,
  importedTip: string | undefined,
) {
  const whole = new Set<string>()
  const prefixes: PathPrefix[] = []
  for (const [name, paths] of Object.entries(packages)) {
    for (const path of paths) {
      if (path === '.') whole.add(name)
      else prefixes.push([name, Buffer.from(path)])
    }
  }
  const directory = await mkdtemp(join(tmpdir(), 'compio-contributors-'))
  try {
    const git: Git = (args, input) =>
      execFileSync('git', ['-C', directory, ...args], {
        input,
        maxBuffer: Infinity,
        stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'inherit'],
      })
    git(['init', '--quiet', '--bare'])
    git([
      'fetch',
      '--quiet',
      prefixes.length ? '--filter=blob:none' : '--filter=tree:0',
      repo.clone_url,
      '+refs/heads/*:refs/heads/*',
      '+refs/tags/*:refs/tags/*',
    ])
    if (repo.fork) {
      const upstream = await requestJson<{ source: { clone_url: string } }>(
        `${API}/repos/${repo.full_name}`,
        60_000,
      )
      git([
        'fetch',
        '--quiet',
        '--no-tags',
        '--filter=tree:0',
        upstream.source.clone_url,
        '+refs/heads/*:refs/upstream/heads/*',
        '+refs/tags/*:refs/upstream/tags/*',
      ])
    }
    if (importedTip) git(['update-ref', 'refs/upstream/imported', importedTip])
    return {
      labels: releaseLabels(git),
      membership: packageHistory(git, repo.default_branch, whole, prefixes),
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function personFor(profiles: Profiles, actor: Actor): Person | undefined {
  if (!actor?.login) return
  const { login, name, avatar } = actor
  const key = login.toLowerCase()
  if (key.endsWith('[bot]') || Object.hasOwn(EXCLUDED_LOGINS, key)) return
  let person = profiles.get(key)
  if (!person) {
    person = {
      login,
      name: name || login,
      avatar,
      events: new Map(),
      credits: new Map(),
      packages: new Map(),
    }
    profiles.set(key, person)
  }
  return person
}

function utcDate(date: string): string {
  const second = new Date(date).toISOString().slice(0, 19)
  // Use six digits for nonzero fractions. JavaScript retains only milliseconds.
  const fraction = date.match(/\.(\d{1,6})/)?.[1].padEnd(6, '0')
  return fraction && fraction !== '000000'
    ? `${second}.${fraction}Z`
    : `${second}Z`
}

function record(
  profiles: Profiles,
  repo: string,
  actor: Actor,
  kind: Contribution['kind'],
  date: string,
  title: string,
  url: string,
  release: string | null = null,
) {
  const person = personFor(profiles, actor)
  person?.events.set(`${kind}:${url}`, {
    kind,
    date: utcDate(date),
    repo,
    title,
    url,
    release,
  })
}

function comparePulls(a: PullRef, b: PullRef): number {
  return (
    compare(a.createdAt, b.createdAt) ||
    compare(a.url, b.url) ||
    compare(a.id, b.id)
  )
}

function recordPull(person: Person, pull: PullRef) {
  const bounds = person.pulls
  if (!bounds) {
    person.pulls = [pull, pull]
  } else {
    if (comparePulls(pull, bounds[0]) < 0) bounds[0] = pull
    if (comparePulls(pull, bounds[1]) > 0) bounds[1] = pull
  }
}

async function pullDetails(people: Person[]): Promise<Map<string, PullDetail>> {
  const ids = new Set<string>()
  for (const person of people) {
    if (!person.pulls)
      throw new Error(`Missing pull requests for ${person.login}`)
    for (const pull of person.pulls) ids.add(pull.id)
  }
  const ordered = [...ids].sort()
  const details = new Map<string, PullDetail>()
  const query = `query($ids: [ID!]!) {
    nodes(ids: $ids) { ... on PullRequest {
      id number title url createdAt state additions deletions changedFiles
      repository { nameWithOwner }
    } }
  }`
  for (let start = 0; start < ordered.length; start += 25) {
    const result = await graphql<{ nodes: PullDetailNode[] }>(query, {
      ids: ordered.slice(start, start + 25),
    })
    for (const { id, repository, ...pull } of result.nodes) {
      details.set(id, { ...pull, repo: repository.nameWithOwner })
    }
  }
  return details
}

async function collectRepo(
  repo: Repository,
  profiles: Profiles,
  target: string,
  packages: PackagePaths,
  importedTip: string | undefined,
) {
  const { node_id: repoId, full_name: name } = repo
  console.error(`Collecting ${name}`)
  const { labels, membership } = await commitHistory(
    repo,
    packages,
    importedTip,
  )
  const memberFields = `commit { id oid authors(first: 5) ${pageFields(GIT_AUTHOR)} }`
  const pulls = `id ${AUTHOR} createdAt mergedAt title url additions deletions mergeCommit { oid }
    commits(first: 10) ${pageFields(memberFields)}
    reviews(first: 20) ${pageFields(REVIEW)}`
  for await (const pull of nodes<Pull>(
    repoId,
    'Repository',
    'pullRequests',
    pulls,
  )) {
    const { id, createdAt, url } = pull
    const reference = { id, createdAt, url }
    const author = personFor(profiles, pull.author)
    if (author) recordPull(author, reference)
    let release: string | null = null
    if (pull.mergedAt) {
      const merge = pull.mergeCommit
      if (merge) release = labels.get(merge.oid) ?? null
      const names = new Set(merge ? membership.get(merge.oid) : undefined)
      const contributors = new Map<string, User>()
      if (pull.author?.login) contributors.set(pull.author.login, pull.author)
      for await (const { commit } of nodes(
        id,
        'PullRequest',
        'commits',
        memberFields,
        pull.commits,
      )) {
        const packages = membership.get(commit.oid)
        if (packages) for (const name of packages) names.add(name)
        for await (const { user } of nodes(
          commit.id,
          'Commit',
          'authors',
          GIT_AUTHOR,
          commit.authors,
        )) {
          if (user) contributors.set(user.login, user)
        }
      }
      const date = utcDate(pull.mergedAt)
      const event: Contribution = {
        kind: 'pull',
        date,
        repo: name,
        title: pull.title,
        url,
        release,
      }
      const eventKey = `pull:${url}`
      const credit = {
        repo: target,
        date,
        additions: pull.additions,
        deletions: pull.deletions,
      }
      for (const actor of contributors.values()) {
        const person = personFor(profiles, actor)
        if (!person) continue
        person.events.set(eventKey, event)
        if (person !== author) recordPull(person, reference)
        person.credits.set(id, credit)
        for (const name of names) {
          const key = `${target}/${name}`
          let entry = person.packages.get(key)
          if (!entry) {
            entry = { name, repo: target, pulls: new Set() }
            person.packages.set(key, entry)
          }
          entry.pulls.add(id)
        }
      }
    }
    for await (const review of nodes(
      id,
      'PullRequest',
      'reviews',
      REVIEW,
      pull.reviews,
    )) {
      if (review.submittedAt) {
        record(
          profiles,
          name,
          review.author,
          'review',
          review.submittedAt,
          pull.title,
          review.url,
          release,
        )
      }
    }
  }
  const topic = `${AUTHOR} title url createdAt`
  for await (const issue of nodes<Topic>(
    repoId,
    'Repository',
    'issues',
    topic,
  )) {
    record(
      profiles,
      name,
      issue.author,
      'issue',
      issue.createdAt,
      issue.title,
      issue.url,
    )
  }
  if (repo.has_discussions) {
    const fields = `${topic} answerChosenAt answer { ${AUTHOR} url }`
    for await (const thread of nodes<Discussion>(
      repoId,
      'Repository',
      'discussions',
      fields,
    )) {
      record(
        profiles,
        name,
        thread.author,
        'discussion',
        thread.createdAt,
        thread.title,
        thread.url,
      )
      if (thread.answer) {
        record(
          profiles,
          name,
          thread.answer.author,
          'answer',
          thread.answerChosenAt,
          thread.title,
          thread.answer.url,
        )
      }
    }
  }
}

function profileRecord(
  person: Person,
  details: ReadonlyMap<string, PullDetail>,
) {
  const events = [...person.events.values()].sort(
    (a, b) => compare(b.date, a.date) || compare(b.url, a.url),
  )
  const repos = new Set<string>()
  let first = '',
    latest = '',
    additions = 0,
    deletions = 0
  for (const credit of person.credits.values()) {
    if (!first || credit.date < first) first = credit.date
    if (credit.date > latest) latest = credit.date
    additions += credit.additions
    deletions += credit.deletions
    repos.add(credit.repo)
  }
  const packages = Array.from(
    person.packages.values(),
    ({ name, repo, pulls }) => ({ name, repo, pullRequests: pulls.size }),
  )
  packages.sort(
    (a, b) => b.pullRequests - a.pullRequests || compare(a.name, b.name),
  )
  if (!person.pulls)
    throw new Error(`Missing pull requests for ${person.login}`)
  const [firstPull, latestPull] = person.pulls
  const pulls = []
  for (const id of firstPull.id === latestPull.id
    ? [latestPull.id]
    : [latestPull.id, firstPull.id]) {
    const detail = details.get(id)
    if (!detail) throw new Error(`Missing pull request details for ${id}`)
    pulls.push(detail)
  }
  const { login, name, avatar } = person
  return {
    login,
    name,
    avatar,
    events,
    card: {
      first,
      latest,
      pullRequests: person.credits.size,
      additions,
      deletions,
      repositories: [...repos].sort(),
      packages,
      pulls,
    },
  }
}

async function main(output: string) {
  const catalog: Catalog = JSON.parse(
    await readFile(
      new URL('./contributor-packages.json', import.meta.url),
      'utf8',
    ),
  )
  const {
    repositories: active,
    migrations,
    imported_history: imported,
  } = catalog
  const profiles: Profiles = new Map()
  const repos = new Map<string, Repository>()
  const included = new Set([...Object.keys(active), ...Object.keys(migrations)])
  for await (const repo of repositories(included)) {
    const { name } = repo
    repos.set(name, repo)
    const migration = Object.hasOwn(migrations, name)
      ? migrations[name]
      : undefined
    const target = migration ? migration[0] : name
    const packages = migration
      ? { [migration[1]]: ['.'] }
      : Object.hasOwn(active, name)
        ? active[name]
        : {}
    await collectRepo(
      repo,
      profiles,
      target,
      packages,
      Object.hasOwn(imported, name) ? imported[name] : undefined,
    )
  }
  const people = [...profiles.values()]
    .filter(person => person.credits.size > 0)
    .sort((a, b) => compare(a.login.toLowerCase(), b.login.toLowerCase()))
  const details = await pullDetails(people)
  const snapshot: Pick<Collection, 'date' | 'repositories'> & {
    profiles: Profile[]
  } = {
    date: new Date().toISOString().slice(0, 10),
    repositories: Object.entries(active).map(([name, packages]) => {
      const repo = repos.get(name)
      if (!repo) throw new Error(`Missing repository ${name}`)
      return {
        name,
        description: repo.description,
        packages: Object.keys(packages),
      }
    }),
    profiles: people.map(person => profileRecord(person, details)),
  }

  // Write on the same filesystem so that a failed write cannot replace the snapshot.
  const parent = dirname(output)
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, '.contributors-'))
  try {
    const path = join(directory, 'contributors.json')
    await writeFile(path, `${JSON.stringify(snapshot)}\n`, 'utf8')
    await rename(path, output)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

const usage = 'Usage: node scripts/collect-contributors.ts <output-json>'
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { help: { type: 'boolean', short: 'h' } },
})
if (values.help) {
  console.log(usage)
} else if (positionals.length !== 1) {
  console.error(usage)
  process.exitCode = 2
} else if (!token) {
  console.error('GITHUB_TOKEN is required')
  process.exitCode = 1
} else {
  await main(positionals[0])
}
