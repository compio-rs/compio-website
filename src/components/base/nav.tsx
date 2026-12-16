import { Icon } from '@iconify/react'
import cx from 'classix'
import { useEffect, useId, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useMediaQuery } from 'usehooks-ts'
import logo from '@/../assets/colored-with-text.svg'
import { focusRing } from '@/util/focus-ring'
import ThemeToggle from './theme-toggle'

const active = ({ isActive }: { isActive: boolean }) =>
  cx(
    'sm:mr-4',
    'max-sm:-mx-3 max-sm:flex max-sm:min-h-16 max-sm:shrink-0 max-sm:items-center max-sm:rounded-md max-sm:px-3 max-sm:hover:bg-neutral-100 dark:max-sm:hover:bg-night-inset',
    isActive && '!text-blue-900 dark:!text-blue-300',
    focusRing,
  )

const iconAction = cx(
  'inline-flex size-11 shrink-0 items-center justify-center rounded-md text-xl motion-safe:transition-colors sm:size-7',
  'hover:bg-neutral-100 dark:hover:bg-night-inset',
  focusRing,
)
const inertPanel = { inert: '' }

export default function Nav() {
  const location = useLocation()
  const isHome = location.pathname === '/'
  const [open, setOpen] = useState(false)
  const isDesktop = useMediaQuery('(min-width: 640px)')
  const linksId = useId()
  const navigation = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  useEffect(() => setOpen(false), [location])

  useEffect(() => {
    if (!open) return

    function dismissOutside(event: Event) {
      if (
        event.target instanceof Node &&
        !navigation.current?.contains(event.target)
      )
        setOpen(false)
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setOpen(false)
      if (navigation.current?.contains(document.activeElement))
        toggle.current?.focus()
    }

    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('focusin', dismissOutside)
    document.addEventListener('keydown', dismissOnEscape)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('focusin', dismissOutside)
      document.removeEventListener('keydown', dismissOnEscape)
    }
  }, [open])

  return (
    <nav
      ref={navigation}
      aria-label='Primary navigation'
      className={cx(
        'sticky top-0 z-30 h-[var(--site-nav-height)] px-5 backdrop-blur-xl sm:px-8',
        isHome ? 'bg-home-surface/80' : 'bg-white/80',
        'border-b border-neutral-200/70 dark:bg-night-page/85 dark:border-night-border',
      )}
    >
      <div className='mx-auto flex h-full w-full max-w-screen-2xl items-center justify-between gap-x-2 sm:gap-x-3'>
        <Link to='/' aria-label='Compio home' className='shrink-0'>
          <img src={logo} alt='Compio' className='w-24 sm:w-28' />
        </Link>
        <div className='flex items-center gap-1 text-neutral-600 sm:hidden dark:text-night-secondary'>
          {!isDesktop && <ThemeToggle className={iconAction} />}
          <button
            ref={toggle}
            type='button'
            aria-controls={linksId}
            aria-expanded={open}
            aria-label={open ? 'Close navigation' : 'Open navigation'}
            className={iconAction}
            onClick={() => setOpen(value => !value)}
          >
            <svg aria-hidden='true' viewBox='0 0 24 24' className='size-5'>
              <path
                d={open ? 'M6 6l12 12M18 6 6 18' : 'M4 6h16M4 12h16M4 18h16'}
                fill='none'
                stroke='currentColor'
                strokeWidth='2'
                strokeLinecap='round'
              />
            </svg>
          </button>
        </div>
        <div
          id={linksId}
          {...(open || isDesktop ? undefined : inertPanel)}
          className={cx(
            'flex flex-col text-lg font-semibold text-neutral-600 dark:text-night-secondary',
            'motion-safe:max-sm:transition-[clip-path,opacity,visibility] motion-safe:max-sm:duration-200 motion-safe:max-sm:ease-out',
            open
              ? 'max-sm:visible max-sm:[clip-path:inset(0)] max-sm:opacity-100'
              : 'max-sm:invisible max-sm:pointer-events-none max-sm:[clip-path:inset(0_0_100%_0)] max-sm:opacity-0',
            'max-sm:absolute max-sm:inset-x-0 max-sm:top-full max-sm:h-[calc(100dvh-100%)] max-sm:overflow-y-auto max-sm:overscroll-y-contain max-sm:px-5 max-sm:pb-4 max-sm:pt-5',
            'max-sm:border-t max-sm:border-neutral-200/70 max-sm:text-neutral-900 dark:max-sm:border-night-border dark:max-sm:bg-night-page dark:max-sm:text-night-primary',
            isHome ? 'max-sm:bg-home-surface' : 'max-sm:bg-white',
            'sm:flex-row sm:items-center sm:gap-4 sm:text-base',
            'motion-safe:*:transition-colors hover:*:text-neutral-900 dark:hover:*:text-night-primary',
          )}
        >
          <NavLink to='/tutorial' className={active}>
            Tutorial
          </NavLink>
          <NavLink to='/reference' className={active}>
            Reference
          </NavLink>
          <NavLink to='/contributors' className={active}>
            Contributors
          </NavLink>

          <div className='flex shrink-0 items-center gap-2 max-sm:mt-auto max-sm:justify-center max-sm:gap-3 max-sm:border-t max-sm:border-neutral-200 max-sm:pt-3 dark:max-sm:border-night-border'>
            {isDesktop && <ThemeToggle className={iconAction} />}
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
