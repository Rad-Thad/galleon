import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  EXIT,
  LIST_WAITS_MS,
  ROTATE_COMMENTS,
  STALE_MINUTES,
  TITLE,
  fold,
  lockIssues,
  main,
  parseEvent,
  repoFrom,
  IO,
  runName,
  statusText,
  type LockIo
} from './lock.mjs'

/**
 * The run lock is all that keeps two agent runs from pushing over each other
 * (ADR 0013), and GitHub enforces none of it. So it is held here against a
 * fake of the REST API that pages comments the way GitHub does: two runs that
 * start together must agree on one winner, a run that lost the lock must write
 * nothing, and nobody but the agent's own login may move it.
 */

const ME = 'galleon-agent'
const STRANGER = 'someone-else'
const REPO = 'owner/galleon'
const START = Date.parse('2026-12-02T16:00:00Z')
const MINUTE = 60_000

interface FakeIssue {
  number: number
  title: string
  author: string
  created: string
  open: boolean
  comments: { author: string; created: string; body: string }[]
}

/** GitHub as far as lock.mjs sees it, through the `gh api` arguments it passes. */
class FakeGitHub {
  clock = START
  issues: FakeIssue[] = []
  writes: string[][] = []
  /** Runs once, just before the next comment or issue is posted, to model a race. */
  beforeWrite: (() => void) | null = null
  /** How long after a create, in milliseconds, the issue list still leaves the new issue out, as GitHub's can. */
  listLagMs = 0
  /** Every wait lock.mjs asked for, in milliseconds. */
  sleeps: number[] = []
  private lagging: { number: number; until: number } | null = null

  issue(author = ME, created = this.clock): FakeIssue {
    const issue: FakeIssue = {
      number: this.issues.length + 1,
      title: TITLE,
      author,
      created: new Date(created).toISOString(),
      open: true,
      comments: []
    }
    this.issues.push(issue)
    return issue
  }

  say(issue: FakeIssue, body: string, author = ME) {
    issue.comments.push({ author, created: new Date(this.clock).toISOString(), body })
  }

  advance(minutes: number) {
    this.clock += minutes * MINUTE
  }

  gh = (args: readonly string[]): string => {
    const paginate = args[0] === '--paginate'
    const rest = paginate ? args.slice(1) : args
    if (rest[0] === 'user') return `${ME}\n`
    if (rest[0] === '--method') {
      const hook = this.beforeWrite
      this.beforeWrite = null
      hook?.()
      this.writes.push([...rest])
      return this.write(rest)
    }
    const url = new URL(rest[0], 'https://api.invalid/')
    const pageSize = Number(url.searchParams.get('per_page') ?? 30)
    const pages = (items: string[]) => (paginate ? items : items.slice(0, pageSize))
    const comments = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/.exec(url.pathname)
    if (comments) {
      const issue = this.find(Number(comments[1]))
      return pages(issue.comments.map((c) => JSON.stringify([c.author, c.created, c.body]))).join(
        '\n'
      )
    }
    assert.equal(url.searchParams.get('creator'), ME)
    const hidden =
      this.lagging !== null && this.clock < this.lagging.until ? this.lagging.number : null
    return pages(
      this.issues
        .filter((issue) => issue.open && issue.author === ME && issue.number !== hidden)
        .toReversed()
        .map((issue) =>
          JSON.stringify([issue.number, issue.title, issue.author, issue.created, false])
        )
    ).join('\n')
  }

  private write(args: readonly string[]): string {
    const [, method, path, , field] = args
    const value = field.slice(field.indexOf('=') + 1)
    const comment = /issues\/(\d+)\/comments$/.exec(path)
    if (comment) {
      this.say(this.find(Number(comment[1])), value)
      return '{}'
    }
    if (method === 'PATCH') {
      this.find(Number(/issues\/(\d+)$/.exec(path)![1])).open = false
      return '{}'
    }
    const created = this.issue()
    this.lagging = { number: created.number, until: this.clock + this.listLagMs }
    return `${created.number}\n`
  }

  find(number: number): FakeIssue {
    return this.issues.find((issue) => issue.number === number)!
  }

  /** Runs lock.mjs as `run` would, returning its exit code and what it printed. */
  lock(command: string, run: string, ...extra: string[]) {
    const out: string[] = []
    const io: LockIo = {
      gh: this.gh,
      now: () => this.clock,
      sleep: (ms) => {
        this.sleeps.push(ms)
        this.clock += ms
      },
      env: {},
      repo: () => REPO,
      log: (text) => out.push(text),
      error: (text) => out.push(text)
    }
    const code = main([command, '--run', run, ...extra], io)
    return { code, out: out.join('\n') }
  }

