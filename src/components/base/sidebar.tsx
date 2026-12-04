import cx from 'classix'
import { motion, type Variant } from 'framer-motion'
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

  useEffect(() => setOpen(false), [location, setOpen])

  const shared: Variant = {
    width,
    [from]: `-${width}`,
    position: 'fixed',
    top,
    bottom: 0,
  }

  const sidebar = (
    <motion.aside
      animate={animate}
      className={cx(
        'z-20',
        expand
          ? 'relative !w-auto'
          : 'overflow-x-hidden overflow-y-auto overscroll-y-contain bg-white pl-4 pt-4 dark:bg-night-panel',
      )}
      variants={{
        expand: {
          x: 0,
          position: 'relative',
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
        },
        closed: {
          x: 0,
          ...shared,
        },
        open: {
          x: from === 'left' ? width : `-${width}`,
          ...shared,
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
        opacity: 0,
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
    if (isOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = 'auto'
    }
  }, [isOpen])

  return (
    <>
      {backdrop}
      {sidebar}
    </>
  )
}
