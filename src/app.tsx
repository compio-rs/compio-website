import './index.css'

import referenceSummary from 'content/reference/summary'
import tutorialSummary from 'content/tutorial/summary'
import React from 'react'
import ReactDOM from 'react-dom/client'
import {
  createBrowserRouter,
  type RouteObject,
  RouterProvider,
  redirect,
} from 'react-router-dom'

import ContentLayout from './components/base/content-layout'
import Markdown from './components/base/markdown'
import ErrorPage from './error'
import Layout from './layout'
import type { Section } from './util/section'

function buildContentRoutes(
  files: Record<string, Markdown>,
  summary: Section[],
): RouteObject[] {
  return Object.entries(files).map(([p, md]) => {
    const path = p.replace('../content', '').replace('.md', '')

    return {
      path,
      element: (
        <ContentLayout path={path} summary={summary}>
          <Markdown content={md} className='w-full' />
        </ContentLayout>
      ),
    }
  })
}

const tutorial = import.meta.glob<Markdown>('../content/tutorial/**/*.md', {
  import: 'default',
  eager: true,
})
const reference = import.meta.glob<Markdown>('../content/reference/**/*.md', {
  import: 'default',
  eager: true,
})

const tutorialRoutes = buildContentRoutes(tutorial, tutorialSummary)
const referenceRoutes = buildContentRoutes(reference, referenceSummary)

type Page = Pick<RouteObject, 'loader'> & {
  default: () => React.ReactNode
}

const pages = import.meta.glob<Page>('./pages/**/*.tsx', { eager: true })
const pagesRoutes: RouteObject[] = Object.entries(pages).map(
  ([file, { default: Component, loader }]) => ({
    path: file
      .slice('./pages'.length, -'.tsx'.length)
      .replace(/\/index$/, '/')
      .replace(/\[([a-zA-Z]\w*)\]/g, ':$1'),
    Component,
    loader,
  }),
)

const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <ErrorPage />,
    children: [
      ...tutorialRoutes,
      ...referenceRoutes,
      ...pagesRoutes,
      {
        path: '/tutorial',
        loader: () => redirect('/tutorial/overview'),
      },
      {
        path: '/reference',
        loader: () => redirect('/reference/preface'),
      },
      {
        path: '/docs',
        loader: () => redirect('/reference/preface'),
      },
      {
        path: '/docs/*',
        loader: ({ params }) =>
          redirect(`/reference/${params['*'] || 'preface'}`),
      },
    ],
  },
])

export default function App() {
  return <RouterProvider router={router} />
}

ReactDOM.createRoot(document.querySelector('body') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
