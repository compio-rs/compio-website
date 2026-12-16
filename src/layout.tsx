import cx from 'classix'
import { Outlet, ScrollRestoration } from 'react-router-dom'
import Footer from './components/base/footer'
import Nav from './components/base/nav'
import { useBgClass } from './util/background'

function Layout({ children }: { children?: React.ReactNode }) {
  const bg = useBgClass()

  return (
    <div
      className={cx(
        'min-h-[100lvh] motion-safe:transition-colors flex flex-col',
        'text-neutral-800 font-sans antialiased dark:bg-night-page dark:text-night-primary',
        bg,
      )}
    >
      <ScrollRestoration />
      <Nav />
      <main className='isolate flex-grow'>
        {children ? children : <Outlet />}
      </main>
      <Footer />
    </div>
  )
}

export default Layout
