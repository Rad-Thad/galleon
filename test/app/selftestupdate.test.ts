import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import { RUN_CHECKS, SUMMARY_FILE, type Summary } from '../../src/main/selftest.ts'
import {
  READY_SHOT,
  REHEARSAL_DIR,
  UPDATE_CHECK,
  UPDATE_SOURCE_VARIABLE
} from '../../src/main/selftestupdate.ts'
import { EXIT_TIMEOUT_MS, REQUEST, runWithRequest } from './selftestrun.ts'
import { startFakeRomm } from './server.ts'

/**
 * `update.verify` (M0-13, M3-09) in the built app's self-test, against a
 * release served here in place of the canary: the image is verified and a
 * corrupted copy refused, then Settings shows the staged update's notice,
 * which under Steam has to say to quit and press Play again.
 */

const ARCH = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
const IMAGE = `Galleon-${ARCH}.AppImage`

interface Release {
  url: string
  asked: string[]
  close: () => Promise<void>
}

async function serveRelease(): Promise<Release> {
  const body = randomBytes(64 * 1024)
  const sums = `${createHash('sha256').update(body).digest('hex')}  ${IMAGE}\n`
  const asked: string[] = []
  let base = ''
  const server: Server = createServer((req, res) => {
    asked.push(req.url ?? '')
    if (req.url === '/canary.json') {
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          tag_name: 'canary',
          assets: [
            { name: IMAGE, browser_download_url: `${base}/${IMAGE}`, size: body.length },
            { name: 'SHA256SUMS', browser_download_url: `${base}/SHA256SUMS`, size: sums.length }
          ]
        })
      )
    } else if (req.url === '/SHA256SUMS') {
      res.end(sums)
    } else if (req.url === `/${IMAGE}`) {
      res.setHeader('Content-Length', body.length)
      res.end(body)
    } else {
      res.statusCode = 404
      res.end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url: `${base}/canary.json`,
    asked,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  }
}

async function runCheck(env: Record<string, string>) {
  const server = await startFakeRomm()
  const release = await serveRelease()
  try {
    const { code, home, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, UPDATE_CHECK] },
      server,
      EXIT_TIMEOUT_MS,
      { [UPDATE_SOURCE_VARIABLE]: release.url, ...env }
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    const check = summary.checks.find((c) => c.id === UPDATE_CHECK)
    assert.ok(check, 'the check was reported')
    return { check, home, results, asked: release.asked }
  } finally {
    await release.close()
    await server.close()
  }
}

test('under Steam, update.verify passes and the staged notice says to quit and press Play again', async () => {
  const { check, home, results, asked } = await runCheck({ SteamGameId: '13497234567891234567' })
  assert.deepEqual([check.result, check.reason], ['pass', null], JSON.stringify(check))
  assert.deepEqual(asked, ['/canary.json', '/SHA256SUMS', `/${IMAGE}`])
  assert.equal(check.metrics.image, IMAGE)
  assert.equal(check.metrics.steam, 1)
  assert.equal(check.metrics.quitExplained, 1)
  assert.equal(check.metrics.restartOffered, 0)
  assert.equal(check.metrics.quitOffered, 1)
  assert.deepEqual(check.evidence, [READY_SHOT])
  assert.equal(readFileSync(join(results, READY_SHOT)).subarray(1, 4).toString(), 'PNG')
  const rehearsal = join(home, REHEARSAL_DIR)
  assert.ok(!existsSync(rehearsal) || readdirSync(rehearsal).length === 0, 'the rehearsal was left')
})

test('outside Steam, the staged notice offers a restart, recorded and not judged', async () => {
  const { check } = await runCheck({})
  assert.deepEqual([check.result, check.reason], ['pass', null], JSON.stringify(check))
  assert.equal(check.metrics.steam, 0)
  assert.equal(check.metrics.quitExplained, 0)
  assert.equal(check.metrics.restartOffered, 1)
  assert.equal(check.metrics.quitOffered, 0)
  assert.deepEqual(check.evidence, [READY_SHOT])
})
