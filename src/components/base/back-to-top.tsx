import { Icon } from '@iconify/react/dist/iconify.js'
import cx from 'classix'
import { focusRing } from '@/util/focus-ring'
import { useReducedMotion } from '@/util/motion'
import useScrollTop from '@/util/scroll-top'

export default function BackToTop() {
  const top = useScrollTop()
  const reduceMotion = useReducedMotion()

  return (
    <button
      type='button'
      aria-label='Back to top'
      aria-hidden={top <= 20}
      tabIndex={top > 20 ? 0 : -1}
      onClick={() =>
        window.scrollTo({
          top: 0,
          behavior: reduceMotion ? 'instant' : 'smooth',
        })
      }
      className={cx(
        'fixed rounded-full bottom-8 right-8 p-2 text-white z-50',
        'bg-blue-800 hover:bg-blue-700 shadow-lg dark:bg-blue-300 dark:text-night-page dark:hover:bg-blue-200',
        'motion-safe:transition-all motion-safe:duration-200',
        focusRing,
        top > 20 ? 'opacity-100' : 'opacity-0 pointer-events-none',
      )}
    >
      <Icon
        icon={reduceMotion ? 'mdi:arrow-up' : 'line-md:arrow-up'}
        width={20}
        height={20}
      />
    </button>
  )
}
