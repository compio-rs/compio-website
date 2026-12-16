import { Icon } from '@iconify/react'
import cx from 'classix'
import { motion, type Transition, useAnimationControls } from 'framer-motion'
import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { Link } from 'react-router-dom'
import { type CardContributor, profileDirectory } from '@/util/contributor'
import { focusRing } from '@/util/focus-ring'
import { instant, useReducedMotion } from '@/util/motion'
import size from '../../../contributors/card-size.json'

const month = new Intl.DateTimeFormat('en', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})

const { width: cardWidth, ratioWidth, ratioHeight, view } = size
const cardHeight = Math.round((cardWidth * ratioHeight) / ratioWidth)
const cardAspectRatio = `${ratioWidth} / ${ratioHeight}`

const shuffleFrom = { opacity: 0, x: '5%', y: 8, rotate: 3, scale: 0.98 }
const shuffleTo = { opacity: 1, x: '0%', y: 0, rotate: 0, scale: 1 }
const shuffle: Transition = {
  duration: 0.36,
  ease: [0.22, 1.24, 0.45, 1],
  opacity: { duration: 0.18 },
}

const layers = 'pointer-events-none absolute inset-0'
const threeD = cx(layers, '[transform-style:preserve-3d]')
const tiltTiming =
  'motion-safe:duration-[180ms] motion-safe:ease-out group-data-[dragging=true]/card:transition-none'
const cardTilt = cx(
  threeD,
  '[--rest-pitch:0deg] [--rest-yaw:0deg] md:[--rest-pitch:var(--card-view-pitch)] md:[--rest-yaw:var(--card-view-yaw)]',
  'motion-safe:[--light-pitch:var(--tilt-x,var(--rest-pitch))] motion-safe:[--card-yaw:calc(var(--tilt-y,var(--rest-yaw))_+_var(--turn)_+_var(--drag-angle,0deg))]',
  'motion-safe:[transform:rotateX(var(--tilt-x,var(--rest-pitch)))_rotateY(var(--tilt-y,var(--rest-yaw)))]',
  'md:motion-safe:[transform:rotateX(var(--tilt-x,var(--rest-pitch)))_rotateY(var(--tilt-y,var(--rest-yaw)))_rotateZ(var(--card-view-roll))]',
  'motion-safe:transition-transform',
  tiltTiming,
)
const cardTurn =
  '[transform:rotateY(var(--turn))] motion-safe:[transform:rotateY(calc(var(--turn)_+_var(--drag-angle,0deg)))] motion-safe:transition-[transform,--card-shadow-yaw] motion-safe:duration-[560ms] motion-safe:ease-[cubic-bezier(.24,.73,.28,1)] group-data-[dragging=true]/card:transition-none'
const rim =
  'pointer-events-none absolute from-neutral-300 via-neutral-200 to-neutral-300 [backface-visibility:hidden]'
const rimAcrossDepth = cx(
  rim,
  'h-[calc(2*var(--card-half-depth))] bg-gradient-to-b',
)
const horizontalRim = cx(
  rimAcrossDepth,
  'inset-x-[calc(var(--card-radius)_-_.25px)]',
)
const faceShadow = cx(
  layers,
  'rounded-[var(--card-radius)]',
  'motion-safe:[--card-shadow-yaw:var(--card-yaw)]',
  '[--shadow-depth:sin(var(--card-shadow-yaw))]',
  // The top and bottom are clear by 45 degrees. No edge casts a shadow past 70 degrees.
  '[--ambient-shadow:max(0,calc(1_-_hypot(var(--shadow-depth),sin(var(--light-pitch,0deg)))/sin(45deg)))]',
  '[--side-shadow-fade:max(0,calc((abs(cos(var(--card-shadow-yaw)))_-_cos(70deg))/(1_-_cos(70deg))))]',
  // Positive yaw moves the right edge away. Only the receding edge gains shadow.
  '[--shadow-left:calc(max(0,-1*var(--shadow-depth))*var(--side-shadow-fade))] [--shadow-right:calc(max(0,var(--shadow-depth))*var(--side-shadow-fade))]',
  'shadow-[0_0_12px_-5px_rgb(15_23_42/calc(.28*var(--ambient-shadow)*var(--ambient-shadow))),0_0_4px_-1px_rgb(15_23_42/calc(.17*var(--ambient-shadow)*var(--ambient-shadow)))]',
  'before:absolute before:inset-x-[-14px] before:inset-y-[var(--card-radius)]',
  'before:[background:linear-gradient(to_left,rgb(15_23_42/calc(.5*var(--shadow-left))),rgb(15_23_42/calc(.12*var(--shadow-left)))_60%,transparent)_left/14px_100%_no-repeat,linear-gradient(to_right,rgb(15_23_42/calc(.5*var(--shadow-right))),rgb(15_23_42/calc(.12*var(--shadow-right)))_60%,transparent)_right/14px_100%_no-repeat]',
  'before:[mask-image:linear-gradient(transparent,black_14px,black_calc(100%_-_14px),transparent)]',
)
const verticalRim = cx(
  rim,
  'inset-y-[calc(var(--card-radius)_-_.25px)] w-[calc(2*var(--card-half-depth))] bg-gradient-to-r',
)