  bodies(issue: FakeIssue) {
    return issue.comments.map((c) => c.body)
  }
}

describe('the run lock', () => {
  test('a fresh acquire creates the lock issue and holds it', () => {
    const github = new FakeGitHub()
    assert.equal(github.lock('acquire', 'run-a').code, EXIT.ok)
    assert.equal(github.issues.length, 1)
    assert.deepEqual(github.bodies(github.issues[0]), ['held by run-a'])
    assert.equal(github.lock('check', 'run-a').code, EXIT.ok)
    assert.equal(github.lock('check', 'run-b').code, EXIT.lost)
  })

  test('another run is busy while the holder is fresh, and writes nothing', () => {
    const github = new FakeGitHub()
    github.lock('acquire', 'run-a')
    github.advance(STALE_MINUTES)
    const writes = github.writes.length
    const result = github.lock('acquire', 'run-b')
    assert.equal(result.code, EXIT.busy)
    assert.match(result.out, /run-a holds the lock/)
    assert.equal(github.writes.length, writes)
  })

  test('a stale holder is taken over, and then has lost it: it can write nothing', () => {
    const github = new FakeGitHub()
    github.lock('acquire', 'run-a')
    github.advance(STALE_MINUTES + 1)
    assert.equal(github.lock('acquire', 'run-b').code, EXIT.ok)
    assert.equal(github.issues[0].comments.at(-1)!.body, 'held by run-b\ntaking over from run-a')
    const writes = github.writes.length
    for (const command of ['check', 'refresh', 'release'])
      assert.equal(github.lock(command, 'run-a').code, EXIT.lost, command)
    assert.equal(github.writes.length, writes)
    assert.equal(github.lock('check', 'run-b').code, EXIT.ok)
  })

  test('two runs that acquire together both comment; only the earlier wins and keeps it', () => {
    const github = new FakeGitHub()
    github.issue()
    let first = -1
    // run-b has read an empty lock; before its comment lands, run-a acquires.
    github.beforeWrite = () => {
      first = github.lock('acquire', 'run-a').code
    }
    const second = github.lock('acquire', 'run-b').code
    assert.equal(first, EXIT.ok)
    assert.equal(second, EXIT.busy)
    assert.deepEqual(github.bodies(github.issues[0]), [
      'held by run-a',
      'held by run-b',
      'released by run-b'
    ])
    github.advance(30)
    assert.equal(github.lock('check', 'run-a').code, EXIT.ok)
    assert.equal(github.lock('refresh', 'run-a').code, EXIT.ok)
    assert.equal(github.lock('check', 'run-b').code, EXIT.lost)
  })

  test('a refresh keeps the lock past the time the first hold would have gone stale', () => {
    const github = new FakeGitHub()
    github.lock('acquire', 'run-a')
    github.advance(60)
    assert.equal(github.lock('refresh', 'run-a').code, EXIT.ok)
    github.advance(60)
    assert.equal(github.lock('acquire', 'run-b').code, EXIT.busy)
    assert.equal(github.lock('check', 'run-a').code, EXIT.ok)
  })

  test("a stranger's comments and issues never move the lock", () => {
    const github = new FakeGitHub()
    github.issue(STRANGER, START - 60 * MINUTE)
    github.lock('acquire', 'run-a')
    const lock = github.issues[1]
    github.say(lock, 'released by run-a', STRANGER)
    github.say(lock, 'held by intruder', STRANGER)
    assert.equal(github.lock('check', 'run-a').code, EXIT.ok)
    assert.equal(github.lock('acquire', 'intruder').code, EXIT.busy)
    assert.ok(github.issues[0].open)
  })

  test('every page of comments is read, so the holder comes from the last one', () => {
    const github = new FakeGitHub()
    const lock = github.issue()
    for (let n = 0; n < 125; n += 1) {
      github.say(lock, `held by old-${n}`)
      github.say(lock, `released by old-${n}`)
    }
    github.say(lock, 'held by run-z')
    assert.ok(lock.comments.length > 100)
    assert.equal(github.lock('check', 'run-z').code, EXIT.ok)
    assert.equal(github.lock('acquire', 'run-a').code, EXIT.busy)
  })

  test('of several lock issues the oldest is the lock, and acquire closes the others', () => {
    const github = new FakeGitHub()
    const oldest = github.issue(ME, START - 10 * MINUTE)
    const newer = github.issue()
    github.say(newer, 'held by run-x')
    assert.equal(github.lock('acquire', 'run-a').code, EXIT.ok)
    assert.ok(oldest.open)
    assert.ok(!newer.open)
    assert.deepEqual(github.bodies(oldest), ['held by run-a'])
  })

  test('a run that creates the lock as another does uses the oldest and closes its own', () => {
    const github = new FakeGitHub()
    github.beforeWrite = () => {
      github.issue(ME, START - MINUTE)
    }
    assert.equal(github.lock('acquire', 'run-a').code, EXIT.ok)
    const [theirs, mine] = github.issues
    assert.ok(theirs.open)
    assert.ok(!mine.open)
    assert.deepEqual(github.bodies(theirs), ['held by run-a'])
  })

  test('after a release another run acquires without taking over', () => {
    const github = new FakeGitHub()
    github.lock('acquire', 'run-a')
    assert.equal(github.lock('release', 'run-a').code, EXIT.ok)
    assert.equal(github.lock('release', 'run-a').code, EXIT.lost)
    assert.equal(github.lock('acquire', 'run-b').code, EXIT.ok)
    assert.deepEqual(github.bodies(github.issues[0]), [
      'held by run-a',
      'released by run-a',
      'held by run-b'
    ])
  })

  test('with no lock issue nothing holds it, and check or status write nothing', () => {
    const github = new FakeGitHub()
    assert.equal(github.lock('check', 'run-a').code, EXIT.lost)
    assert.deepEqual(github.lock('status', 'run-a'), { code: EXIT.ok, out: 'no lock issue' })
    assert.equal(github.writes.length, 0)
  })

  test('status names the holder, its last refresh and age, and the issue', () => {
    const github = new FakeGitHub()
    github.lock('acquire', 'run-a')
    github.advance(12)
    assert.equal(
      github.lock('status', 'run-b').out,
      `issue: #1\nholder: run-a\nlast refresh: 2026-12-02T16:00:00.000Z\nage: 12 min`
    )
    github.advance(STALE_MINUTES)
    assert.match(github.lock('status', 'run-b').out, /holder: run-a \(stale\)/)
    github.lock('acquire', 'run-b')
    github.lock('release', 'run-b')
    assert.equal(github.lock('status', 'run-b').out, 'issue: #1\nholder: none')
  })

  test('a refresh that lands after another run took the lock over reports lost', () => {
    const github = new FakeGitHub()
    github.lock('acquire', 'run-a')
    github.advance(STALE_MINUTES - 1)
    // run-a has read itself as the holder; before its refresh lands, the hold
    // goes stale and run-b takes over.
    github.beforeWrite = () => {
      github.advance(2)
      assert.equal(github.lock('acquire', 'run-b').code, EXIT.ok)
    }
    const result = github.lock('refresh', 'run-a')
    assert.equal(result.code, EXIT.lost)
    assert.match(result.out, /holder: run-b/)
    assert.equal(github.lock('check', 'run-b').code, EXIT.ok)
    assert.equal(github.lock('check', 'run-a').code, EXIT.lost)
  })

  test('a lock issue the list does not show yet is listed again after a wait', () => {
    const github = new FakeGitHub()
    github.listLagMs = 1
    assert.equal(github.lock('acquire', 'run-a').code, EXIT.ok)
    assert.deepEqual(github.bodies(github.issues[0]), ['held by run-a'])
    assert.deepEqual(github.sleeps, LIST_WAITS_MS.slice(0, 1))
  })

  test('a list that lags a create by seconds still lets the first acquire hold the lock (#408)', () => {
    const github = new FakeGitHub()
    const waited = LIST_WAITS_MS.reduce((sum, wait) => sum + wait, 0)
    github.listLagMs = waited
    assert.equal(github.lock('acquire', 'run-a').code, EXIT.ok)
    assert.equal(github.issues.length, 1)
    assert.deepEqual(github.bodies(github.issues[0]), ['held by run-a'])
    assert.deepEqual(github.sleeps, LIST_WAITS_MS)
    assert.equal(github.lock('check', 'run-a').code, EXIT.ok)
  })

  test('a run that creates the lock as another does, while the list lags, waits for its own issue and closes it as the duplicate', () => {
    const github = new FakeGitHub()
    github.listLagMs = LIST_WAITS_MS[0]
    github.beforeWrite = () => github.issue()
    assert.equal(github.lock('acquire', 'run-a').code, EXIT.ok)
    const [older, mine] = github.issues
    assert.deepEqual(github.sleeps, LIST_WAITS_MS.slice(0, 1))
    assert.deepEqual(github.bodies(older), ['held by run-a'])
    assert.deepEqual(github.bodies(mine), [])
    assert.equal(mine.open, false)
    assert.equal(github.lock('check', 'run-a').code, EXIT.ok)
  })

  test('a lock issue still missing from the list after every wait exits 2 cleanly', () => {
    const github = new FakeGitHub()
    github.listLagMs = LIST_WAITS_MS.reduce((sum, wait) => sum + wait, 0) + 1
    const result = github.lock('acquire', 'run-a')
    assert.equal(result.code, EXIT.usage)
    assert.equal(
      result.out,
      'lock.mjs: created lock issue #1, but the issue list does not show it yet'
    )
    assert.deepEqual(github.bodies(github.issues[0]), [])
    assert.deepEqual(github.sleeps, LIST_WAITS_MS)
  })

  test('an existing lock is never waited for', () => {
    const github = new FakeGitHub()
    github.issue()
    assert.equal(github.lock('acquire', 'run-a').code, EXIT.ok)
    assert.equal(github.lock('refresh', 'run-a').code, EXIT.ok)
    assert.equal(github.lock('release', 'run-a').code, EXIT.ok)
    assert.deepEqual(github.sleeps, [])
  })

  test(`a release closes a lock issue with more than ${ROTATE_COMMENTS} comments`, () => {
    const github = new FakeGitHub()
    const lock = github.issue()
    for (let n = 0; n < ROTATE_COMMENTS; n += 1) github.say(lock, 'a note', STRANGER)
    github.lock('acquire', 'run-a')
    assert.equal(lock.comments.length, ROTATE_COMMENTS + 1)
    assert.equal(github.lock('release', 'run-a').code, EXIT.ok)
    assert.equal(lock.comments.at(-1)!.body, 'released by run-a')
    assert.ok(!lock.open)
    assert.equal(github.lock('status', 'run-b').out, 'no lock issue')
    assert.equal(github.lock('acquire', 'run-b').code, EXIT.ok)
    assert.equal(github.issues.length, 2)
    assert.deepEqual(github.bodies(github.issues[1]), ['held by run-b'])
  })

  test(`a release keeps a lock issue with ${ROTATE_COMMENTS} comments open`, () => {
    const github = new FakeGitHub()
    const lock = github.issue()
    for (let n = 0; n < ROTATE_COMMENTS - 1; n += 1) github.say(lock, 'a note', STRANGER)
    github.lock('acquire', 'run-a')
    assert.equal(github.lock('release', 'run-a').code, EXIT.ok)
    assert.ok(lock.open)
  })

  test('an acquire whose lock issue was rotated while it commented stops and writes nothing more', () => {
    const github = new FakeGitHub()
    const lock = github.issue()
    github.say(lock, 'held by run-a')
    github.say(lock, 'released by run-a')
    // run-b has read the lock as free; before its comment lands, a release
    // rotates the issue.
    github.beforeWrite = () => {
      lock.open = false
    }
    const result = github.lock('acquire', 'run-b')
    assert.equal(result.code, EXIT.busy)
    assert.match(result.out, /lock moved from #1/)
    assert.equal(github.writes.length, 1)
    assert.equal(lock.comments.at(-1)!.body, 'held by run-b')
    assert.equal(github.lock('acquire', 'run-c').code, EXIT.ok)
    assert.deepEqual(github.bodies(github.issues[1]), ['held by run-c'])
  })

  test('an acquire whose lock issue turned out a duplicate stops and writes nothing more', () => {
    const github = new FakeGitHub()
    const mine = github.issue()
    // Before run-a's comment lands, an older lock issue shows up in the list.
    github.beforeWrite = () => {
      github.issue(ME, START - MINUTE)
    }
    assert.equal(github.lock('acquire', 'run-a').code, EXIT.busy)
    assert.deepEqual(github.bodies(mine), ['held by run-a'])
    assert.equal(github.writes.length, 1)
  })

  test('usage and API errors exit 2', () => {
    const github = new FakeGitHub()
    const io: LockIo = {
      gh: () => {
        throw new Error('HTTP 502')
      },
      now: () => START,
      sleep: () => {},
      env: {},
      repo: () => REPO,
      log: () => {},
      error: () => {}
    }
    assert.equal(main([], io), EXIT.usage)
    assert.equal(main(['steal', '--run', 'run-a'], io), EXIT.usage)
    assert.equal(main(['check'], io), EXIT.usage)
    assert.equal(main(['check', '--run', 'two words'], io), EXIT.usage)
    assert.equal(main(['acquire', '--run', '--repo', REPO], io), EXIT.usage)
    assert.equal(main(['status', '--run', '--repo', REPO], io), EXIT.usage)
    assert.equal(main(['check', '--run', 'run-a', '--repo', REPO], io), EXIT.usage)
    assert.equal(github.lock('status', 'run-a').code, EXIT.ok)
  })

  test('name prints the run name', () => {
    const out: string[] = []
    const io: LockIo = {
      gh: () => '',
      now: () => START,
      sleep: () => {},
      env: {},
      repo: () => REPO,
      log: (text) => out.push(text),
      error: () => {}
    }
    assert.equal(main(['name'], io), EXIT.ok)
    assert.equal(out.length, 1)
    assert.match(out[0], /^local-20261202T160000Z-[0-9a-f]{6}$/)
  })
})

describe('the run lock, decided', () => {
  test('a run is named by its cloud session, else by when it started, in UTC, and a random suffix', () => {
    const started = new Date('2026-12-02T16:01:28.512Z')
    assert.equal(
      runName({ CLAUDE_CODE_REMOTE_SESSION_ID: 'session_01abc' }, started),
      'session_01abc'
    )
    assert.equal(
      runName({ CLAUDE_CODE_REMOTE_SESSION_ID: '' }, started, () => '0a1b2c'),
      'local-20261202T160128Z-0a1b2c'
    )
  })

  test('two local runs started in the same second get different names', () => {
    const started = new Date('2026-12-02T16:01:28Z')
    const first = runName({}, started)
    const second = runName({}, started)
    assert.match(first, /^local-20261202T160128Z-[0-9a-f]{6}$/)
    assert.match(second, /^local-20261202T160128Z-[0-9a-f]{6}$/)
    assert.notEqual(first, second)
  })

  test('only an exact first line is an event; later lines are free text', () => {
    assert.deepEqual(parseEvent('held by run-a\r\ntaking over from run-b'), {
      kind: 'held',
      run: 'run-a'
    })
    assert.deepEqual(parseEvent('released by run-a'), { kind: 'released', run: 'run-a' })
    assert.equal(parseEvent(' held by run-a'), null)
    assert.equal(parseEvent('held by run a'), null)
    assert.equal(parseEvent('backing off'), null)
    assert.equal(parseEvent(null), null)
  })

  test('lock issues are the agent’s own, by title, not pull requests, oldest first', () => {
    const at = (minute: number) => new Date(START + minute * MINUTE).toISOString()
    const issues = [
      { number: 9, title: TITLE, author: ME, created: at(5), pull: false },
      { number: 4, title: TITLE, author: ME, created: at(5), pull: false },
      { number: 3, title: TITLE, author: ME, created: at(9), pull: false },
      { number: 2, title: TITLE, author: STRANGER, created: at(0), pull: false },
      { number: 1, title: TITLE, author: ME, created: at(0), pull: true },
      { number: 5, title: `${TITLE}s`, author: ME, created: at(0), pull: false }
    ]
    assert.deepEqual(
      lockIssues(issues, ME).map((issue) => issue.number),
      [4, 9, 3]
    )
  })

  test('a loser’s release does not free the holder; the holder’s own does', () => {
    const at = (minute: number) => new Date(START + minute * MINUTE).toISOString()
    const comment = (minute: number, body: string) => ({ author: ME, created: at(minute), body })
    const comments = [
      comment(0, 'held by a'),
      comment(0, 'held by b'),
      comment(1, 'released by b'),
      comment(2, 'not an event')
    ]
    assert.deepEqual(fold(comments, ME), { holder: 'a', refreshed: START })
    assert.deepEqual(fold([...comments, comment(3, 'released by a')], ME), {
      holder: null,
      refreshed: null
    })
  })

  test('the repository comes from the origin remote, over SSH or HTTPS', () => {
    assert.equal(repoFrom('git@github.com:owner/galleon.git\n'), REPO)
    assert.equal(repoFrom('https://github.com/owner/galleon'), REPO)
  })

  test('on the command line the repository is read from this checkout', () => {
    assert.match(IO.repo(), /^[^/\s]+\/[^/\s]+$/)
  })

  test('on the command line a wait blocks for at least the time asked', () => {
    const started = performance.now()
    IO.sleep(20)
    assert.ok(performance.now() - started >= 19)
  })

  test('status of a lock nobody holds', () => {
    assert.equal(statusText({ holder: null, refreshed: null }, 7, START), 'issue: #7\nholder: none')
  })
})
