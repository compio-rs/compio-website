import type { MotionProps, Variants } from 'framer-motion'
import { instant } from '@/util/motion'

const visible = { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' }

export const fadeInItem: Variants = {
  hidden: {
    opacity: 0,
    y: 16,
    filter: 'blur(4px)',
  },
  visible: { ...visible, transition: instant },
  show: {
    ...visible,
    transition: {
      type: 'spring',
      stiffness: 150,
      damping: 19,
      mass: 1.2,
    },
  },
}

export const showImmediately: MotionProps = {
  variants: fadeInItem,
  initial: false,
  animate: 'visible',
}

export const fadeInOnView: MotionProps = {
  variants: fadeInItem,
  initial: 'hidden',
  whileInView: 'show',
  viewport: { once: true },
}
