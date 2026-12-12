import type { Page, Path, Section, Title } from '@/util/section'

export type { Page, Path, Section, Title }

const compio: Section[] = [
  ['Buffers', '/reference/compio/buffers'],
  ['IO', '/reference/compio/io'],
  [
    ['Driver', '/reference/compio/driver'],
    [
      ['IOCP', '/reference/compio/driver/iocp'],
      ['io-uring', '/reference/compio/driver/io-uring'],
      ['polling', '/reference/compio/driver/polling'],
    ],
  ],
  ['Runtime', '/reference/compio/runtime'],
  ['Dispatcher', '/reference/compio/dispatcher'],
  [
    ['File system', '/reference/compio/fs'],
    [
      ['File', '/reference/compio/fs/file'],
      ['Pipe', '/reference/compio/fs/pipe'],
      ['Standard IO', '/reference/compio/fs/stdio'],
      ['Utils', '/reference/compio/fs/utils'],
    ],
  ],
  [
    ['Networking', '/reference/compio/net'],
    [
      ['Sockets', '/reference/compio/net/sockets'],
      ['Asynchronous resolve', '/reference/compio/net/resolve'],
      ['Ready-based socket', '/reference/compio/net/poll'],
    ],
  ],
  ['Signal', '/reference/compio/signal'],
  ['Process', '/reference/compio/process'],
  ['TLS', '/reference/compio/tls'],
  ['WebSocket', '/reference/compio/ws'],
  // [['QUIC', 'compio/quic'], [['HTTP 3', 'compio/quic/http3']]], // TODO(@AsakuraMizu): Write this
]

const cyper: Section[] = [
  ['Core', '/reference/cyper/core'],
  ['HTTP client', '/reference/cyper/client'],
  ['HTTP server - Axum adaptor', '/reference/cyper/axum'],
]

const winio: Section[] = [
  ['Getting started', '/reference/winio/start'],
  ['Async GUI', '/reference/winio/async'],
  ['Component', '/reference/winio/component'],
  ['Layout', '/reference/winio/layout'],
  ['Handle', '/reference/winio/handle'],
  ['Widgets', '/reference/winio/widgets'],
]

const summary: Section[] = [
  ['Preface', '/reference/preface'],
  [['Compio', null], compio],
  [['Cyper', null], cyper],
  [['WinIO', null], winio],
]

export default summary
