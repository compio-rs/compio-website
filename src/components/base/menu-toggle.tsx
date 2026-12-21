import { motion } from 'framer-motion'
import { menuSpring, useVariant } from '@/util/motion'

export interface MenuToggleProps {
  control: [boolean, (arg: boolean) => void]
  width?: string
}

export default function MenuToggle({
  control,
  width = '75vw',
}: MenuToggleProps) {
  const [open, setOpen] = control
  const state = useVariant(open ? 'open' : 'closed')

  return (
    <motion.button
      {...state}
      className='group z-50 -ml-2 inline-flex size-11 shrink-0 items-center justify-center aria-expanded:text-white motion-safe:transition-colors'
      aria-expanded={open}
      aria-label={open ? 'Close documentation menu' : 'Open documentation menu'}
      onClick={() => setOpen(!open)}
      type='button'
      transition={menuSpring}
      variants={{ open: { x: width }, closed: { x: 0 } }}
    >
      <svg
        aria-hidden='true'
        className='group-aria-expanded:rotate-180 motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-[cubic-bezier(0.34,1.35,0.64,1)]'
        width='28'
        height='28'
        viewBox='0 0 24 24'
      >
        <path
          d='m9 5 6 7-6 7'
          fill='none'
          stroke='currentColor'
          strokeWidth='2.5'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    </motion.button>
  )
}
