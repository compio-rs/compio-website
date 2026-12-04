import { Icon } from '@iconify/react'
import cx from 'classix'
import { Link, NavLink, useLocation } from 'react-router-dom'
import logo from '@/../assets/colored-with-text.svg'
import { focusRing } from '@/util/focus-ring'
import ThemeToggle from './theme-toggle'

const active = ({ isActive }: { isActive: boolean }) =>
  cx(isActive && '!text-blue-900 dark:!text-blue-300', 'sm:mr-4')

const iconAction = cx(
  'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-xl transition-colors sm:size-7',
  'hover:bg-neutral-100 dark:hover:bg-night-inset',
  focusRing,
)

export default function Nav() {
  const { pathname } = useLocation()

  return (
    <nav
      aria-label='Primary navigation'
      className={cx(
        'px-3 py-3 max-[360px]:px-2 sm:px-8 sm:py-4 sticky top-0 z-30 backdrop-blur-xl',
        pathname === '/' ? 'bg-home-surface/80' : 'bg-white/80',
        'border-b border-neutral-200/70 dark:bg-night-page/85 dark:border-night-border',
      )}
    >
      <div className='flex w-full max-w-screen-2xl flex-wrap items-center justify-between gap-x-2 gap-y-2 mx-auto sm:gap-x-3'>
        <Link to='/' aria-label='Compio home' className='shrink-0'>
          <img
            src={logo}
            alt='Compio'
            className='w-16 max-[360px]:w-14 sm:w-28'
          />
        </Link>
        <div
          className={cx(
            'flex flex-wrap items-center gap-1 text-sm font-semibold text-neutral-600 sm:gap-4 sm:text-base dark:text-night-secondary',
            '*:transition-colors hover:*:text-neutral-900 dark:hover:*:text-night-primary',
          )}
        >
          <NavLink to='/docs' className={active}>
            Docs
          </NavLink>
          <NavLink to='/contributors' className={active}>
            Contributors
          </NavLink>

          <div className='flex shrink-0 items-center sm:gap-2'>
            <ThemeToggle className={iconAction} />
            <Link
              to='https://github.com/compio-rs/compio'
              aria-label='Compio on GitHub'
              className={iconAction}
            >
              <Icon icon='mdi:github' aria-hidden='true' />
            </Link>
            <Link
              to='https://crates.io/crates/compio'
              aria-label='Compio on crates.io'
              className={iconAction}
            >
              <Icon icon='simple-icons:rust' aria-hidden='true' />
            </Link>
            <Link
              to='https://t.me/compio_rs'
              aria-label='Compio on Telegram'
              className={iconAction}
            >
              <Icon icon='mdi:telegram' aria-hidden='true' />
            </Link>
          </div>
        </div>
      </div>
    </nav>
  )
}
