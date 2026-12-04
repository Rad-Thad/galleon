// A stand-in for mpv in tests: it takes mpv's options, serves the JSON IPC
// socket mpv would, and plays nothing. FAKE_MPV says how it behaves:
//   play      (default) answer commands, report time-pos from --start, quit on `quit`
//   fail      exit 2 at once, as mpv does for a file it cannot play
//   nosocket  never make a socket, and only die when signalled
//   stuck     serve the socket but ignore `quit`
//   deaf      never make a socket, and ignore SIGTERM too
import { createServer } from 'node:net'
import { writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const mode = process.env.FAKE_MPV ?? 'play'
// Ignoring SIGTERM comes before the arguments are written, so a test that
// waits for them knows the signal will be ignored.
if (mode === 'deaf') process.on('SIGTERM', () => {})
const record = process.env.FAKE_MPV_ARGS
if (record) writeFileSync(record, JSON.stringify(args))

process.stderr.write(`fake mpv ${mode}\n`)
if (mode === 'fail') {
  process.stderr.write('Failed to open the file.\n')
  process.exit(2)
}
if (mode === 'nosocket' || mode === 'deaf') {
  setInterval(() => {}, 1000)
} else {
  const start = Number(option('start') ?? 0)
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
        if (command[0] === 'quit') {
          if (mode === 'stuck') continue
          send({ request_id, error: 'success' })
          server.close()
          process.exit(0)
        }
        send({ request_id, error: 'success' })
        if (command[0] === 'observe_property' && command[2] === 'time-pos') {
          send({ event: 'property-change', id: command[1], name: 'time-pos', data: null })
          send({ event: 'property-change', id: command[1], name: 'time-pos', data: start + 12.5 })
        }
        if (command[0] === 'observe_property' && command[2] === 'pause') {
          send({ event: 'property-change', id: command[1], name: 'pause', data: true })
        }
      }
    })
  })
  server.listen(option('input-ipc-server'))
}
