// Server side plugin to transform markdown files into HTML code exported as string

import { relative } from 'node:path'
import { normalizePath, type Plugin } from 'vite'
import { render } from './render'
import { renderContributors } from './render-contributors'
import { appShell, siteImage, socialMetadata } from './social-metadata'

const definePlugin = <A>(p: Plugin<A>) => p

export function markdownToHtml(site: string) {
  const docs = new Map<string, string | undefined>()
  let root: string
  return definePlugin({
    name: 'markdown-to-html',
    configResolved(config) {
      root = config.root
    },
    async transform(code, id) {
      if (!id.endsWith('md')) return
      const md = await render(code)
      const file = normalizePath(relative(root, id))
      if (file.startsWith('content/docs/'))
        docs.set(file.slice('content'.length, -'.md'.length), md.title)
      return `export default {
        html: ${JSON.stringify(md.html)},
        title: ${JSON.stringify(md.title)}
      }`
    },
    transformIndexHtml(html, { server, filename, originalUrl, path }) {
      if (!server || relative(root, filename) !== 'index.html') return
      const origin = server.resolvedUrls?.local[0] ?? site
      return appShell(html)(
        socialMetadata({
          url: new URL(originalUrl ?? path, origin).href,
          image: siteImage(origin),
        }),
      )
    },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const index = bundle['index.html']
        if (index?.type !== 'asset') return
        const source = String(index.source)
        const shell = appShell(source)
        const image = siteImage(site)
        const page = (path: string, title?: string) =>
          shell(
            socialMetadata({
              url: new URL(path, site).href,
              title: title ? `${title} | Compio` : undefined,
              image,
            }),
          )
        index.source = page('/')
        for (const [path, title] of docs) {
          this.emitFile({
            type: 'asset',
            fileName: `${path.slice(1)}.html`,
            source: page(path, title),
          })
        }
        this.emitFile({
          type: 'asset',
          fileName: 'docs.html',
          source: page('/docs/preface', docs.get('/docs/preface')),
        })
        const snapshot = process.env.CONTRIBUTOR_SNAPSHOT
        if (snapshot) {
          this.addWatchFile(snapshot)
          await renderContributors(
            root,
            snapshot,
            site,
            shell,
            (fileName, source) => {
              this.emitFile({ type: 'asset', fileName, source })
            },
          )
        }
      },
    },
  })
}
