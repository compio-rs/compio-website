import { Icon } from '@iconify/react'
import cx from 'classix'
import { Link } from 'react-router-dom'

const crates = [
  'compio',
  'compio-buf',
  'compio-dispatcher',
  'compio-driver',
  'compio-fs',
  'compio-io',
  'compio-log',
  'compio-macros',
  'compio-net',
  'compio-process',
  'compio-quic',
  'compio-runtime',
  'compio-signal',
  'compio-tls',
  'see',
  'synchrony',
  'thin-cell',
  'winio',
  'cyper',
  'cyper-core',
  'cyper-axum',
]

function FindLink({
  icon,
  to,
  text,
}: {
  icon: string
  to: string
  text: string
}) {
  return (
    <Link
      className='flex items-center gap-2 text-normal relative hover:text-white dark:hover:text-night-primary'
      to={to}
    >
      <Icon className='text-xl relative bottom-[1px]' icon={icon} />
      {text}
    </Link>
  )
}

export default function Footer() {
  const currentYear = new Date().getFullYear()
  return (
    <footer
      className={cx(
        'w-full bg-neutral-800 text-zinc-400 text-sm p-8',
        'dark:border-t dark:border-night-border dark:bg-night-panel dark:text-night-secondary',
        '*:container *:mx-auto *:sm:px-4 *:md:px-16',
      )}
    >
      <div
        className={cx(
          'flex flex-col gap-4',
          '[&_h2]:text-zinc-100 [&_h2]:font-normal [&_h2]:text-base [&_h2]:mb-2',
          'dark:[&_h2]:text-night-primary',
          'sm:flex-row sm:gap-16',
        )}
      >
        <section>
          <h2>Find Us</h2>
          <ul className={cx('flex flex-col gap-2 pt-1')}>
            <FindLink
              icon='mdi:github'
              to='https://github.com/compio-rs/compio'
              text='GitHub'
            />
            <FindLink
              icon='simple-icons:rust'
              to='https://crates.io/crates/compio'
              text='Crates.io'
            />
            <FindLink
              icon='ic:baseline-telegram'
              to='https://t.me/compio_rs'
              text='Telegram'
            />
          </ul>
        </section>
        <section>
          <h2>Projects</h2>
          <ul className='hover:*:text-zinc-50 dark:hover:*:text-night-primary'>
            <li>
              <Link to='https://github.com/compio-rs/compio'>Compio</Link>
            </li>
            <li>
              <Link to='https://github.com/compio-rs/compio-py'>Compio-py</Link>
            </li>
            <li>
              <Link to='https://github.com/compio-rs/cyper'>Cyper</Link>
            </li>
            <li>
              <Link to='https://github.com/compio-rs/winio'>Winio</Link>
            </li>
            <li>
              <Link to='https://github.com/compio-rs/see'>See</Link>
            </li>
            <li>
              <Link to='https://github.com/compio-rs/synchrony'>Synchrony</Link>
            </li>
            <li>
              <Link to='https://github.com/compio-rs/thin-cell'>Thin Cell</Link>
            </li>
          </ul>
        </section>
        <section>
          <h2>API Documentation</h2>
          <ul className='hover:*:text-zinc-50 grid gap-x-6 grid-cols-1 md:grid-cols-2 lg:grid-cols-3 dark:hover:*:text-night-primary'>
            {crates.map(crate => (
              <li key={crate}>
                <Link to={`https://docs.rs/${crate}`}>{crate}</Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <p className='mt-12 dark:text-night-muted'>
        &copy; {currentYear} Compio.
      </p>
    </footer>
  )
}
