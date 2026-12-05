// A stand-in for mpv in tests: it takes mpv's options, serves the JSON IPC
// socket mpv would, and plays nothing. FAKE_MPV says how it behaves:
//   play      (default) answer commands, report time-pos from --start, quit on `quit`
//   fail      exit 2 at once, as mpv does for a file it cannot play
//   nosocket  never make a socket, and only die when signalled
//   stuck     serve the socket but ignore `quit`
//   deaf      never make a socket, and ignore SIGTERM too
//   unplayable  as play, but the file it is told to load ends at once with an error
//   ends      as play, but the file it is told to load ends at once, played to its end
//   refuses   as play, but refuse to set the request headers
//   redirects as play, but the file it is told to load first ends in a redirect
// FAKE_MPV_COMMANDS, when set, names a file each command is appended to as a JSON line.
// FAKE_MPV_FETCH, when set, has `loadfile` fetch the stream with the headers it was
// given, as mpv would, and time-pos follow only once the first bytes have come.
// A `log-file=` in $XDG_CONFIG_HOME/mpv/mpv.conf is written to as mpv writes its own;
// FAKE_MPV_STALL, when set, logs that playback waited for the stream once it was loaded.
import { createServer } from 'node:net'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const mode = process.env.FAKE_MPV ?? 'play'
// Ignoring SIGTERM comes before the arguments are written, so a test that
// waits for them knows the signal will be ignored.
if (mode === 'deaf') process.on('SIGTERM', () => {})
const record = process.env.FAKE_MPV_ARGS
if (record) writeFileSync(record, JSON.stringify(args))

const logFile = configuredLog()
const logLine = (line) => logFile && appendFileSync(logFile, `${line}\n`)
logLine('[   0.000][v][cplayer] fake mpv started')
process.stderr.write(`fake mpv ${mode}\n`)
if (mode === 'fail') {
  process.stderr.write('Failed to open the file.\n')
  process.exit(2)
}
if (mode === 'nosocket' || mode === 'deaf') {
  setInterval(() => {}, 1000)
} else {
  const start = Number(option('start') ?? 0)
  let headers = []
  let timePos = null
  const server = createServer((socket) => {
    let buffered = ''
    socket.setEncoding('utf8')
    const send = (message) => socket.write(`${JSON.stringify(message)}\n`)
    socket.on('data', (chunk) => {
      buffered += chunk
      let newline = buffered.indexOf('\n')
      while (newline !== -1) {
        const { command, request_id } = JSON.parse(buffered.slice(0, newline))
        buffered = buffered.slice(newline + 1)
        newline = buffered.indexOf('\n')
        if (process.env.FAKE_MPV_COMMANDS) {
          appendFileSync(process.env.FAKE_MPV_COMMANDS, `${JSON.stringify(command)}\n`)
        }
        if (command[0] === 'set_property' && mode === 'refuses') {
          send({ request_id, error: 'property unavailable' })
          continue
        }
        if (command[0] === 'set_property' && command[1] === 'http-header-fields') {
          headers = command[2]
        }
        if (command[0] === 'loadfile' && process.env.FAKE_MPV_STALL) {
          logLine(
            '[   5.895][v][cplayer] Enter buffering (buffer went from 100% -> 0%) [0.000000s].'
          )
        }
        if (command[0] === 'loadfile' && process.env.FAKE_MPV_FETCH) {
          void firstBytes(command[1], headers).then((ok) => {
            if (ok && timePos !== null) {
              send({ event: 'property-change', id: timePos, name: 'time-pos', data: start + 12.5 })
            }
          })
        }
        if (command[0] === 'quit') {
          if (mode === 'stuck') continue
          send({ request_id, error: 'success' })
          server.close()
          process.exit(0)
        }
        send({ request_id, error: 'success' })
        if (command[0] === 'loadfile' && mode === 'unplayable') {
          send({ event: 'end-file', reason: 'error', file_error: 'loading failed' })
        }
        if (command[0] === 'loadfile' && mode === 'redirects') {
          send({ event: 'end-file', reason: 'redirect' })
        }
        if (command[0] === 'loadfile' && mode === 'ends') {
          send({ event: 'end-file', reason: 'eof' })
        }
        if (command[0] === 'observe_property' && command[2] === 'time-pos') {
          timePos = command[1]
          send({ event: 'property-change', id: command[1], name: 'time-pos', data: null })
          if (!process.env.FAKE_MPV_FETCH) {
            send({ event: 'property-change', id: command[1], name: 'time-pos', data: start + 12.5 })
          }
        }
        if (command[0] === 'observe_property' && command[2] === 'pause') {
          send({ event: 'property-change', id: command[1], name: 'pause', data: true })
        }
      }
    })
  })
  server.listen(option('input-ipc-server'))
}

// The log file mpv.conf names, with `~~/` as mpv's own folder, as mpv reads it.
function configuredLog() {
  const folder = join(
    process.env.XDG_CONFIG_HOME ?? join(process.env.HOME ?? '/', '.config'),
    'mpv'
  )
  let conf = ''
  try {
    conf = readFileSync(join(folder, 'mpv.conf'), 'utf8')
  } catch {
    return null
  }
  const line = conf.split('\n').find((l) => l.startsWith('log-file='))
  if (!line) return null
  const path = line.slice('log-file='.length).trim()
  return path.startsWith('~~/') ? join(folder, path.slice(3)) : path
}

// Reads the start of the stream and lets the rest go; false when it was refused.
async function firstBytes(url, headerLines) {
  const headers = Object.fromEntries(
    headerLines.map((line) => [
      line.slice(0, line.indexOf(':')),
      line.slice(line.indexOf(':') + 1).trim()
    ])
  )
  const controller = new AbortController()
  try {
    const response = await fetch(url, { headers, signal: controller.signal })
    if (!response.ok) return false
    const reader = response.body.getReader()
    await reader.read()
    controller.abort()
    return true
  } catch {
    return false
  }
}
