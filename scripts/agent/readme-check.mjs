#!/usr/bin/env node
//
// The README guard (M8-05): what the player reads either works or says where
// it does not.
//
// - Every shell block carries a marker on the line before it:
//     <!-- commands: ci: <file>[, <file>…] -->
//       each command in the block is in one of those files, verbatim or
//       declared there on a `README: <command>` line beside the test that
//       runs it, so CI is what proves it;
//     <!-- commands: device-only: <why> -->
//       it only means something on the player's own machine.
// - Every link and image in the README leads somewhere: a relative path to a
//   file in the repository, a `#fragment` to a heading of the file it names,
//   and a link into this repository on github.com to a file or workflow that
//   exists. With `--online`, every other web link is fetched too, which the
//   nightly does; pull requests stay offline.
//
// Usage: node scripts/agent/readme-check.mjs [--online] [file.md …]
// (default README.md). Exits 1 with one line per problem.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = resolve(import.meta.dirname, '..', '..')

/** The fence languages that hold commands someone types. */
const SHELL = new Set(['bash', 'sh', 'shell', 'console', 'zsh'])

/** This repository on github.com, whose links are checked against the tree. */
const REPO_URL = 'https://github.com/Rad-Thad/galleon'

const MARKER = /^<!--\s*commands:\s*(ci|device-only):\s*(.*?)\s*-->$/

/** Every fenced block, with its language, first line number and marker. */
export function fencedBlocks(markdown) {
  const lines = markdown.split('\n')
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const open = /^(\s*)(`{3,}|~{3,})\s*([\w-]*)/.exec(lines[i])
    if (!open) continue
    const fence = open[2]
    let end = i + 1
    while (end < lines.length && !lines[end].trim().startsWith(fence)) end++
    let before = i - 1
    while (before >= 0 && lines[before].trim() === '') before--
    blocks.push({
      line: i + 1,
      lang: open[3].toLowerCase(),
      body: lines.slice(i + 1, end),
      marker: before >= 0 ? lines[before].trim() : ''
    })
    i = end
  }
  return blocks
}

/**
 * The commands of a shell block: each line with its trailing comment and a
 * `$ ` prompt taken off, blank lines and whole-line comments left out.
 */
export function commandsOf(body) {
  return body
    .map((line) =>
      line
        .replace(/^\s*\$\s+/, '')
        .replace(/\s+#.*$/, '')
        .trim()
    )
    .filter((line) => line !== '' && !line.startsWith('#'))
}

const squash = (text) => text.replace(/\s+/g, ' ').trim()

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Whether a file runs a command or declares that a test beside it does. The
 * command must end where a word does, so `npm run lint` is not found inside
 * `npm run lint:fix`.
 */
export function exercises(text, command) {
  const wanted = squash(command)
  const run = new RegExp(`(?:^|[\\s"'\`(;&|])${escape(wanted)}(?=$|[\\s"'\`);&|])`)
  return text.split('\n').some((line) => {
    const declared = /\bREADME:\s*(.+?)\s*$/.exec(line)
    return declared ? squash(declared[1]) === wanted : run.test(squash(line))
  })
}

/** Problems with the README's shell blocks. */
export function commandProblems(
  file,
  markdown,
  read = (path) => readFileSync(join(ROOT, path), 'utf8')
) {
  const problems = []
  for (const block of fencedBlocks(markdown)) {
    if (!SHELL.has(block.lang)) continue
    const where = `${file}:${block.line}`
    const marker = MARKER.exec(block.marker)
    if (!marker) {
      problems.push(
        `${where}: a ${block.lang} block with no <!-- commands: ci: … --> or <!-- commands: device-only: … --> marker before it`
      )
      continue
    }
    const [, kind, detail] = marker
    if (detail === '') {
      problems.push(`${where}: the ${kind} marker says nothing after the colon`)
      continue
    }
    if (kind === 'device-only') continue
    const files = detail
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
    const texts = []
    for (const name of files) {
      if (!existsSync(join(ROOT, name)) || !statSync(join(ROOT, name)).isFile()) {
        problems.push(`${where}: ${name} is not a file in the repository`)
        continue
      }
      texts.push(read(name))
    }
    for (const command of commandsOf(block.body)) {
      if (!texts.some((text) => exercises(text, command))) {
        problems.push(`${where}: "${command}" is in none of ${files.join(', ')}`)
      }
    }
  }
  return problems
}

/**
 * A heading's fragment as GitHub writes it: lower case, everything but
 * letters, digits, spaces, hyphens and underscores dropped (an emoji
 * included, so a heading led by one starts with a hyphen), spaces made
 * hyphens. Repeats get -1, -2 and so on.
 */
export function anchorsOf(markdown) {
  const seen = new Map()
  const anchors = new Set()
  let inFence = false
  for (const line of markdown.split('\n')) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence
    if (inFence) continue
    const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)
    if (!heading) continue
    const base = heading[1]
      .replace(/`/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, '')
      .replace(/ /g, '-')
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    anchors.add(count === 0 ? base : `${base}-${count}`)
  }
  return anchors
}

/** Every link target in a Markdown file: inline links, images and HTML src/href. */
export function linksOf(markdown) {
  const links = []
  let inFence = false
  markdown.split('\n').forEach((line, index) => {
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence
    if (inFence) return
    const text = line.replace(/`[^`]*`/g, '')
    for (const match of text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g))
      links.push({ line: index + 1, target: match[1] })
    for (const match of text.matchAll(/\b(?:src|href)="([^"]+)"/g))
      links.push({ line: index + 1, target: match[1] })
  })
  return links
}

