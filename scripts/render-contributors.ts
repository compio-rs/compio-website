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
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Collection, Profile } from '../src/util/contributor.ts'

const run = promisify(execFile)
type Snapshot = Pick<Collection, 'repositories'> & {
  profiles: Profile[]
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
    '-strip',
    `png:${join(dir, 'avatar.png')}`,
  ])
}

const json = (value: unknown) => `${JSON.stringify(value)}\n`
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

async function render(snapshot: Snapshot, output: string, work: string) {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const fonts = join(root, 'assets', 'fonts')
  const profiles = join(work, 'profiles')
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
        const input = join(profiles, key)
        const dir = join(output, key)
        await mkdir(input)
        await mkdir(dir)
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
        const compile = (fileName: string, args: string[]) =>
          run('typst', [
            'compile',
            '--root',
            work,
            '--font-path',
            fonts,
            '--jobs',
            '1',
            '--input',
            `profile=/profiles/${key}/input.json`,
            '--input',
            'logo=/logo.svg',
            ...args,
            layout,
            join(dir, fileName),
          ])
        await compile('card-{p}.svg', ['--input', 'output=artwork'])
        await rename(join(dir, 'card-1.svg'), join(dir, 'card-front.svg'))
        await rename(join(dir, 'card-2.svg'), join(dir, 'card-back.svg'))
        await compile('card.pdf', ['--input', 'output=pdf'])
        await compile('card.png', ['--pages', '1', '--ppi', '72'])
        events.sort(
          (a, b) =>
            Date.parse(b.date) - Date.parse(a.date) ||
            compare(b.repo, a.repo) ||
            compare(b.url, a.url),
        )
        const record = { ...profile, name }
        await writeFile(join(dir, 'profile.json'), json(record))
        people[index] = { name, login, card }
      }
    },
  )
  for (const result of await Promise.allSettled(workers)) {
    if (result.status === 'rejected') throw result.reason
  }
  await writeFile(
    join(output, 'collection.json'),
    json({ repositories: snapshot.repositories, people }),
  )
}

const [, , source, destination] = process.argv
if (!source || !destination)
  throw new Error(
    'Usage: node scripts/render-contributors.ts <input-json> <output-directory>',
  )

const snapshot: Snapshot = JSON.parse(await readFile(source, 'utf8'))
const output = resolve(destination)
await mkdir(dirname(output), { recursive: true })
await mkdir(output)
const work = await mkdtemp(join(tmpdir(), 'compio-contributors-'))
try {
  await render(snapshot, output, work)
} finally {
  await rm(work, { recursive: true, force: true })
}
