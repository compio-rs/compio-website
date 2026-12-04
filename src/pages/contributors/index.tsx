import { Icon } from '@iconify/react'
import cx from 'classix'
import { motion, useReducedMotion } from 'framer-motion'
import { useState } from 'react'
import { Link, useLoaderData, useNavigate } from 'react-router-dom'
import Container from '@/components/base/container'
import DocumentHead from '@/components/base/document-head'
import ContributorCard from '@/components/contributors/card'
import FadeIn from '@/components/motion/fade-in'
import { type Collection, profileDirectory } from '@/util/contributor'
import { focusRing } from '@/util/focus-ring'
import { fadeInOnView } from '@/util/motion/fade'
import size from '../../../scripts/contributor-card-size.json'

const collator = new Intl.Collator('en', { sensitivity: 'base' })
const { thumbnailWidth, ratioWidth, ratioHeight } = size
const thumbnailHeight = Math.round((thumbnailWidth * ratioHeight) / ratioWidth)

export { loadCollection as loader } from '@/util/contributor'

const heading =
  'text-[clamp(1.85rem,3.2vw,2.6rem)] font-medium leading-tight tracking-tight'
const sectionHeader = 'mb-7 flex flex-wrap items-end justify-between gap-4'
const button = cx(
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-4 py-2 text-sm font-medium',
  'enabled:hover:border-neutral-300 enabled:hover:bg-neutral-100 disabled:opacity-50',
  focusRing,
)
const filter =
  'flex min-h-12 w-full items-center rounded-md border border-neutral-200 bg-neutral-50'

