import { Icon } from '@iconify/react'
import cx from 'classix'
import { Link } from 'react-router-dom'

const projects = [
  ['Compio', 'compio'],
  ['Compio-ktls', 'compio-ktls'],
  ['Compio-py', 'compio-py'],
  ['Cyper', 'cyper'],
  ['See', 'see'],
  ['Synchrony', 'synchrony'],
  ['Thin Cell', 'thin-cell'],
  ['Winio', 'winio'],
]

// Omit crates whose full API is available through another listed crate.
const crates = [
  'compio',
  'cyper',
  'cyper-axum',
  'cyper-core',
  'cyper-hickory',
  'see',
  'synchrony',
  'thin-cell',
  'winio',
  'winio-callback',
  'winio-pollable',
  'winio-ui-app-kit',
  'winio-ui-apple-common',
  'winio-ui-gtk',
  'winio-ui-qt',
  'winio-ui-stub',
  'winio-ui-ui-kit',
  'winio-ui-win32',
  'winio-ui-windows-common',
  'winio-ui-winui',
  'winio-webview2',
  'winio-wgpu',
  'winio-windows-subset',
  'winio-winui3',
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
    <li>
      <Link
        className='flex items-center gap-2 text-normal relative hover:text-white dark:hover:text-night-primary'
        to={to}
      >
        <Icon className='text-xl relative bottom-[1px]' icon={icon} />
        {text}
      </Link>
    </li>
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
          'grid gap-6',
          '[&_h2]:text-zinc-100 [&_h2]:font-normal [&_h2]:text-base [&_h2]:mb-2',
          'dark:[&_h2]:text-night-primary',
          'sm:grid-cols-[auto_1fr] lg:grid-cols-[auto_auto_1fr] lg:gap-x-12',
        )}
      >
        <section>
          <h2>Find Us</h2>
          <ul className={cx('flex flex-col gap-2 pt-1')}>
            <FindLink
              icon='mdi:github'
              to='https://github.com/compio-rs'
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
            {projects.map(([name, repo]) => (
              <li key={repo}>
                <Link to={`https://github.com/compio-rs/${repo}`}>{name}</Link>
              </li>
            ))}
          </ul>
        </section>
        <section className='sm:col-span-2 lg:col-span-1'>
          <h2>API Documentation</h2>

          <ul className='w-fit columns-1 gap-x-4 sm:columns-2 lg:columns-3 hover:*:text-zinc-50 dark:hover:*:text-night-primary'>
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