// Four chords per corner follow the face radius. Overlap the ends to hide seams.
const cornerSegments = 4
const cornerStep = Math.PI / (2 * cornerSegments)
const chordCenter = Math.cos(cornerStep / 2)
const chordWidth = `calc(var(--card-radius) * ${2 * Math.sin(cornerStep / 2)} + .5px)`
const cornerRim = Array.from({ length: 4 * cornerSegments }, (_, segment) => {
  const angle = (segment + 0.5) * cornerStep
  const offset = (direction: number) => {
    const inset = `var(--card-radius) * ${1 - Math.abs(direction) * chordCenter}`
    return direction > 0 ? `calc(100% - ${inset})` : `calc(${inset})`
  }
  return {
    left: offset(Math.cos(angle)),
    top: offset(Math.sin(angle)),
    width: chordWidth,
    transform: `translate(-50%, -50%) rotateZ(${angle + Math.PI / 2}rad) rotateX(90deg)`,
  }
})

const reflectionStrength = 0.6

const foil = cx(
  layers,
  'before:absolute before:inset-y-0 before:inset-x-[-25%] before:bg-repeat-x',
  'before:[transform:skewX(var(--foil-skew,34deg))] before:[background-size:var(--foil-width,79.37%)_100%]',
  'before:bg-[linear-gradient(90deg,theme(colors.neutral.500/7%)_0%,theme(colors.neutral.500/7%)_22%,theme(colors.neutral.300/10%)_35%,theme(colors.white/26%)_43%,theme(colors.white/49%)_48%,theme(colors.white/31%)_53%,theme(colors.neutral.200/17%)_61%,theme(colors.neutral.500/7%)_78%)]',
  'before:bg-[position:45%_0] before:opacity-[calc(.72*var(--reflection-strength))]',
  'motion-safe:before:[background-position:calc(45%_+_var(--foil-yaw-travel,673%)*sin(var(--light-yaw))*cos(var(--light-pitch))_+_var(--foil-pitch-travel,327%)*sin(var(--light-pitch)))_0]',
  'motion-safe:before:opacity-[calc(var(--reflection-strength)*(.28_+_.49*max(0,cos(var(--light-yaw)))*cos(var(--light-pitch))))]',
  'motion-safe:before:transition-[background-position,opacity] motion-safe:before:duration-[180ms] motion-safe:before:ease-out group-data-[dragging=true]/card:before:transition-none',
)
const face = cx(
  layers,
  'overflow-hidden rounded-[var(--card-radius)] bg-neutral-100 bg-contributor-card [backface-visibility:hidden]',
  'group-focus-visible/card:ring-2 group-focus-visible/card:ring-blue-500 group-focus-visible/card:ring-offset-2',
  'dark:group-focus-visible/card:ring-blue-400 dark:group-focus-visible/card:ring-offset-night-page',
  'motion-safe:[--light-yaw:calc(var(--card-yaw)_+_var(--face-yaw,0deg))]',
  'after:absolute after:inset-[5px] after:rounded-[calc(var(--card-radius)_-_5px)] after:p-px after:bg-[linear-gradient(var(--rim-light-angle,125deg),white_5%,theme(colors.white/85%)_20%,theme(colors.neutral.500/24%)_48%,theme(colors.neutral.500/15%)_66%,white_95%)]',
  'after:[mask-image:linear-gradient(white_0_0),linear-gradient(white_0_0)] after:[mask-clip:content-box,border-box] after:[mask-composite:exclude]',
  'motion-safe:[--rim-light-angle:calc(125deg_+_95deg*sin(var(--light-yaw))_-_60deg*sin(var(--light-pitch)))]',
)
const action = cx(
  'pointer-events-auto inline-flex min-h-11 items-center justify-center gap-2 rounded-md border px-3.5 py-2 font-medium',
  focusRing,
)
const primaryAction = cx(
  action,
  'border-neutral-800 bg-neutral-800 text-white hover:border-neutral-700 hover:bg-neutral-700',
  'dark:border-blue-300 dark:bg-blue-300 dark:text-night-page dark:hover:border-blue-200 dark:hover:bg-blue-200',
)
const secondaryAction = cx(
  action,
  'border-neutral-200 bg-neutral-50 hover:border-neutral-300 hover:bg-neutral-100',
  'dark:border-night-border dark:bg-night-panel dark:text-night-primary dark:hover:border-night-border dark:hover:bg-night-inset',
)

