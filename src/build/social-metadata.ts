const metadataMarker = '<!-- compio:metadata -->'

export const siteTitle = 'Compio | Completion-based async I/O for Rust'
export const siteDescription =
  'Compio is a completion-based asynchronous runtime for Rust.'

export function siteImage(origin: string) {
  return {
    url: new URL('/compio-og.png', origin).href,
    alt: 'Compio logo',
    width: 1200,
    height: 630,
  }
}

type SocialMetadata = {
  url: string
  title?: string
  description?: string
  profile?: { name: string; login: string }
  image: ReturnType<typeof siteImage>
}

export function socialMetadata({
  title = siteTitle,
  description = siteDescription,
  profile,
  url,
  image,
}: SocialMetadata) {
  const name = escapeHtml(title)
  const summary = escapeHtml(description)
  const canonical = escapeHtml(url)
  const imageUrl = escapeHtml(image.url)
  const alt = escapeHtml(image.alt)
  const structuredData = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': profile ? 'ProfilePage' : 'WebPage',
    name: title,
    description,
    url,
    inLanguage: 'en',
    image: image.url,
    mainEntity: profile && {
      '@type': 'Person',
      name: profile.name,
      alternateName: `@${profile.login}`,
      sameAs: `https://github.com/${encodeURIComponent(profile.login)}`,
    },
  }).replaceAll('<', '\\u003c')
  return `
<title>${name}</title>
<meta name="description" content="${summary}">
<link rel="canonical" href="${canonical}">
<meta property="og:site_name" content="Compio">
<meta property="og:locale" content="en_US">
<meta property="og:type" content="${profile ? 'profile' : 'website'}">
<meta property="og:title" content="${name}">
<meta property="og:description" content="${summary}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${imageUrl}">
<meta property="og:image:alt" content="${alt}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${image.width}">
<meta property="og:image:height" content="${image.height}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${name}">
<meta name="twitter:description" content="${summary}">
<meta name="twitter:image" content="${imageUrl}">
<meta name="twitter:image:alt" content="${alt}">
<script type="application/ld+json">${structuredData}</script>
`
}

type AppShell = (metadata: string) => string

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    char =>
      (
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        }) as Record<string, string>
      )[char],
  )
}

export function appShell(source: string): AppShell {
  const start = source.indexOf(metadataMarker)
  const end = start + metadataMarker.length
  if (start < 0 || source.includes(metadataMarker, end))
    throw new Error(
      'The app template must contain exactly one Compio metadata marker',
    )

  const prefix = source.slice(0, start)
  const suffix = source.slice(end)
  return metadata => `${prefix}${metadata}${suffix}`
}