function splitFragment(target) {
  const hash = target.indexOf('#')
  return hash < 0
    ? [target, '']
    : [target.slice(0, hash), decodeURIComponent(target.slice(hash + 1))]
}

/** Problems with the links that need no network to check. */
export function linkProblems(file, markdown) {
  const problems = []
  const here = dirname(join(ROOT, file))
  for (const { line, target } of linksOf(markdown)) {
    const where = `${file}:${line}`
    if (/^mailto:/i.test(target)) continue
    if (target.startsWith(`${REPO_URL}/`) || target === REPO_URL) {
      const rest = target.slice(REPO_URL.length).replace(/[?#].*$/, '')
      const blob = /^\/(?:blob|tree|raw)\/main\/(.+)$/.exec(rest)
      const workflow = /^\/actions\/workflows\/([^/]+\.ya?ml)$/.exec(rest)
      if (blob && !existsSync(join(ROOT, decodeURIComponent(blob[1]))))
        problems.push(`${where}: ${target} names ${blob[1]}, which is not in the repository`)
      if (workflow && !existsSync(join(ROOT, '.github', 'workflows', workflow[1])))
        problems.push(`${where}: ${target} names a workflow that does not exist`)
      continue
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue
    const [path, fragment] = splitFragment(target)
    const absolute = path === '' ? join(ROOT, file) : resolve(here, path)
    if (!absolute.startsWith(ROOT) || !existsSync(absolute)) {
      problems.push(`${where}: ${target} is not in the repository`)
      continue
    }
    if (fragment && /\.md$/i.test(absolute)) {
      const anchors = anchorsOf(readFileSync(absolute, 'utf8'))
      if (!anchors.has(fragment.toLowerCase()))
        problems.push(`${where}: ${target} names no heading in ${relative(ROOT, absolute)}`)
    }
  }
  return problems
}

/** Whether a link into this repository is checked against the tree offline. */
function inTree(target) {
  return /^\/(?:(?:blob|tree|raw)\/main\/|actions\/workflows\/)/.test(target.slice(REPO_URL.length))
}

/**
 * The web links `--online` fetches: every one not already checked against the
 * tree, this repository's releases and advisories pages included.
 */
export function externalLinks(markdown) {
  return [
    ...new Set(
      linksOf(markdown)
        .map(({ target }) => target)
        .filter(
          (target) =>
            /^https?:\/\//i.test(target) && !(target.startsWith(`${REPO_URL}/`) && inTree(target))
        )
    )
  ]
}

async function reachable(url) {
  for (const method of ['HEAD', 'GET']) {
    try {
      const response = await fetch(url, {
        method,
        redirect: 'follow',
        signal: AbortSignal.timeout(20_000),
        headers: { 'user-agent': 'galleon-readme-check' }
      })
      if (response.ok) return null
      if (method === 'GET') return `answered ${response.status}`
    } catch (error) {
      if (method === 'GET') return error instanceof Error ? error.message : String(error)
    }
  }
  return 'unreachable'
}

async function main(args) {
  const online = args.includes('--online')
  const files = args.filter((arg) => !arg.startsWith('--'))
  const problems = []
  for (const file of files.length > 0 ? files : ['README.md']) {
    const markdown = readFileSync(join(ROOT, file), 'utf8')
    problems.push(...commandProblems(file, markdown), ...linkProblems(file, markdown))
    if (online) {
      for (const url of externalLinks(markdown)) {
        const why = await reachable(url)
        if (why) problems.push(`${file}: ${url} ${why}`)
      }
    }
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`readme-check: ${problem}`)
    process.exit(1)
  }
  console.log(`readme-check: commands and links hold${online ? ', web links answered' : ''}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main(process.argv.slice(2))
}
