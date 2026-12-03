import { execFile } from 'node:child_process'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import {
  appShell,
  siteImage,
  socialMetadata,
} from '../src/build/social-metadata.ts'
import type { Collection, Profile } from '../src/util/contributor.ts'
import size from './contributor-card-size.json' with { type: 'json' }

const run = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const { width, thumbnailWidth, ratioWidth, ratioHeight } = size
const height = Math.round((width * ratioHeight) / ratioWidth)
const number = new Intl.NumberFormat('en')
type Snapshot = Pick<Collection, 'date' | 'repositories'> & {
  profiles: Profile[]
}

function profileMetadata(site: string, { name, login, card }: Profile) {
  const url = `${site}/contributors/${login.toLowerCase()}/`
  return socialMetadata({
    url,
    type: 'profile',
    title: `${name} (@${login}) · Compio contributor`,
    description: `${name} has contributed code to Compio since ${card.first.slice(0, 10)}. Explore their contribution history.`,
    image: {
      url: `${url}card.png`,
      alt: `Compio contributor card for ${name}, @${login}. ${number.format(card.pullRequests)} merged pull requests.`,
      width,
      height,
    },
  })
}

async function prepareAvatar(address: string, dir: string) {
  const url = new URL(address)
  if (
    url.origin !== 'https://avatars.githubusercontent.com' ||
    url.username ||
    url.password
  ) {
    throw new Error('Expected an HTTPS GitHub avatar URL')
  }
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok)
    throw new Error(`Avatar download failed: ${response.status} ${url}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const header = bytes.toString('ascii', 0, 12)
  const format = bytes
    .subarray(0, 8)
    .equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    ? 'png'
    : bytes[0] === 0xff && bytes[1] === 0xd8
      ? 'jpeg'
      : header.startsWith('GIF87a') || header.startsWith('GIF89a')
        ? 'gif'
        : header.startsWith('RIFF') && header.endsWith('WEBP')
          ? 'webp'
          : undefined
  if (!format) throw new Error(`Unsupported avatar format: ${url}`)
  const raw = join(dir, 'avatar-source')
  await writeFile(raw, bytes)
  await run('convert', [
    `${format}:${raw}[0]`,
    '-resize',
    '96x96^',
    '-gravity',
    'center',
    '-extent',
    '96x96',
    `png:${join(dir, 'avatar.png')}`,
  ])
}

const json = (value: unknown) => `${JSON.stringify(value)}\n`
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

async function render(
  snapshot: Snapshot,
  work: string,
  output: string,
  site: string,
  shell?: ReturnType<typeof appShell>,
) {
  const fonts = join(root, 'assets', 'fonts')
  const profiles = join(work, 'profiles')
  await mkdir(output)
  await mkdir(profiles)
  await copyFile(
    join(root, 'assets', 'colored-with-text.svg'),
    join(work, 'logo.svg'),
  )
  const layout = join(work, 'card.typ')
  await copyFile(join(root, 'scripts', 'contributor-card.typ'), layout)
  await copyFile(
    join(root, 'scripts', 'contributor-card-size.json'),
    join(work, 'contributor-card-size.json'),
  )

  const seen = new Set<string>()
  for (const { login } of snapshot.profiles) {
    const key = login.toLowerCase()
    if (!/^[a-z\d][a-z\d_-]*$/i.test(login) || seen.has(key))
      throw new Error(`Invalid or duplicate contributor login: ${login}`)
    seen.add(key)
  }
  const contributorNumbers = new Map(
    snapshot.profiles
      .slice()
      .sort(
        (a, b) =>
          Date.parse(a.card.first) - Date.parse(b.card.first) ||
          compare(a.login.toLowerCase(), b.login.toLowerCase()),
      )
      .map(({ login }, index) => [login, index + 1]),
  )
  const people: Collection['people'] = []
  let next = 0
  const workers = Array.from(
    { length: Math.min(4, snapshot.profiles.length) },
    async () => {
      while (next < snapshot.profiles.length) {
        const index = next++
        const profile = snapshot.profiles[index]
        const { login, card, avatar, events } = profile
        const name =
          (profile.name || login).trim().replace(/\s+/g, ' ') || login
        const key = login.toLowerCase()
        const folder = join(output, key)
        const input = join(profiles, key)
        await mkdir(folder)
        await mkdir(input)
        if (avatar) await prepareAvatar(avatar, input)
        await writeFile(
          join(input, 'input.json'),
          json({
            name,
            login,
            contributorNumber: contributorNumbers.get(login),
            card,
            avatar: avatar ? `/profiles/${key}/avatar.png` : null,
          }),
        )
        await run('typst', [
          'compile',
          '--root',
          work,
          '--font-path',
          fonts,
          '--ppi',
          '72',
          '--jobs',
          '1',
          '--input',
          `profile=/profiles/${key}/input.json`,
          '--input',
          'logo=/logo.svg',
          '--input',
          'matte-artwork=true',
          layout,
          join(input, 'card-{p}.png'),
        ])
        const front = join(folder, 'card.png')
        await rename(join(input, 'card-1.png'), front)
        await rename(join(input, 'card-2.png'), join(folder, 'card-back.png'))
        await rename(
          join(input, 'card-3.png'),
          join(folder, 'card-artwork.png'),
        )
        await rename(
          join(input, 'card-4.png'),
          join(folder, 'card-back-artwork.png'),
        )
        await run('convert', [
          front,
          '-resize',
          String(thumbnailWidth),
          '-quality',
          '88',
          join(folder, 'card-thumb.webp'),
        ])
        events.sort(
          (a, b) =>
            Date.parse(b.date) - Date.parse(a.date) ||
            compare(b.repo, a.repo) ||
            compare(b.url, a.url),
        )
        const record = { ...profile, name }
        await writeFile(join(folder, 'profile.json'), json(record))
        if (shell)
          await writeFile(
            join(folder, 'index.html'),
            shell(profileMetadata(site, record)),
          )
        people[index] = { name, login, card }
      }
    },
  )
  for (const result of await Promise.allSettled(workers)) {
    if (result.status === 'rejected') throw result.reason
  }
  const collection: Collection = {
    date: snapshot.date,
    repositories: snapshot.repositories,
    people,
  }
  await writeFile(join(output, 'collection.json'), json(collection))
  if (shell) {
    const featured = people.reduce<Collection['people'][number] | undefined>(
      (best, person) =>
        !best || person.card.pullRequests > best.card.pullRequests
          ? person
          : best,
      undefined,
    )
    await writeFile(
      join(output, 'index.html'),
      shell(
        socialMetadata({
          url: `${site}/contributors/`,
          title: 'Contributors | Compio',
          description: 'Meet the people who build the Compio ecosystem.',
          image: featured
            ? {
                url: `${site}/contributors/${featured.login.toLowerCase()}/card.png`,
                alt: `Compio contributor card for ${featured.name}`,
                width,
                height,
              }
            : siteImage(site),
        }),
      ),
    )
  }
}

const {
  positionals: [input, destination, site, ...extra],
  values: { template },
} = parseArgs({
  allowPositionals: true,
  options: { template: { type: 'string' } },
})
if (!input || !destination || !site || extra.length) {
  throw new Error(
    'Usage: node scripts/render-contributors.ts <snapshot> <output-directory> <site-url> [--template <index.html>]',
  )
}
const url = new URL(site)
if (
  !['http:', 'https:'].includes(url.protocol) ||
  url.search ||
  url.hash ||
  url.username ||
  url.password
) {
  throw new Error(
    'Expected an absolute HTTP(S) site URL with no credentials, query, or fragment',
  )
}
const output = resolve(destination)
const snapshot: Snapshot = JSON.parse(await readFile(input, 'utf8'))
const shell = template ? appShell(await readFile(template, 'utf8')) : undefined
await mkdir(dirname(output), { recursive: true })
const work = await mkdtemp(join(dirname(output), `.${basename(output)}-`))
try {
  const rendered = join(work, 'rendered')
  await render(snapshot, work, rendered, url.href.replace(/\/+$/, ''), shell)
  const backup = join(work, 'previous')
  const hadPrevious = await rename(output, backup).then(
    () => true,
    error => {
      if (error.code === 'ENOENT') return false
      throw error
    },
  )
  try {
    await rename(rendered, output)
  } catch (error) {
    if (hadPrevious) await rename(backup, output)
    throw error
  }
} finally {
  await rm(work, { recursive: true, force: true })
}
