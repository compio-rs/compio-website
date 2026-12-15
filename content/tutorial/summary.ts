import type { Page, Path, Section, Title } from '@/util/section'

export type { Page, Path, Section, Title }

const gettingStarted: Section[] = [
  ['Overview', '/tutorial/overview'],
  ['Setup', '/tutorial/setup'],
  ['Hello Compio', '/tutorial/hello-compio'],
]

const core: Section[] = [
  ['Buffers & Completion I/O', '/tutorial/buffers-and-io'],
  ['TCP & Spawning', '/tutorial/spawning'],
  ['Framing & HTTP Parsing', '/tutorial/framing'],
  ['Shared State', '/tutorial/shared-state'],
  ['Channels', '/tutorial/channels'],
  ['Select & Graceful Shutdown', '/tutorial/select-and-shutdown'],
  ['Scaling Across Cores', '/tutorial/multi-core'],
  ['Completion I/O in Depth', '/tutorial/async-in-depth'],
]

const ecosystem: Section[] = [
  ['TLS (HTTPS)', '/tutorial/tls'],
  ['HTTP Ecosystem: Cyper & Axum', '/tutorial/cyper'],
  ['Ecosystem Compatibility', '/tutorial/compat'],
  ['Native GUIs with Winio', '/tutorial/winio'],
]

const summary: Section[] = [
  [['Getting Started', null], gettingStarted],
  [['Building mini-static', null], core],
  [['Ecosystem & Interop', null], ecosystem],
]

export default summary
