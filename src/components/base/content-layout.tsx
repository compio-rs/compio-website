import cx from 'classix'
import { useState } from 'react'
import { useMediaQuery } from 'usehooks-ts'
import type { Section } from '@/util/section'
import BackToTop from './back-to-top'
import Container from './container'
import ContentFooter from './content-footer'
import ContentList from './content-list'
import MenuToggle from './menu-toggle'
import Sidebar from './sidebar'

export interface ContentLayoutProps {
  children: React.ReactNode
  path: string
  summary: Section[]
}

export default function ContentLayout({
  children,
  path,
  summary,
}: ContentLayoutProps) {
  const contentListCtrl = useState(false)
  const isSmall = useMediaQuery('(max-width: 1024px)') // <lg

  return (
    <>
      <BackToTop />

      <Container
        className={cx(
          'bg-white dark:bg-night-page relative',
          'flex gap-12 lg:gap-24 xl:gap-36',
          'max-lg:flex-col max-lg:gap-0',
        )}
      >
        <Sidebar
          expand={!isSmall}
          control={contentListCtrl}
          top='var(--site-nav-height)'
        >
          <ContentList
            list={summary}
            className={
              isSmall
                ? undefined
                : 'sticky top-[calc(var(--site-nav-height)+1rem)] max-h-[calc(100svh-var(--site-nav-height)-1rem)]'
            }
          />
        </Sidebar>
        <div className='flex-1 min-w-0 w-full max-w-full'>
          {isSmall && (
            <div className='w-full h-12 border-b border-neutral-200/70 dark:border-night-border flex items-center justify-between mb-6'>
              <MenuToggle control={contentListCtrl} />
            </div>
          )}
          <div className='max-w-screen-md mx-auto w-full'>
            {children}
            <ContentFooter path={path} summary={summary} />
          </div>
        </div>
      </Container>
    </>
  )
}