type CardSurface = HTMLAnchorElement | HTMLButtonElement

const dragSlop = 6
const flipAngle = 50

function dragAngle(delta: number, size: number) {
  const angle = (delta / size) * 70
  const distance = Math.abs(angle)
  if (distance <= flipAngle) return angle

  // Ease toward the next face instead of stopping at a fixed tilt.
  const remaining = 180 - flipAngle
  return (
    Math.sign(angle) *
    (180 - remaining * Math.exp((flipAngle - distance) / remaining))
  )
}

function tilt({
  isPrimary,
  pointerType,
  currentTarget,
  clientX,
  clientY,
}: PointerEvent<CardSurface>) {
  if (!isPrimary || pointerType !== 'mouse') return
  const { left, top, width, height } = currentTarget.getBoundingClientRect()
  const x = (clientX - left) / width
  const y = (clientY - top) / height
  currentTarget.style.setProperty('--tilt-x', `${(0.5 - y) * 12}deg`)
  currentTarget.style.setProperty('--tilt-y', `${(x - 0.5) * 16}deg`)
}

function resetTilt(target: CardSurface) {
  for (const property of ['--tilt-x', '--tilt-y', '--drag-angle'])
    target.style.removeProperty(property)
  delete target.dataset.dragging
}

function describe({ name, login, card }: CardContributor, back: boolean) {
  if (!back) {
    const top = card.packages
      .slice(0, 7)
      .map(({ name, pullRequests }) => `${name}: ${pullRequests}`)
      .join('; ')
    return (
      `${name}, @${login}. ${card.pullRequests} merged pull requests since ${month.format(new Date(card.first))}. ` +
      `${card.additions.toLocaleString('en')} lines added and ${card.deletions.toLocaleString('en')} lines removed. ` +
      `${card.repositories.length} repositories and ${card.packages.length} packages. ` +
      (top
        ? `Top packages and their pull request counts: ${top}.`
        : 'No recorded package changes.')
    )
  }
  if (!card.pulls.length)
    return `${name} has no credited pull requests in the collection.`
  return card.pulls
    .map((pull, index) => {
      const label =
        card.pulls.length === 1 || index !== 0 ? 'First' : 'Most recent'
      return (
        `${label} pull request: ${pull.repo} #${pull.number}, ${pull.title}. Opened ${pull.createdAt.slice(0, 10)}. ` +
        `${pull.state.toLowerCase()}, ${pull.changedFiles} files changed. ${pull.additions} lines added, ${pull.deletions} lines removed.`
      )
    })
    .join(' ')
}

