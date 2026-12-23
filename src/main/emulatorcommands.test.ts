import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSocket, type Socket } from 'node:dgram'
import type { EmulatorCommands } from '@config/emulators'
import { emulatorById } from '@config/emulators'
import { sendAction } from './emulatorcommands.ts'

/**
 * Commands to a running emulator, against a fake listener on loopback: what
 * arrives, in what order, and from where.
 */

interface Heard {
  text: string
  from: string
}

async function listener(): Promise<{ socket: Socket; port: number; heard: Heard[] }> {
  const socket = createSocket('udp4')
  const heard: Heard[] = []
  socket.on('message', (message, remote) => {
    heard.push({ text: message.toString('utf8'), from: remote.address })
  })
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve))
  return { socket, port: socket.address().port, heard }
}

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000
  while (!done() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5))
}

const COMMANDS: EmulatorCommands = {
  port: 1,
  actions: { 'next-disc': ['OPEN', 'NEXT', 'CLOSE'] },
  log: undefined
}

test('an action’s datagrams arrive in order, from loopback, with a pause between them', async () => {
  const { socket, port, heard } = await listener()
  try {
    const started = Date.now()
    assert.equal(await sendAction(COMMANDS, 'next-disc', { port, gapMs: 30 }), true)
    await until(() => heard.length === 3)
    assert.deepEqual(
      heard.map((h) => h.text),
      ['OPEN', 'NEXT', 'CLOSE']
    )
    assert.ok(heard.every((h) => h.from === '127.0.0.1'))
    assert.ok(Date.now() - started >= 60, 'two pauses between three datagrams')
  } finally {
    socket.close()
  }
})

test('an action the emulator does not declare sends nothing', async () => {
  const { socket, port, heard } = await listener()
  try {
    assert.equal(await sendAction({ port, actions: {}, log: undefined }, 'next-disc'), false)
    assert.equal(
      await sendAction({ port, actions: { 'next-disc': [] }, log: undefined }, 'next-disc'),
      false
    )
    await new Promise((r) => setTimeout(r, 50))
    assert.deepEqual(heard, [])
  } finally {
    socket.close()
  }
})

test('the descriptor’s own port is used unless one is given', async () => {
  const { socket, port, heard } = await listener()
  try {
    assert.equal(
      await sendAction({ port, actions: { 'next-disc': ['GO'] }, log: undefined }, 'next-disc'),
      true
    )
    await until(() => heard.length === 1)
    assert.deepEqual(
      heard.map((h) => h.text),
      ['GO']
    )
  } finally {
    socket.close()
  }
})

test('a send that cannot go is an error', async () => {
  await assert.rejects(() => sendAction(COMMANDS, 'next-disc', { port: 70000 }))
})

test('a missing or stopped Flatpak never falls back to the host listener', async () => {
  const controller = new AbortController()
  const flatpak = { pid: 4242, signal: controller.signal }
  assert.equal(await sendAction(COMMANDS, 'next-disc', { flatpak }), false)
  const commands = emulatorById('retroarch')!.commands!
  const sent: string[] = []
  const result = await sendAction(commands, 'next-disc', {
    flatpak,
    gapMs: 0,
    enter: async (args) => {
      sent.push(args.at(-1)!)
      controller.abort()
    }
  })
  assert.equal(result, false)
  assert.deepEqual(sent, ['DISK_EJECT_TOGGLE;127.0.0.1;55355'])
})

test('a failed Flatpak command stops the sequence', async () => {
  const commands = emulatorById('retroarch')!.commands!
  let attempts = 0
  await assert.rejects(
    sendAction(commands, 'next-disc', {
      flatpak: { pid: 4242, signal: new AbortController().signal },
      enter: async () => {
        attempts++
        throw new Error('instance gone')
      }
    }),
    /instance gone/
  )
  assert.equal(attempts, 1)
})

test('RetroArch changes disc with the tray open, as its network commands spell it', () => {
  const commands = emulatorById('retroarch')?.commands
  assert.deepEqual(commands?.actions['next-disc'], [
    'DISK_EJECT_TOGGLE',
    'DISK_NEXT',
    'DISK_EJECT_TOGGLE'
  ])
})
