// Server side plugin to transform markdown files into HTML code exported as string

import { readFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { normalizePath, type Plugin } from 'vite'
import size from '../../scripts/contributor-card-size.json'
import { type Collection, profileDirectory } from '../util/contributor'
import { render } from './render'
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
      },
    },
  })
}

export function contributorPages(site: string): Plugin {
  let collectionPath: string
  const { width, ratioWidth, ratioHeight } = size
  const height = Math.round((width * ratioHeight) / ratioWidth)
  const number = new Intl.NumberFormat('en')
  return {
    name: 'contributor-pages',
    apply: 'build',
    configResolved({ publicDir }) {
      collectionPath = resolve(publicDir, 'contributors', 'collection.json')
    },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        this.addWatchFile(collectionPath)
        const source = await readFile(collectionPath, 'utf8').catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error
          },
        )
        if (source === undefined) return

        const index = bundle['index.html']
        if (index?.type !== 'asset')
          throw new Error('Contributor pages require the Vite index.html')
        const { people }: Collection = JSON.parse(source)
        const shell = appShell(String(index.source))
        const emitPage = (fileName: string, metadata: string) =>
          this.emitFile({ type: 'asset', fileName, source: shell(metadata) })
        emitPage(
          'contributors/index.html',
          socialMetadata({
            url: new URL('/contributors/', site).href,
            title: 'Contributors | Compio',
            description: 'Meet the people who build the Compio ecosystem.',
            image: siteImage(site),
          }),
        )
        for (const { name, login, card } of people) {
          const path = profileDirectory(login)
          const url = new URL(`${path}/`, site).href
          emitPage(
            `${path.slice(1)}/index.html`,
            socialMetadata({
              url,
              type: 'profile',
              title: `${name} (@${login}) · Compio contributor`,
              description: `${name} has contributed code to Compio since ${card.first.slice(0, 10)}. Explore their contribution history.`,
              image: {
                url: `${url}card.png`,
                alt: `Compio contributor card for ${name}, @${login}. ${number.format(card.pullRequests)} merged pull requests.`,
                width,
                height,
              },
            }),
          )
        }
      },
    },
  }
}
