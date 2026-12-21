import { Icon } from '@iconify/react'
import cx from 'classix'
import { motion } from 'framer-motion'
import { useState } from 'react'
import { Link, useLoaderData } from 'react-router-dom'
import Container from '@/components/base/container'
import DocumentHead from '@/components/base/document-head'
import ContributorCard from '@/components/contributors/card'
import FadeIn from '@/components/motion/fade-in'
import { type Collection, profileDirectory } from '@/util/contributor'
import { focusRing } from '@/util/focus-ring'
import { useReducedMotion } from '@/util/motion'
import { fadeInOnView, showImmediately } from '@/util/motion/fade'
import size from '../../../contributors/card-size.json'

const collator = new Intl.Collator('en', { sensitivity: 'base' })
const { width: cardWidth, ratioWidth, ratioHeight } = size
const cardHeight = Math.round((cardWidth * ratioHeight) / ratioWidth)

export { loadCollection as loader } from '@/util/contributor'

const heading =
  'text-[clamp(1.85rem,3.2vw,2.6rem)] font-medium leading-tight tracking-tight'
const filter =
  'flex min-h-12 w-full items-center rounded-md border border-neutral-200 bg-neutral-50 dark:border-night-border dark:bg-night-panel'

export default function Contributors() {
  const enter = useReducedMotion() ? showImmediately : fadeInOnView
  const { people, repositories } = useLoaderData() as Collection
  const [query, setQuery] = useState('')
  const [repo, setRepo] = useState('')
  const [pkg, setPkg] = useState('')
  const [sort, setSort] = useState('pulls')
  const [selected, setSelected] = useState(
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
    .sort((a, b) => {
      let order = 0
      if (sort === 'pulls') order = b.card.pullRequests - a.card.pullRequests
      else if (sort === 'first')
        order = a.card.first.localeCompare(b.card.first)
      else if (sort === 'recent')
        order = b.card.latest.localeCompare(a.card.latest)
      return (
        order ||
        collator.compare(a.name, b.name) ||
        collator.compare(a.login, b.login)
      )
    })

  const selectedIndex = matches.indexOf(selected)
  const pickCount = matches.length - (selectedIndex < 0 ? 0 : 1)

  function pickCard() {
    const index = Math.floor(Math.random() * pickCount)
    const next =
      selectedIndex >= 0 && index >= selectedIndex ? index + 1 : index
    setSelected(matches[next])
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
              behind{' '}
              <span className='block text-blue-700 dark:text-blue-300'>
                Compio
              </span>
            </h1>
            <dl className='my-6 flex flex-wrap gap-x-6 gap-y-4 text-xs text-neutral-600 dark:text-night-muted lg:my-9 lg:gap-x-9 [&_dd]:font-heading [&_dd]:text-[1.75rem] [&_dd]:font-medium [&_dd]:leading-tight [&_dd]:tracking-tight [&_dd]:text-neutral-800 dark:[&_dd]:text-night-primary [&>div]:flex [&>div]:flex-col-reverse'>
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
                onPick={pickCard}
                pickDisabled={pickCount === 0}
                person={selected}
                clickToJump
              />
            </FadeIn.Item>
          ) : (
            <p className='dark:text-night-secondary'>
              No contributor cards in this collection.
            </p>
          )}
        </FadeIn.Container>
      </section>
      <motion.section
        {...enter}
        className='border-t border-neutral-200 pt-10 dark:border-night-border lg:pt-14'
        id='contributor-list'
        aria-labelledby='contributors-title'
      >
        <header className='mb-7'>
          <h2 id='contributors-title' className={heading}>
            Contributors
          </h2>
        </header>
        <div className='grid grid-cols-2 gap-3 text-sm md:grid-cols-[minmax(0,4.5fr)_minmax(0,1.25fr)_minmax(0,1.45fr)]'>
          <label className='relative col-span-2 md:col-span-1'>
            <span className='sr-only'>Search contributors</span>
            <Icon
              icon='solar:magnifer-linear'
              className='pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-neutral-600 dark:text-night-muted'
              aria-hidden='true'
            />
            <input
              className={cx(
                filter,
                'min-w-0 pl-11 pr-4 text-neutral-800 placeholder:text-neutral-600 dark:text-night-primary dark:placeholder:text-night-muted',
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
        <div className='mb-4 mt-3 flex items-center justify-between gap-2 text-xs text-neutral-600 dark:text-night-secondary'>
          <output className='dark:text-night-muted'>
            {matches.length}
            {matches.length === 1 ? ' contributor' : ' contributors'}
          </output>
          <label>
            Sort by{' '}
            <select
              className={cx(
                'min-h-9 rounded-md bg-transparent pl-3 text-neutral-800 dark:border dark:border-night-border dark:bg-night-panel dark:text-night-primary',
                focusRing,
              )}
              value={sort}
              onChange={event => setSort(event.target.value)}
            >
              <option value='pulls'>Pull requests</option>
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
                      'relative overflow-hidden rounded-lg border border-neutral-200 bg-neutral-100 bg-contributor-card shadow-sm dark:border-night-border',
                      'motion-safe:transition-transform motion-safe:duration-[380ms] motion-safe:ease-[cubic-bezier(.22,1.65,.45,1)] motion-safe:group-hover:[transform:translateY(-3px)_rotate(-3deg)]',
                    )}
                  >
                    <img
                      src={`${profileDirectory(person.login)}/card-front.svg`}
                      className='block h-auto w-full'
                      width={cardWidth}
                      height={cardHeight}
                      alt=''
                      loading='lazy'
                    />
                    {person === selected && (
                      <span className='absolute right-2 top-2 rounded bg-blue-100 px-2 py-1 font-mono text-[.62rem] font-medium uppercase leading-tight text-neutral-800 dark:bg-blue-900 dark:text-blue-200'>
                        On display
                      </span>
                    )}
                  </div>
                  <strong className='mt-2 block break-words font-medium'>
                    {person.name}
                  </strong>
                  <span className='flex flex-wrap justify-between gap-x-2 text-xs text-neutral-600 [overflow-wrap:anywhere] dark:text-night-muted'>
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
          <p className='py-10 text-neutral-600 dark:text-night-secondary'>
            No contributors match these filters.
          </p>
        )}
      </motion.section>
    </Container>
  )
}
