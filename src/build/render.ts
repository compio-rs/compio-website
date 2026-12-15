import { readFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import rehypeShiki from '@shikijs/rehype'
import rehypeStringify from 'rehype-stringify'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { type Plugin, unified } from 'unified'
import { EXIT, SKIP, visit } from 'unist-util-visit'

export interface RenderOptions {
  root?: string
  addWatchFile?: (file: string) => void
}

interface HastNode {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

interface MdastCode {
  type: 'code'
  lang?: string | null
  meta?: string | null
  value: string
}

const ANCHOR_START = /^\s*(?:\/\/|#)\s*ANCHOR:\s*([A-Za-z0-9_-]+)\s*$/
const ANCHOR_END = /^\s*(?:\/\/|#)\s*ANCHOR_END:\s*([A-Za-z0-9_-]+)\s*$/
const INCLUDE_DIRECTIVE = /(?:^|\s)include=([^\s]+)/

const ALERT_TYPES = {
  NOTE: { kind: 'note', label: 'Note' },
  TIP: { kind: 'tip', label: 'Tip' },
  IMPORTANT: { kind: 'important', label: 'Important' },
  WARNING: { kind: 'warning', label: 'Warning' },
  CAUTION: { kind: 'caution', label: 'Caution' },
} as const

type AlertKey = keyof typeof ALERT_TYPES

function dedentAndTrim(lines: string[]): string {
  let start = 0
  let end = lines.length
  while (start < end && lines[start].trim() === '') start++
  while (end > start && lines[end - 1].trim() === '') end--
  const trimmed = lines.slice(start, end)

  let minIndent = Number.POSITIVE_INFINITY
  for (const line of trimmed) {
    if (line.trim() === '') continue
    const match = /^(\s*)/.exec(line)
    if (match) minIndent = Math.min(minIndent, match[1].length)
  }

  if (!Number.isFinite(minIndent) || minIndent === 0) {
    return trimmed.join('\n')
  }
  return trimmed
    .map(line => (line.trim() === '' ? '' : line.slice(minIndent)))
    .join('\n')
}

function extractAnchor(
  source: string,
  anchor: string | undefined,
  file: string,
): string {
  const lines = source.replaceAll('\r\n', '\n').split('\n')

  if (!anchor) {
    const filtered = lines.filter(
      line => !ANCHOR_START.test(line) && !ANCHOR_END.test(line),
    )
    return dedentAndTrim(filtered)
  }

  const collected: string[] = []
  let active = false
  let found = false

  for (const line of lines) {
    const startMatch = ANCHOR_START.exec(line)
    if (startMatch) {
      if (startMatch[1] === anchor) {
        if (active) {
          throw new Error(`Nested duplicate anchor "${anchor}" in ${file}`)
        }
        active = true
        found = true
      }
      continue
    }

    const endMatch = ANCHOR_END.exec(line)
    if (endMatch) {
      if (endMatch[1] === anchor) {
        if (!active) {
          throw new Error(`Unexpected ANCHOR_END "${anchor}" in ${file}`)
        }
        active = false
      }
      continue
    }

    if (active) {
      collected.push(line)
    }
  }

  if (!found) {
    throw new Error(`Anchor "${anchor}" not found in ${file}`)
  }
  if (active) {
    throw new Error(`Unclosed anchor "${anchor}" in ${file}`)
  }

  return dedentAndTrim(collected)
}

function remarkCodeInclude(options: RenderOptions): Plugin {
  return () => async tree => {
    const root = options.root ?? process.cwd()
    const tasks: Array<() => Promise<void>> = []

    visit(tree, 'code', (node: MdastCode) => {
      if (!node.meta) return
      const match = INCLUDE_DIRECTIVE.exec(node.meta)
      if (!match) return

      const spec = match[1]
      const hashIndex = spec.indexOf('#')
      const relPath = hashIndex === -1 ? spec : spec.slice(0, hashIndex)
      const anchor = hashIndex === -1 ? undefined : spec.slice(hashIndex + 1)

      const absPath = resolve(root, relPath)
      const relFromRoot = relative(root, absPath)
      if (relFromRoot.startsWith('..') || isAbsolute(relFromRoot)) {
        throw new Error(`Code include escapes repository root: ${relPath}`)
      }

      node.meta = node.meta.replace(INCLUDE_DIRECTIVE, '').trim() || undefined

      tasks.push(async () => {
        options.addWatchFile?.(absPath)
        const source = await readFile(absPath, 'utf8')
        node.value = extractAnchor(source, anchor, relPath)
      })
    })

    await Promise.all(tasks.map(task => task()))
  }
}

function textContent(node: HastNode): string {
  if (node.type === 'text') return node.value ?? ''
  if (!node.children) return ''
  return node.children.map(textContent).join('')
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

const extractTitle: Plugin = () => (tree, file) => {
  visit(tree, 'element', (node: HastNode) => {
    if (node.tagName !== 'h1') return
    file.data.title = textContent(node).trim()
    return EXIT
  })
}

const rehypeHeadingAnchors: Plugin = () => tree => {
  const counts = new Map<string, number>()

  visit(tree, 'element', (node: HastNode) => {
    if (!node.tagName || !/^h[1-6]$/.test(node.tagName)) return
    const raw = slugify(textContent(node))
    if (!raw) return

    const seen = counts.get(raw) ?? 0
    counts.set(raw, seen + 1)
    const id = seen === 0 ? raw : `${raw}-${seen}`

    node.properties = { ...node.properties, id }

    if (node.tagName !== 'h1') {
      const anchor: HastNode = {
        type: 'element',
        tagName: 'a',
        properties: {
          className: ['anchor'],
          href: `#${id}`,
          ariaHidden: 'true',
          tabIndex: -1,
        },
        children: [
          {
            type: 'element',
            tagName: 'span',
            properties: { className: ['octicon', 'octicon-link'] },
            children: [],
          },
        ],
      }
      node.children = [anchor, ...(node.children ?? [])]
    }
  })
}

const rehypeGithubAlerts: Plugin = () => tree => {
  visit(tree, 'element', (node: HastNode) => {
    if (node.tagName !== 'blockquote' || !node.children?.length) return

    const firstParagraph = node.children.find(
      child => child.type === 'element' && child.tagName === 'p',
    )
    if (!firstParagraph?.children?.length) return

    const firstText = firstParagraph.children[0]
    if (firstText.type !== 'text' || !firstText.value) return

    const marker = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+)?/.exec(
      firstText.value,
    )
    if (!marker) return

    const key = marker[1] as AlertKey
    const meta = ALERT_TYPES[key]

    // Consume the `[!TYPE]` prefix from the first text node.
    firstText.value = firstText.value.slice(marker[0].length)

    // Collect all inline nodes (text, <code>, <em>, etc.) up to the first newline
    // as the alert title; keep everything after the newline in the body paragraph.
    const titleChildren: HastNode[] = []
    const bodyChildren: HastNode[] = []
    let inTitle = true

    for (const child of firstParagraph.children) {
      if (!inTitle) {
        bodyChildren.push(child)
        continue
      }

      if (child.type === 'element' && child.tagName === 'br') {
        inTitle = false
        continue
      }

      if (child.type === 'text') {
        const value = child.value ?? ''
        const nl = value.indexOf('\n')
        if (nl !== -1) {
          const before = value.slice(0, nl).trimEnd()
          const after = value.slice(nl + 1).trimStart()
          if (before) titleChildren.push({ type: 'text', value: before })
          if (after) bodyChildren.push({ type: 'text', value: after })
          inTitle = false
        } else if (value) {
          titleChildren.push({ type: 'text', value })
        }
      } else {
        titleChildren.push(child)
      }
    }

    // Trim trailing whitespace on the last title text node.
    const lastTitle = titleChildren.at(-1)
    if (lastTitle?.type === 'text' && lastTitle.value) {
      lastTitle.value = lastTitle.value.trimEnd()
      if (!lastTitle.value) titleChildren.pop()
    }

    if (bodyChildren.length > 0) {
      firstParagraph.children = bodyChildren
    } else {
      node.children = node.children.filter(child => child !== firstParagraph)
    }

    const titleNode: HastNode = {
      type: 'element',
      tagName: 'p',
      properties: { className: ['markdown-alert-title'] },
      children:
        titleChildren.length > 0
          ? titleChildren
          : [{ type: 'text', value: meta.label }],
    }

    node.tagName = 'div'
    node.properties = {
      ...node.properties,
      className: ['markdown-alert', `markdown-alert-${meta.kind}`],
    }
    node.children = [titleNode, ...node.children]
  })
}

function getClassList(node: HastNode): string[] {
  const raw = node.properties?.className ?? node.properties?.class
  if (Array.isArray(raw)) return raw.map(String)
  if (typeof raw === 'string') return raw.split(/\s+/).filter(Boolean)
  return []
}

const rehypeCodeCopyButton: Plugin = () => tree => {
  visit(
    tree,
    'element',
    (node: HastNode, index, parent: HastNode | undefined) => {
      if (
        node.tagName !== 'pre' ||
        !parent?.children ||
        typeof index !== 'number'
      )
        return

      const classes = getClassList(node)
      if (!classes.includes('shiki')) return

      if (getClassList(parent).includes('code-block')) return

      const wrapper: HastNode = {
        type: 'element',
        tagName: 'div',
        properties: { className: ['code-block'] },
        children: [
          node,
          {
            type: 'element',
            tagName: 'button',
            properties: {
              type: 'button',
              className: ['code-copy'],
              ariaLabel: 'Copy code',
            },
            children: [{ type: 'text', value: 'Copy' }],
          },
        ],
      }

      parent.children[index] = wrapper
      return SKIP
    },
  )
}

export async function render(
  code: string,
  options: RenderOptions = {},
): Promise<Markdown> {
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkCodeInclude(options))
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeGithubAlerts)
    .use(rehypeHeadingAnchors)
    .use(rehypeShiki, {
      themes: {
        light: 'one-light',
        dark: 'one-dark-pro',
      },
    })
    .use(rehypeCodeCopyButton)
    .use(extractTitle)
    .use(rehypeStringify, { allowDangerousHtml: true })
    .process(code)

  return {
    title: file.data.title as string | undefined,
    html: String(file),
  }
}
