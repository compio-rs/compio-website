import './index.css'

import React from 'react'
import ReactDOM from 'react-dom/client'
import {
  type RouteObject,
  RouterProvider,
  createBrowserRouter,
  redirect,
} from 'react-router-dom'

import ContentLayout from './components/base/content-layout'
import Markdown from './components/base/markdown'
import ErrorPage from './error'
import Layout from './layout'

const docs = import.meta.glob<Markdown>('../content/docs/**/*.md', {
  import: 'default',
  eager: true,
})

const docsRoutes: RouteObject[] = Object.entries(docs).map(([p, md]) => {
  const path = p.replace('../content', '').replace('.md', '')

  return {
    path,
    element: (
      <ContentLayout path={path}>
        <Markdown content={md} className='w-full' />
      </ContentLayout>
    ),
  }
})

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
      ...docsRoutes,
      ...pagesRoutes,
      {
        path: '/docs',
        loader: () => redirect('/docs/preface'),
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
