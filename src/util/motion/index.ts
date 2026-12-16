import { type Transition, useAnimationControls } from 'framer-motion'
import { useEffect } from 'react'
import { useMediaQuery } from 'usehooks-ts'

// Framer Motion 11 only reads the preference when a component mounts.
export function useReducedMotion() {
  return useMediaQuery('(prefers-reduced-motion: reduce)')
}

export const instant = { duration: 0 }

// Changing a transition alone does not finish a spring already in flight.
export function useVariant(target: string, reducedTarget = target) {
  const reduceMotion = useReducedMotion()
  const animate = useAnimationControls()
  const variant = reduceMotion ? reducedTarget : target
  useEffect(() => {
    void animate.start(variant, reduceMotion ? instant : undefined)
  }, [animate, variant, reduceMotion])
  return { initial: variant, animate }
}

export const menuSpring: Transition = {
  type: 'spring',
  damping: 60,
  stiffness: 400,
}
