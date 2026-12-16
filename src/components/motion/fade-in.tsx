import { motion, useInView, type Variants } from 'framer-motion'
import { type HTMLProps, useRef } from 'react'
import { useVariant } from '@/util/motion'
import { fadeInItem } from '@/util/motion/fade'

export type Props = Omit<
  HTMLProps<HTMLDivElement>,
  'onAnimationStart' | 'onDragStart' | 'onDragEnd' | 'onDrag'
>

const fadeContainer: Variants = {
  hidden: {},
  show: {
    transition: {
      staggerChildren: 0.05,
      delayChildren: 0.2,
    },
  },
}

export function Container(props: Props) {
  const ref = useRef(null)
  const isInView = useInView(ref, { once: true })
  const state = useVariant(isInView ? 'show' : 'hidden', 'show')

  return <motion.div ref={ref} variants={fadeContainer} {...state} {...props} />
}

export function Item(props: Props) {
  return <motion.div variants={fadeInItem} {...props} />
}

const FadeIn = { Container, Item }

export default FadeIn
