import { Icon } from '@iconify/react'
import cx from 'classix'
import { Link } from 'react-router-dom'
import { flatten, type Section } from '@/util/section'

export default function ContentFooter({
  path,
  summary,
}: {
  path: string
  summary: Section[]
}) {
  const all = flatten(summary).filter(([, p]) => p)
  const index = all.findIndex(([, p]) => p === path)
  const prev = index <= 0 ? null : all[index - 1]
  const next = index === -1 || index === all.length - 1 ? null : all[index + 1]

  return (
    <footer
      className={cx(
        'flex max-sm:flex-col justify-between gap-4 mt-24',
        '*:flex *:flex-1 *:items-center *:gap-2 *:px-4 sm:*:px-8 *:py-4 *:rounded',
        'motion-safe:*:transition-colors *:border-neutral-200 hover:*:border-blue-900 hover:*:text-blue-950',
        '*:text-neutral-600',
        'dark:*:border-night-border dark:*:text-night-secondary',
        'dark:hover:*:border-blue-400 dark:hover:*:text-blue-300',
      )}
    >
      {prev ? (
        <Link to={prev[1] as string} className='border'>
          <Icon icon='formkit:arrowleft' fontSize={10} />
          {prev[0]}
        </Link>
      ) : (
        <div />
      )}
      {next ? (
        <Link to={next[1] as string} className='flex-row-reverse border'>
          <Icon icon='formkit:arrowright' fontSize={10} />
          {next[0]}
        </Link>
      ) : (
        <div />
      )}
    </footer>
  )
}
