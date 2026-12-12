// Server side plugin to transform markdown files into HTML code exported as string

import { readFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { normalizePath, type Plugin } from 'vite'
import size from '../../contributors/card-size.json'
import { type Collection, profileDirectory } from '../util/contributor'
import { render } from './render'
import { appShell, siteImage, socialMetadata } from './social-metadata'

const definePlugin = <A>(p: Plugin<A>) => p

function redirectStub(targetPath: string): string {
  const escaped = targetPath
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="robots" content="noindex" />
  <meta http-equiv="refresh" content="0; url=${escaped}" />
  <title>Redirecting… | Compio</title>
  <script>location.replace(${JSON.stringify(targetPath)} + location.search + location.hash)</script>
</head>
<body>
  <p>Redirecting to <a href="${escaped}">${escaped}</a>…</p>
</body>
</html>
`
}

export function markdownToHtml(site: string) {
  const pages = new Map<string, string | undefined>()
  let root: string
  return definePlugin({
    name: 'markdown-to-html',
    configResolved(config) {
      root = config.root
    },
    async transform(code, id) {
      if (!id.endsWith('.md')) return
      const md = await render(code, {
        root,
        addWatchFile: file => this.addWatchFile(file),
      })
      const file = normalizePath(relative(root, id))
      if (
        file.startsWith('content/tutorial/') ||
        file.startsWith('content/reference/')
      ) {
        pages.set(file.slice('content'.length, -'.md'.length), md.title)
      }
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
        for (const [path, title] of pages) {
          this.emitFile({
            type: 'asset',
            fileName: `${path.slice(1)}.html`,
            source: page(path, title),
          })
          // Emit static HTML redirect stubs for legacy /docs/* URLs (excluded from sitemap).
          if (path.startsWith('/reference/')) {
            const legacyFile = `docs/${path.slice('/reference/'.length)}.html`
            this.emitFile({
              type: 'asset',
              fileName: legacyFile,
              source: redirectStub(path),
            })
          }
        }
        this.emitFile({
          type: 'asset',
          fileName: 'tutorial.html',
          source: page('/tutorial/overview', pages.get('/tutorial/overview')),
        })
        this.emitFile({
          type: 'asset',
          fileName: 'reference.html',
          source: page('/reference/preface', pages.get('/reference/preface')),
        })
        this.emitFile({
          type: 'asset',
          fileName: 'docs.html',
          source: redirectStub('/reference/preface'),
        })
      },
    },
  })
}

export function contributorPages(site: string): Plugin {
  let collectionPath: string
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
              profile: { name, login },
              title: `${name} (@${login}) · Compio contributor`,
              description: `${name} has been contributing to Compio since ${card.first.slice(0, 10)}. Explore their contribution history.`,
              image: {
                url: `${url}card.png`,
                alt: `Compio contributor card for ${name}, @${login}. ${number.format(card.pullRequests)} merged pull requests.`,
                ...size.preview,
              },
            }),
          )
        }
      },
    },
  }
}

export function sitemap(site: string): Plugin {
  const sitemapFile = 'sitemap.xml'
  const sitemapUrl = new URL(`/${sitemapFile}`, site).href
  return {
    name: 'sitemap',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const urls = new Set<string>()
        for (const page of Object.values(bundle)) {
          if (page.type !== 'asset' || !page.fileName.endsWith('.html'))
            continue
          // The canonical link already escapes the characters that XML requires.
          const url = /<link rel="canonical" href="([^"]+)">/.exec(
            String(page.source),
          )?.[1]
          if (url) urls.add(url)
        }
        const entries = Array.from(urls)
          .sort()
          .map(url => `  <url><loc>${url}</loc></url>`)
          .join('\n')
        this.emitFile({
          type: 'asset',
          fileName: sitemapFile,
          source: `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>
`,
        })
        this.emitFile({
          type: 'asset',
          fileName: 'robots.txt',
          source: `User-agent: *\nAllow: /\n\nSitemap: ${sitemapUrl}\n`,
        })
      },
    },
  }
}
