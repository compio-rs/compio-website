import { Icon } from '@iconify/react'
import cx from 'classix'
import { Link, NavLink } from 'react-router-dom'
import logo from '@/../assets/colored-with-text.svg'

const active = ({ isActive }: { isActive: boolean }) =>
  cx(isActive && '!text-blue-900', 'sm:mr-4')

export default function Nav() {
  return (
    <nav
      aria-label='Primary navigation'
      className={cx(
        'px-3 py-3 sm:px-8 sm:py-4 sticky top-0 z-30 backdrop-blur-xl',
        'bg-white/80 border-b border-neutral-200/70',
      )}
    >
      <div className='flex w-full max-w-screen-2xl flex-wrap items-center justify-between gap-x-3 gap-y-2 mx-auto'>
        <Link to='/' aria-label='Compio home' className='shrink-0'>
          <img src={logo} alt='Compio' className='w-16 sm:w-28' />
        </Link>
        <div
          className={cx(
            'flex flex-wrap items-center gap-2 text-sm font-semibold text-neutral-600 sm:gap-4 sm:text-base',
            '*:transition-colors hover:*:text-neutral-900',
          )}
        >
          <NavLink to='/docs' className={active}>
            Docs
          </NavLink>
          <NavLink to='/contributors' className={active}>
            Contributors
          </NavLink>
          <Link
            to='https://github.com/compio-rs/compio'
            aria-label='Compio on GitHub'
          >
            <Icon icon='mdi:github' className='text-xl' />
          </Link>
          <Link
            to='https://crates.io/crates/compio'
            aria-label='Compio on crates.io'
          >
            <Icon icon='simple-icons:rust' className='text-xl' />
          </Link>
          <Link to='https://t.me/compio_rs' aria-label='Compio on Telegram'>
            <Icon icon='mdi:telegram' className='text-xl' />
          </Link>
        </div>
      </div>
    </nav>
  )
}
