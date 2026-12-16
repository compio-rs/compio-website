import cx from 'classix'
import { motion } from 'framer-motion'
import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

export type SidebarProps = {
  width?: string
  top?: string
  from?: 'left' | 'right'
  children?: React.ReactNode
  control: [boolean, (open: boolean) => void]

  /**
   * @description Should the sidebar be put in-place or as a modal
   * @default false
   */
  expand?: boolean
}

const inertPanel = { inert: '' }

export default function Sidebar({
  children,
  from = 'left',
  width = '75vw',
  top = '0px',
  expand = false,
  control,
}: SidebarProps) {
  const [isOpen, setOpen] = control
  const animate = expand ? 'expand' : isOpen ? 'open' : 'closed'
  const location = useLocation()

  useEffect(() => setOpen(false), [location, expand, setOpen])

  const closedX = from === 'left' ? '-100%' : '100%'

  const sidebar = (
    <motion.aside
      {...(expand || isOpen ? undefined : inertPanel)}
      initial={false}
      animate={animate}
      style={
        expand
          ? undefined
          : {
              position: 'fixed',
              top,
              bottom: 0,
              width,
              [from]: 0,
            }
      }
      className={cx(
        'z-20',
        expand
          ? 'relative !w-auto'
          : 'overflow-x-hidden overflow-y-auto overscroll-y-contain bg-white pl-4 pt-4 dark:bg-night-panel',
      )}
      variants={{
        expand: {
          x: 0,
          pointerEvents: 'auto',
        },
        closed: {
          x: closedX,
          pointerEvents: 'none',
        },
        open: {
          x: 0,
          pointerEvents: 'auto',
        },
      }}
      transition={{
        type: 'spring',
        damping: 60,
        stiffness: 400,
      }}
    >
      {children}
    </motion.aside>
  )

  const backdrop = (
    <motion.div
      initial={false}
      className='fixed inset-x-0 bottom-0 z-20 bg-neutral-800/80 dark:bg-black/80'
      onClick={e => {
        setOpen(false)
        e.stopPropagation()
        e.preventDefault()
      }}
      onTap={e => {
        setOpen(false)
        e.stopPropagation()
        e.preventDefault()
      }}
      animate={animate}
      style={{
        top,
      }}
      variants={{
        open: {
          opacity: 1,
          pointerEvents: 'auto',
        },
        closed: {
          opacity: 0,
          pointerEvents: 'none',
        },
        expand: {
          opacity: 0,
          pointerEvents: 'none',
        },
      }}
    />
  )

  useEffect(() => {
    if (!isOpen || expand) return

    const { style } = document.body
    const previous = ['overflow-x', 'overflow-y'].map(key => ({
      key,
      value: style.getPropertyValue(key),
      priority: style.getPropertyPriority(key),
    }))
    style.overflow = 'hidden'
    return () => {
      for (const { key, value, priority } of previous) {
        style.setProperty(key, value, priority)
      }
    }
  }, [isOpen, expand])

  return (
    <>
      {backdrop}
      {sidebar}
    </>
  )
}
