import cx from 'classix'
import {
  type MotionStyle,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'framer-motion'
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useLoaderData } from 'react-router-dom'
import { useMediaQuery } from 'usehooks-ts'
import BackToTop from '@/components/base/back-to-top'
import DocumentHead from '@/components/base/document-head'
import ContributorCard from '@/components/contributors/card'
import FadeIn from '@/components/motion/fade-in'
import {
  type ActivityYear,
  type Contribution,
  contributorHistory,
  kinds,
  type Profile,
} from '@/util/contributor'
import { focusRing } from '@/util/focus-ring'
import { fadeInOnView } from '@/util/motion/fade'

export { loadProfile as loader } from '@/util/contributor'

const linkStyle = cx(
  'rounded-sm underline decoration-neutral-400 underline-offset-4 hover:decoration-current dark:text-blue-300 dark:decoration-blue-300/60 dark:hover:decoration-current',
  focusRing,
)
const headingStyle = 'mb-3 text-2xl font-bold tracking-tight sm:text-3xl'
const months = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

function renderTitle({ kind, title }: Contribution) {
  if ((kind !== 'pull' && kind !== 'review') || !title.includes('`'))
    return title
  const parts: ReactNode[] = []
  let start = 0
  // Skip escaped backticks and unmatched runs. A code span needs two runs of equal length.
  for (const match of title.matchAll(
    /\\[\\`]|(`+)(?!`)(.+?)(?<!`)\1(?!`)|`+/g,
  )) {
    const [span, ticks, content] = match
    if (!ticks) continue
    const code =
      content.startsWith(' ') && content.endsWith(' ') && /[^ ]/.test(content)
        ? content.slice(1, -1)
        : content
    parts.push(
      title.slice(start, match.index),
      <code
        key={match.index}
        className='whitespace-break-spaces rounded border border-neutral-200 bg-neutral-100 px-1 font-mono text-[0.9em] dark:border-night-border dark:bg-night-inset'
      >
        {code}
      </code>,
    )
    start = match.index + span.length
  }
  if (!parts.length) return title
  parts.push(title.slice(start))
  return parts
}

const activityLevels = [
  'bg-neutral-100 dark:bg-night-inset',
  'bg-blue-100 dark:bg-blue-900',
  'bg-blue-400 dark:bg-blue-700',
  'bg-blue-700 dark:bg-blue-500',
  'bg-blue-950 dark:bg-blue-300',
]
const tileStyle =
  'block size-[var(--week-size,12px)] rounded-sm border border-neutral-400/30 dark:border-night-border'
const activityDate = new Intl.DateTimeFormat('en', {
  dateStyle: 'medium',
  timeZone: 'UTC',
})

function pullId({ repo, url }: Contribution) {
  return `pr-${repo.replace('/', '-')}-${url.slice(url.lastIndexOf('/') + 1)}`
}

const upcomingTile = cx(
  tileStyle,
  'border-neutral-200 bg-[repeating-linear-gradient(135deg,transparent_0_2px,theme(colors.neutral.200)_2px_3px)]',
  'dark:bg-[repeating-linear-gradient(135deg,transparent_0_2px,theme(colors.night.border)_2px_3px)]',
)

function activityYear({ year, end, weeks }: ActivityYear) {
  const date = new Date(Date.UTC(year, 0, 1))
  date.setUTCDate(1 + ((8 - date.getUTCDay()) % 7))
  const columns = months.map(() => [] as ReactNode[])
  for (
    ;
    date.getUTCFullYear() === year;
    date.setUTCDate(date.getUTCDate() + 7)
  ) {
    const start = date.toISOString().slice(0, 10)
    const column = columns[date.getUTCMonth()]
    if (start > end) {
      column.push(
        <li key={start} className={upcomingTile} aria-hidden='true' />,
      )
      continue
    }
    const pulls = weeks?.get(start)
    const count = pulls?.count ?? 0
    const label = `${count} merged pull request${count === 1 ? '' : 's'} in the week of ${activityDate.format(date)}`
    const color =
      activityLevels[count ? 1 + Math.min(3, Math.floor(Math.log2(count))) : 0]
    column.push(
      <li key={start} aria-hidden={!pulls || undefined}>
        {pulls ? (
          <a
            href={`#${pullId(pulls.latest)}`}
            title={label}
            aria-label={label}
            className={cx(
              tileStyle,
              color,
              'hover:border-neutral-600 dark:hover:border-night-primary',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500',
              'dark:focus-visible:ring-0 dark:focus-visible:outline dark:focus-visible:outline-1 dark:focus-visible:outline-offset-1 dark:focus-visible:outline-blue-200',
            )}
          >
            <span className='sr-only'>{label}</span>
          </a>
        ) : (
          <span title={label} className={cx(tileStyle, color)} />
        )}
      </li>,
    )
  }

  return (
    <div key={year}>
      <h3 className='mb-2 text-sm font-semibold'>{year}</h3>
      <div className='grid grid-cols-[repeat(12,var(--week-size))] gap-[3px]'>
        {columns.map((tiles, index) => (
          <div key={months[index]}>
            <div
              aria-hidden='true'
              className='mb-1 h-4 whitespace-nowrap text-xs text-neutral-600 dark:text-night-muted'
            >
              {index % 3 === 0 ? months[index].slice(0, 3) : null}
            </div>
            <ol
              aria-label={`${months[index]} ${year}`}
              className='grid gap-[3px]'
            >
              {tiles}
            </ol>
          </div>
        ))}
      </div>
    </div>
  )
}

function ActivityWall({ years }: { years: ActivityYear[] }) {
  return (
    <figure className='py-4'>
      <div className='overflow-x-auto [container-type:inline-size]'>
        <div
          className='flex w-max gap-4 pt-1 pb-4 [--week-size:clamp(8px,calc((100cqw_+_16px)/var(--year-count)/12_-_49px/12),12px)]'
          style={{ '--year-count': years.length } as CSSProperties}
        >
          {years.slice().reverse().map(activityYear)}
        </div>
      </div>
      <div className='mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-600 dark:text-night-muted'>
        <span>Weeks start Monday</span>
        <div className='flex flex-wrap items-center gap-1'>
          Less
          {activityLevels.map(color => (
            <span
              key={color}
              aria-hidden='true'
              className={cx(tileStyle, color)}
            />
          ))}
          More
          <span aria-hidden='true' className={cx(upcomingTile, 'ml-3')} />
          Upcoming
        </div>
      </div>
    </figure>
  )
}

const timelineStyle =
  'mt-4 overflow-hidden rounded-lg border border-neutral-200 dark:border-night-border'
const tagStyle = 'mr-2 font-mono text-xs text-neutral-600 dark:text-night-muted'

function TimelineGroup({
  label,
  children,
}: {
  label: ReactNode
  children: ReactNode
}) {
  return (
    <li className='grid border-neutral-200 dark:border-night-border [&+li]:border-t sm:grid-cols-[9rem_minmax(0,1fr)]'>
      <h3 className='bg-neutral-50 px-3 py-2 font-mono text-sm font-semibold dark:bg-night-panel dark:text-night-secondary sm:border-r sm:border-neutral-200 sm:dark:border-night-border'>
        {label}
      </h3>
      <ol className='min-w-0 px-3 py-1'>{children}</ol>
    </li>
  )
}

function TimelineRow({
  event,
  reviews,
  id,
}: {
  event: Contribution
  reviews?: Contribution[]
  id?: string
}) {
  const source = event.url.split('#', 1)[0]
  const number = source.slice(source.lastIndexOf('/') + 1)
  const repeated = reviews && reviews.length > 1
  const title = (
    <>
      {event.kind === 'review' && (
        <span className={tagStyle}>
          {repeated ? `${reviews.length} reviews` : 'Review'}
        </span>
      )}
      {event.kind === 'issue' && <span className={tagStyle}>Issue </span>}
      {(event.kind !== 'pull' || !event.release) && (
        <a
          href={`https://github.com/${event.repo}`}
          className={cx(
            tagStyle,
            'hover:underline focus-visible:underline dark:hover:text-blue-300',
          )}
        >
          {event.repo.replace(/^compio-rs\//, '')}
        </a>
      )}
      <a
        href={event.url}
        className='underline-offset-2 hover:underline focus-visible:underline dark:text-blue-300'
      >
        {renderTitle(event)}
      </a>
      {event.kind === 'review' && event.release && (
        <span className='ml-2 font-mono text-xs text-neutral-600 dark:text-night-muted'>
          {' '}
          {event.release}
        </span>
      )}
    </>
  )
  return (
    <li
      id={id}
      tabIndex={id ? -1 : undefined}
      className='grid scroll-mt-20 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2 py-1 text-sm leading-5'
    >
      {repeated ? (
        <details>
          <summary className={cx('w-fit cursor-pointer rounded-sm', focusRing)}>
            {title}
          </summary>
          <ul className='mt-1 border-l border-neutral-200 pl-4 text-xs leading-6 dark:border-night-border'>
            {reviews.map(review => (
              <li key={review.url}>
                <a href={review.url} className={linkStyle}>
                  <time dateTime={review.date}>
                    {review.date.slice(0, 16).replace('T', ' ')} UTC
                  </time>
                </a>
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <span className={cx('w-fit rounded-sm', focusRing)}>{title}</span>
      )}
      <a
        href={source}
        title={`${kinds[event.kind]}: ${event.date.slice(0, 10)}`}
        aria-label={`${event.repo} ${event.kind === 'issue' ? 'issue' : 'pull request'} ${number}`}
        className={cx(
          'rounded-sm font-mono text-xs text-neutral-600 hover:underline dark:text-night-muted dark:hover:text-blue-400 dark:focus-visible:text-blue-400',
          focusRing,
        )}
      >
        #{number}
      </a>
    </li>
  )
}

export default function ContributorProfile() {
  const person = useLoaderData() as Profile
  const { login, name, events, card } = person
  const { pullCount, activityYears, pullGroups, activityMonths } = useMemo(
    () => contributorHistory(events),
    [events],
  )
  const activitySection = useRef<HTMLElement>(null)
  const packagesSection = useRef<HTMLElement>(null)
  const changelog = useRef<HTMLElement>(null)
  const wide = useMediaQuery('(min-width: 1280px)')
  const { scrollY } = useScroll()
  const [revealFace, setRevealFace] = useState<'front' | 'back'>()
  useEffect(() => {
    if (!wide) {
      setRevealFace(undefined)
      return
    }
    const atReadingLine = (section: HTMLElement | null) => {
      if (!section) return false
      const { top, bottom } = section.getBoundingClientRect()
      const readingLine = 120
      return top <= readingLine && bottom > readingLine
    }
    const update = () => {
      setRevealFace(
        atReadingLine(changelog.current)
          ? 'back'
          : atReadingLine(activitySection.current) ||
              atReadingLine(packagesSection.current)
            ? 'front'
            : undefined,
      )
    }
    update()
    const unsubscribe = scrollY.on('change', update)
    window.addEventListener('resize', update)
    return () => {
      unsubscribe()
      window.removeEventListener('resize', update)
    }
  }, [scrollY, wide])
  const reduceMotion = useReducedMotion()
  const enter = reduceMotion ? undefined : fadeInOnView
  const dock = useTransform(scrollY, value =>
    reduceMotion ? Number(value >= 144) : Math.min(1, Math.max(0, value / 360)),
  )
  const promptOpacity = useTransform(scrollY, value =>
    reduceMotion
      ? Number(value <= 0)
      : Math.max(0, 1 - Math.max(0, value) / 64),
  )
  const promptVisibility = useTransform(promptOpacity, value =>
    value > 0 ? 'visible' : 'hidden',
  )
  const since = card.first.slice(0, 10)
  return (
    <div className='[--profile-inset:clamp(2rem,6vw,8rem)] px-[var(--profile-inset)] pt-4 pb-48'>
      <BackToTop />
      <motion.button
        type='button'
        style={{ opacity: promptOpacity, visibility: promptVisibility }}
        onClick={() => {
          activitySection.current?.focus({ preventScroll: true })
          activitySection.current?.scrollIntoView({
            behavior: reduceMotion ? 'instant' : 'smooth',
          })
        }}
        className={cx(
          'fixed inset-x-0 bottom-5 z-20 mx-auto hidden w-fit rounded-full border border-neutral-200 bg-white/95 px-4 py-2 text-sm text-neutral-700 shadow-sm hover:bg-neutral-100 dark:border-night-border dark:bg-night-panel/95 dark:text-night-primary dark:hover:bg-night-inset xl:block',
          focusRing,
        )}
      >
        Scroll down to see more{' '}
        <span aria-hidden='true' className='ml-1'>
          ↓
        </span>
      </motion.button>
      <article className='mx-auto max-w-[56rem] space-y-12 pt-8 [overflow-wrap:anywhere] xl:grid xl:[--profile-gap:clamp(4rem,5vw,8rem)] xl:[--profile-max:calc(86rem_+_var(--profile-gap))] xl:max-w-[var(--profile-max)] xl:grid-cols-[min(32vw,30rem,max(14rem,calc(100%_-_var(--profile-gap)_-_50rem)))_minmax(0,1fr)] xl:gap-x-[var(--profile-gap)] xl:space-y-0'>
        <DocumentHead
          title={`${name} (@${login}) · Contributor`}
          description={`${name} has been contributing to Compio since ${since}. Explore their contribution history.`}
        />
        <div className='pointer-events-none xl:sticky xl:top-20 xl:z-10 xl:self-start xl:[container-type:inline-size]'>
          <motion.div
            style={{ '--dock': dock } as MotionStyle}
            className={cx(
              'xl:w-[var(--hero-width)] xl:[--card-actions-gap:clamp(1rem,calc(100svh_-_39rem),5rem)]',
              'xl:[--hero-width:max(112cqw,clamp(24rem,calc(160svh_-_32rem),44rem))] xl:[--profile-width:min(calc(100vw_-_2*var(--profile-inset)),var(--profile-max))]',
              'xl:[--shrink:calc((var(--hero-width)_-_100cqw)*var(--dock))]',
              'xl:[--card-scale:calc(1_-_(1_-_tan(atan2(100cqw,var(--hero-width))))*var(--dock))]',
              'xl:[--card-actions-offset:translate(calc(var(--shrink)*-.5),calc(var(--shrink)*-.625))]',
              'xl:[--hero-drop:calc(2.25rem*(1_-_var(--dock)))]',
              'xl:[transform:translate(calc((var(--profile-width)_-_var(--hero-width))*(1_-_var(--dock))/2),calc(max(-1rem,50svh_-_5rem_-_50%_+_var(--shrink)*.3125)_-_var(--hero-drop)))]',
            )}
          >
            <FadeIn.Container className='space-y-8'>
              <FadeIn.Item>
                <header>
                  <h1 className='mt-2 text-4xl font-medium tracking-tight sm:text-6xl xl:text-4xl'>
                    {name}
                  </h1>
                  <a
                    className={cx(
                      linkStyle,
                      'pointer-events-auto mt-2 inline-block font-mono text-xl',
                    )}
                    href={`https://github.com/${encodeURIComponent(login)}`}
                  >
                    @{login}
                  </a>
                </header>
              </FadeIn.Item>
              <FadeIn.Item>
                <ContributorCard
                  key={login}
                  person={person}
                  revealFace={revealFace}
                />
              </FadeIn.Item>
            </FadeIn.Container>
          </motion.div>
        </div>
        <div className='min-w-0 space-y-12 xl:pt-[calc(100svh+4rem)]'>
          {pullCount > 0 && (
            <motion.section
              {...enter}
              ref={activitySection}
              id='weekly-activity'
              tabIndex={-1}
              className='scroll-mt-20'
            >
              <h2 className={headingStyle}>Activity</h2>
              <ActivityWall years={activityYears} />
            </motion.section>
          )}
          {!!card.packages.length && (
            <motion.section
              {...enter}
              ref={packagesSection}
              id='package-credits'
              className='scroll-mt-20'
            >
              <h2 className={headingStyle}>Package credits</h2>
              <table className='w-full text-left text-sm'>
                <thead className='border-b border-neutral-300 dark:border-night-border'>
                  <tr>
                    <th scope='col' className='pb-2'>
                      Package
                    </th>
                    <th scope='col' className='pb-2'>
                      Repository
                    </th>
                    <th scope='col' className='pb-2 text-right'>
                      Pull requests
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {card.packages.map(({ name, repo, pullRequests }) => (
                    <tr
                      className='border-b border-neutral-200 dark:border-night-border'
                      key={`${repo}/${name}`}
                    >
                      <th scope='row' className='py-1.5 pr-2 font-medium'>
                        <span className='dark:rounded dark:border dark:border-night-border dark:bg-night-inset dark:px-1'>
                          {name}
                        </span>
                      </th>
                      <td className='pr-2 text-neutral-600 dark:text-night-secondary'>
                        {repo}
                      </td>
                      <td className='text-right tabular-nums text-blue-700 dark:text-night-muted'>
                        {pullRequests}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </motion.section>
          )}
          <motion.section
            {...enter}
            ref={changelog}
            id='changelog'
            className='scroll-mt-20'
          >
            <h2 className={headingStyle}>Changelog</h2>
            {pullCount ? (
              <ol className={timelineStyle}>
                {pullGroups.map(entries => {
                  const { release, repo, url } = entries[0]
                  const label = release ? (
                    <>
                      <a
                        className={cx(
                          'rounded-sm hover:underline dark:text-blue-300',
                          focusRing,
                        )}
                        href={`https://github.com/${repo}/releases/tag/${encodeURIComponent(release)}`}
                      >
                        {release}
                      </a>
                      <span className='block text-xs font-normal text-neutral-600 dark:text-night-muted'>
                        {repo.replace(/^compio-rs\//, '')}
                      </span>
                    </>
                  ) : (
                    'Unreleased'
                  )
                  return (
                    <TimelineGroup key={url} label={label}>
                      {entries.map(event => (
                        <TimelineRow
                          key={event.url}
                          event={event}
                          id={pullId(event)}
                        />
                      ))}
                    </TimelineGroup>
                  )
                })}
              </ol>
            ) : (
              <p className='dark:text-night-secondary'>
                No merged pull requests.
              </p>
            )}
          </motion.section>
          <motion.section {...enter} id='activity' className='scroll-mt-20'>
            <h2 className={headingStyle}>Reviews and issues</h2>
            {activityMonths.size ? (
              <ol className={timelineStyle}>
                {Array.from(activityMonths, ([month, threads]) => (
                  <TimelineGroup
                    key={month}
                    label={`${months[Number(month.slice(5)) - 1].slice(0, 3)} ${month.slice(0, 4)}`}
                  >
                    {threads.map(thread => (
                      <TimelineRow
                        key={thread[0].url}
                        event={thread[0]}
                        reviews={thread}
                      />
                    ))}
                  </TimelineGroup>
                ))}
              </ol>
            ) : (
              <p className='dark:text-night-secondary'>No reviews or issues.</p>
            )}
          </motion.section>
        </div>
      </article>
    </div>
  )
}