export default function Contributors() {
  const enter = useReducedMotion() ? undefined : fadeInOnView
  const { people, repositories } = useLoaderData() as Collection
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [repo, setRepo] = useState('')
  const [pkg, setPkg] = useState('')
  const [sort, setSort] = useState('first')
  const [selected] = useState(
    () => people[Math.floor(Math.random() * people.length)],
  )
  const packages = repositories.flatMap(repository => repository.packages)
  const repoNames = [
    ...new Set([
      ...repositories.map(repository => repository.name),
      ...people.flatMap(person => person.card.repositories),
    ]),
  ]
  const filterPackages = repo
    ? (repositories.find(repository => repository.name === repo)?.packages ??
      [])
    : packages
  const search = query.trim().toLowerCase()
  const matches = people
    .filter(
      person =>
        (!repo || person.card.repositories.includes(repo)) &&
        (!pkg || person.card.packages.some(p => p.name === pkg)) &&
        (!search ||
          `${person.name} @${person.login}`.toLowerCase().includes(search) ||
          person.card.packages.some(p =>
            p.name.toLowerCase().includes(search),
          )),
    )
    .sort(
      (a, b) =>
        (sort === 'first'
          ? a.card.first.localeCompare(b.card.first)
          : sort === 'recent'
            ? b.card.latest.localeCompare(a.card.latest)
            : Number(b === selected) - Number(a === selected)) ||
        collator.compare(a.name, b.name) ||
        collator.compare(a.login, b.login),
    )

  function pickCard() {
    const alternatives = matches.filter(person => person !== selected)
    const choices = alternatives.length ? alternatives : matches
    const person = choices[Math.floor(Math.random() * choices.length)]
    if (person) navigate(profileDirectory(person.login))
  }

  return (
    <Container className='lg:px-[clamp(3rem,6vw,6rem)]'>
      <DocumentHead
        title='Contributors'
        description='Meet the people who build Compio.'
      />
      <section aria-labelledby='collection-title'>
        <FadeIn.Container className='grid items-center gap-8 py-12 md:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)] md:py-[clamp(4rem,8vw,8rem)] lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-[clamp(2rem,5vw,5.75rem)]'>
          <FadeIn.Item>
            <h1
              id='collection-title'
              className='mb-6 mt-5 text-[clamp(40px,4.25vw,58px)] font-medium leading-[1.11] tracking-[-.055em] md:max-w-[11ch] 2xl:text-[64px]'
            >
              The people
              <br />
              behind <span className='block text-blue-700'>Compio</span>
            </h1>
            <dl className='my-6 flex flex-wrap gap-x-6 gap-y-4 text-xs text-neutral-600 lg:my-9 lg:gap-x-9 [&_dd]:font-heading [&_dd]:text-[1.75rem] [&_dd]:font-medium [&_dd]:leading-tight [&_dd]:tracking-tight [&_dd]:text-neutral-800 [&>div]:flex [&>div]:flex-col-reverse'>
              <div>
                <dt>contributors</dt>
                <dd>{people.length}</dd>
              </div>
              <div>
                <dt>active packages</dt>
                <dd>{packages.length}</dd>
              </div>
              <div>
                <dt>repositories</dt>
                <dd>{repositories.length}</dd>
              </div>
            </dl>
          </FadeIn.Item>
          {selected ? (
            <FadeIn.Item
              id='featured-card'
              className='min-w-0 scroll-mt-[5.25rem]'
            >
              <ContributorCard
                key={selected.login}
                person={selected}
                clickToJump
              />
            </FadeIn.Item>
          ) : (
            <p>No contributor cards in this collection.</p>
          )}
        </FadeIn.Container>
      </section>
      <motion.section
        {...enter}
        className='border-t border-neutral-200 pt-10 lg:pt-14'
        id='contributor-list'
        aria-labelledby='contributors-title'
      >
        <header className={sectionHeader}>
          <h2 id='contributors-title' className={heading}>
            Contributors
          </h2>
          <button
            className={button}
            type='button'
            disabled={!matches.length}
            onClick={pickCard}
          >
            <Icon icon='solar:shuffle-linear' aria-hidden='true' /> Pick a card
          </button>
        </header>
        <div className='grid grid-cols-2 gap-3 text-sm md:grid-cols-[minmax(0,4.5fr)_minmax(0,1.25fr)_minmax(0,1.45fr)]'>
          <label
            className={cx(
              filter,
              'col-span-2 gap-3 pl-4 text-neutral-600 md:col-span-1',
            )}
          >
            <span className='sr-only'>Search contributors</span>
            <Icon
              icon='solar:magnifer-linear'
              className='shrink-0'
              aria-hidden='true'
            />
            <input
              className={cx(
                'min-h-12 min-w-0 flex-1 rounded-md bg-transparent pr-4 text-neutral-800 placeholder:text-neutral-600',
                focusRing,
              )}
              type='search'
              placeholder='Name, handle, or package'
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
          </label>
          <label>
            <span className='sr-only'>Filter by repository</span>
            <select
              className={cx(filter, 'px-3', focusRing)}
              value={repo}
              onChange={event => {
                setRepo(event.target.value)
                setPkg('')
              }}
            >
              <option value=''>All repositories</option>
              {repoNames.map(name => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            <span className='sr-only'>Filter by package</span>
            <select
              className={cx(filter, 'px-3', focusRing)}
              value={pkg}
              onChange={event => setPkg(event.target.value)}
            >
              <option value=''>All packages</option>
              {filterPackages.map(name => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        </div>
        <div className='mb-4 mt-3 flex items-center justify-between gap-2 text-xs text-neutral-600'>
          <output>
            {matches.length}
            {matches.length === 1 ? ' contributor' : ' contributors'}
          </output>
          <label>
            Sort by{' '}
            <select
              className={cx(
                'min-h-9 rounded-md bg-transparent pl-3 text-neutral-800',
                focusRing,
              )}
              value={sort}
              onChange={event => setSort(event.target.value)}
            >
              <option value='name'>Name</option>
              <option value='first'>First contribution</option>
              <option value='recent'>Recent activity</option>
            </select>
          </label>
        </div>
        {matches.length ? (
          <ul className='grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-3 md:gap-x-4 lg:grid-cols-4'>
            {matches.map(person => (
              <li key={person.login}>
                <Link
                  className={cx('group block rounded-lg', focusRing)}
                  to={profileDirectory(person.login)}
                  data-featured={person === selected}
                >
                  <div
                    className={cx(
                      'relative overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50 shadow-sm',
                      'motion-safe:transition-transform motion-safe:duration-[380ms] motion-safe:ease-[cubic-bezier(.22,1.65,.45,1)] motion-safe:group-hover:[transform:translateY(-3px)_rotate(-3deg)]',
                    )}
                  >
                    <img
                      src={`${profileDirectory(person.login)}/card-thumb.webp`}
                      className='block h-auto w-full'
                      width={thumbnailWidth}
                      height={thumbnailHeight}
                      alt=''
                      loading='lazy'
                    />
                    {person === selected && (
                      <span className='absolute right-2 top-2 rounded bg-blue-100 px-2 py-1 font-mono text-[.62rem] font-medium uppercase leading-tight text-neutral-800'>
                        On display
                      </span>
                    )}
                  </div>
                  <strong className='mt-2 block break-words font-medium'>
                    {person.name}
                  </strong>
                  <span className='flex flex-wrap justify-between gap-x-2 text-xs text-neutral-600 [overflow-wrap:anywhere]'>
                    <span>@{person.login}</span>
                    <span>
                      {person.card.packages.length}{' '}
                      {person.card.packages.length === 1
                        ? 'package'
                        : 'packages'}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className='py-10 text-neutral-600'>
            No contributors match these filters.
          </p>
        )}
      </motion.section>
    </Container>
  )
}
