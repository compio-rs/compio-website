import { Icon } from '@iconify/react'
import { useEffect, useState } from 'react'

const themeKey = 'compio-theme'
const systemDark = '(prefers-color-scheme: dark)'

const modes = {
  auto: { name: 'Automatic', icon: 'gg:dark-mode', next: 'dark' },
  dark: { name: 'Dark', icon: 'ic:baseline-dark-mode', next: 'light' },
  light: {
    name: 'Light',
    icon: 'streamline-ultimate:light-mode-bright-dark-bold',
    next: 'auto',
  },
} as const

type Mode = keyof typeof modes

function applyTheme(dark: boolean) {
  const root = document.documentElement
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
  const themeColor = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  )
  if (themeColor?.dataset.darkColor)
    themeColor.content = dark ? themeColor.dataset.darkColor : '#ffffff'
}

export default function ThemeToggle({ className }: { className: string }) {
  const [mode, setMode] = useState<Mode>(() => {
    const saved = document.documentElement.dataset.theme
    return saved === 'light' || saved === 'dark' ? saved : 'auto'
  })
  const { name, icon, next } = modes[mode]

  useEffect(() => {
    const system = window.matchMedia(systemDark)
    function syncSystemTheme() {
      if (document.documentElement.dataset.theme) return
      applyTheme(system.matches)
    }
    syncSystemTheme()
    system.addEventListener('change', syncSystemTheme)
    return () => system.removeEventListener('change', syncSystemTheme)
  }, [])

  function toggleTheme() {
    const root = document.documentElement
    if (next === 'auto') delete root.dataset.theme
    else root.dataset.theme = next
    try {
      if (next === 'auto') localStorage.removeItem(themeKey)
      else localStorage.setItem(themeKey, next)
    } catch {
      // The change still applies to this page without storage.
    }
    applyTheme(
      next === 'dark' ||
        (next === 'auto' && window.matchMedia(systemDark).matches),
    )
    setMode(next)
  }

  const label = `Switch to ${modes[next].name.toLowerCase()} mode`
  return (
    <button
      type='button'
      aria-label={`${label}. Current mode: ${name.toLowerCase()}.`}
      title={label}
      onClick={toggleTheme}
      className={className}
    >
      <Icon icon={icon} aria-hidden='true' />
    </button>
  )
}