export default function ContributorCard({
  person,
  clickToJump,
  revealFace,
  onPick,
  pickDisabled,
}: {
  person: CardContributor
  clickToJump?: boolean
  revealFace?: 'front' | 'back'
  onPick?: () => void
  pickDisabled?: boolean
}) {
  const reduceMotion = useReducedMotion()
  const [display, setDisplay] = useState({
    login: person.login,
    shuffled: false,
  })
  const entrance = useAnimationControls()
  useEffect(() => {
    if (display.shuffled) {
      void entrance.start(shuffleTo, reduceMotion ? instant : undefined)
    }
  }, [display, entrance, reduceMotion])
  const [turn, setTurn] = useState(0)
  const back = turn % 360 !== 0
  useEffect(() => {
    if (revealFace) {
      setTurn(value =>
        (value % 360 !== 0) === (revealFace === 'back') ? value : value + 180,
      )
    }
  }, [revealFace])
  const drag = useRef<{
    id: number
    x: number
    y: number
    width: number
    height: number
  }>()
  const didDrag = useRef(false)
  const [copyFeedback, setCopyFeedback] = useState<{
    result: 'success' | 'error'
    login: string
  }>()
  if (display.login !== person.login) {
    setDisplay({ login: person.login, shuffled: true })
    setTurn(0)
  }
  const copyResult =
    copyFeedback?.login === person.login ? copyFeedback.result : undefined
  useEffect(() => {
    if (!copyFeedback) return
    const timeout = window.setTimeout(() => setCopyFeedback(undefined), 3000)
    return () => window.clearTimeout(timeout)
  }, [copyFeedback])
  const copyLabel =
    copyResult === 'success'
      ? 'Link copied'
      : copyResult === 'error'
        ? 'Could not copy link. Try again'
        : 'Copy card link'
  const description = useId()
  const directory = profileDirectory(person.login)
  const nextSide = back ? 'package credits' : 'pull requests'

  function startDrag(event: PointerEvent<CardSurface>) {
    if (!event.isPrimary || event.button !== 0) return
    const { currentTarget, pointerId, clientX, clientY } = event
    const { width, height } = currentTarget.getBoundingClientRect()
    didDrag.current = false
    drag.current = {
      id: pointerId,
      x: clientX,
      y: clientY,
      width,
      height,
    }
    currentTarget.setPointerCapture(pointerId)
  }

  function moveDrag(event: PointerEvent<CardSurface>) {
    const start = drag.current
    if (!start) {
      if (!reduceMotion) tilt(event)
      return
    }
    if (start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!didDrag.current && Math.hypot(dx, dy) < dragSlop) return
    didDrag.current = true
    if (reduceMotion) return
    const target = event.currentTarget
    const angle = dragAngle(dx, start.width)
    const tiltScale = Math.min(1, (180 - Math.abs(angle)) / (180 - flipAngle))
    const pitch =
      (-60 / Math.PI) * Math.atan((3 * dy) / start.height) * tiltScale
    target.dataset.dragging = 'true'
    target.style.setProperty('--tilt-x', `${pitch}deg`)
    target.style.setProperty('--tilt-y', '0deg')
    target.style.setProperty('--drag-angle', `${angle}deg`)
  }

  function endDrag(event: PointerEvent<CardSurface>) {
    const start = drag.current
    if (!start || start.id !== event.pointerId) return
    drag.current = undefined
    resetTilt(event.currentTarget)
    if (event.type !== 'pointerup') return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.hypot(dx, dy) >= dragSlop) didDrag.current = true
    const angle = dragAngle(dx, start.width)
    if (Math.abs(angle) >= flipAngle) {
      setTurn(value => value + Math.sign(angle) * 180)
    }
  }

  function activateCard(event: MouseEvent<CardSurface>) {
    if (event.detail !== 0 && didDrag.current) {
      event.preventDefault()
      return
    }
    if (clickToJump) return
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const leftClick = event.detail !== 0 && event.clientX < left + width / 2
    setTurn(value => value + (leftClick ? -180 : 180))
  }

  const surface = {
    className:
      'group/card pointer-events-auto relative block w-full origin-top-left scale-[var(--card-scale,1)] touch-none select-none cursor-grab active:cursor-grabbing rounded-2xl focus-visible:outline-none',
    'aria-describedby': description,
    style: {
      '--card-half-depth': `${view.halfDepth}px`,
      '--card-view-pitch': `${view.pitch}deg`,
      '--card-view-yaw': `${view.yaw}deg`,
      '--card-view-roll': `${view.roll}deg`,
      '--card-radius': 'clamp(7px, 1.5vw, 19px)',
      '--turn': `${turn}deg`,
      '--reflection-strength': reflectionStrength,
      aspectRatio: cardAspectRatio,
      perspective: `${view.perspective}px`,
    } as CSSProperties,
    draggable: false,
    onClick: activateCard,
    onPointerDown: startDrag,
    onPointerMove: moveDrag,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onLostPointerCapture: endDrag,
    onPointerLeave: (event: PointerEvent<CardSurface>) => {
      if (!drag.current) resetTilt(event.currentTarget)
    },
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(
        new URL(directory, window.location.href).href,
      )
      setCopyFeedback({ result: 'success', login: person.login })
    } catch {
      setCopyFeedback({ result: 'error', login: person.login })
    }
  }

  // Keep the face shadow separate so it does not intersect the rim in 3D.
  const shadow = (
    <span className={cardTilt} aria-hidden='true'>
      <span className={cx(cardTurn, faceShadow)} />
    </span>
  )
  const faces = (
    <span className={cardTilt} aria-hidden='true'>
      <span className={cx(threeD, cardTurn)}>
        <span
          className={cx(
            horizontalRim,
            'top-0 [transform:translateY(-50%)_rotateX(90deg)]',
          )}
        />
        <span
          className={cx(
            horizontalRim,
            'top-full [transform:translateY(-50%)_rotateX(-90deg)]',
          )}
        />
        <span
          className={cx(
            verticalRim,
            'left-0 [transform:translateX(-50%)_rotateY(-90deg)]',
          )}
        />
        <span
          className={cx(
            verticalRim,
            'left-full [transform:translateX(-50%)_rotateY(90deg)]',
          )}
        />
        {cornerRim.map(style => (
          <span
            key={style.transform}
            className={rimAcrossDepth}
            style={style}
          />
        ))}
        <span
          className={cx(face, '[transform:translateZ(var(--card-half-depth))]')}
        >
          <span className={foil} />
          <img
            src={`${directory}/card-front.svg`}
            className='relative block size-full'
            alt=''
            width={cardWidth}
            height={cardHeight}
            draggable={false}
          />
        </span>
        <span
          className={cx(
            face,
            '[--face-yaw:180deg] [transform:rotateY(var(--face-yaw))_translateZ(var(--card-half-depth))]',
            '[--foil-width:85.47%] [--foil-skew:-33deg] [--foil-yaw-travel:1088%] [--foil-pitch-travel:559%]',
          )}
        >
          <span className={foil} />
          <img
            src={`${directory}/card-back.svg`}
            className='relative block size-full'
            alt=''
            width={cardWidth}
            height={cardHeight}
            draggable={false}
          />
        </span>
      </span>
    </span>
  )

  return (
    <div className='min-w-0'>
      {clickToJump ? (
        <motion.div
          key={person.login}
          initial={display.shuffled && !reduceMotion ? shuffleFrom : false}
          animate={entrance}
          transition={shuffle}
        >
          <Link
            {...surface}
            to={directory}
            aria-label={`View ${person.name}'s contribution record`}
          >
            {shadow}
            {faces}
          </Link>
        </motion.div>
      ) : (
        <button
          {...surface}
          type='button'
          aria-label={`Turn card to ${nextSide}`}
        >
          {shadow}
          {faces}
        </button>
      )}
      <span className='sr-only' id={description}>
        {describe(person, back)}
      </span>
      <div className='mt-[var(--card-actions-gap,5rem)] flex flex-wrap items-center justify-center gap-2 text-sm [transform:var(--card-actions-offset,none)]'>
        {onPick && (
          <button
            type='button'
            onClick={onPick}
            disabled={pickDisabled}
            aria-label='Pick a card'
            title='Pick a card'
            className={cx(secondaryAction, 'disabled:opacity-50')}
          >
            <Icon icon='solar:shuffle-linear' aria-hidden='true' />
          </button>
        )}
        <button
          type='button'
          onClick={() => setTurn(value => value + 180)}
          className={secondaryAction}
          aria-label={`Turn card to ${nextSide}`}
          aria-pressed={back}
        >
          <Icon icon='solar:refresh-linear' aria-hidden='true' />
        </button>
        {clickToJump ? (
          <Link
            to={directory}
            aria-label='Open profile'
            title='Open profile'
            className={primaryAction}
          >
            <Icon icon='solar:arrow-right-linear' aria-hidden='true' />
          </Link>
        ) : (
          <a
            href={`${directory}/card.pdf`}
            download={`compio-${person.login.toLowerCase()}.pdf`}
            aria-label='Download both sides as PDF'
            title='Download both sides as PDF'
            className={primaryAction}
          >
            <Icon icon='solar:download-linear' aria-hidden='true' />
          </a>
        )}
        <button
          type='button'
          onClick={copyLink}
          className={secondaryAction}
          aria-label={copyLabel}
          title={copyLabel}
        >
          {copyResult === 'success' ? (
            <Icon
              icon='solar:check-circle-linear'
              className='text-green-700 dark:text-green-400'
              aria-hidden='true'
            />
          ) : copyResult === 'error' ? (
            <Icon
              icon='solar:danger-circle-linear'
              className='text-red-700 dark:text-red-400'
              aria-hidden='true'
            />
          ) : (
            <Icon icon='solar:link-linear' aria-hidden='true' />
          )}
        </button>
      </div>
    </div>
  )
}
