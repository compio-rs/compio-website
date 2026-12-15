import cx from 'classix'
import { useEffect, useRef } from 'react'
import DocumentHead from '../document-head'
import './index.css'

export default function Markdown({
  content,
  className,
  ...rest
}: {
  content: Markdown
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'content'>) {
  const articleRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const el = articleRef.current
    if (!el) return

    function handleClick(event: MouseEvent) {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      const button = target.closest<HTMLButtonElement>('button.code-copy')
      if (!button) return

      const code = button
        .closest('.code-block')
        ?.querySelector<HTMLElement>('pre code')?.textContent
      if (code === undefined || code === null) return

      void navigator.clipboard?.writeText(code).then(() => {
        button.dataset.copied = 'true'
        button.textContent = 'Copied'
        window.setTimeout(() => {
          delete button.dataset.copied
          button.textContent = 'Copy'
        }, 1800)
      })
    }

    el.addEventListener('click', handleClick)
    return () => el.removeEventListener('click', handleClick)
  }, [])

  return (
    <>
      <DocumentHead title={content.title} />
      <article
        ref={articleRef}
        className={cx(
          'min-h-[65lvh] block min-w-0 w-full',
          'markdown-body',
          className,
        )}
        dangerouslySetInnerHTML={{ __html: content.html }}
        {...rest}
      />
    </>
  )
}
