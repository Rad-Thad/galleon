import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  anchorsOf,
  commandProblems,
  commandsOf,
  exercises,
  externalLinks,
  fencedBlocks,
  linkProblems,
  linksOf
} from './readme-check.mjs'

const fence = '```'

test('blocks are found with their language, line and the marker line before them', () => {
  const blocks = fencedBlocks(
    [
      '<!-- commands: device-only: by hand -->',
      '',
      `${fence}bash`,
      'ls',
      fence,
      '',
      `${fence}json`,
      '{}',
      fence
    ].join('\n')
  )
  assert.deepEqual(blocks, [
    { line: 3, lang: 'bash', body: ['ls'], marker: '<!-- commands: device-only: by hand -->' },
    { line: 7, lang: 'json', body: ['{}'], marker: fence }
  ])
})

test('commands lose prompts and trailing comments; comment lines and blanks are not commands', () => {
  assert.deepEqual(commandsOf(['$ npm test', '# a note', '', 'npm run lint   # quick']), [
    'npm test',
    'npm run lint'
  ])
})

test('a command is exercised verbatim, or by a README declaration, and never as a prefix', () => {
  assert.equal(exercises('      - run: npm run lint', 'npm run lint'), true)
  assert.equal(exercises('      - run: npm run lint:fix', 'npm run lint'), false)
  assert.equal(exercises('// README: curl -fsSL x | bash', 'curl  -fsSL x | bash'), true)
  // A declaration names one command, not every command it starts with.
  assert.equal(
    exercises('// README: curl -fsSL x | bash -s -- --nightly', 'curl -fsSL x | bash'),
    false
  )
})

function check(markdown: string, files: Record<string, string> = {}) {
  return commandProblems('README.md', markdown, (path: string) => files[path] ?? '')
}

test('a shell block needs a marker; other languages do not', () => {
  assert.deepEqual(check(`${fence}json\n{}\n${fence}\n`), [])
  assert.match(check(`${fence}bash\nls\n${fence}\n`)[0], /README.md:1: a bash block with no/)
  assert.match(check(`<!-- commands: ci: -->\n${fence}sh\nls\n${fence}\n`)[0], /says nothing/)
})

test('device-only needs a reason and nothing else', () => {
  assert.deepEqual(
    check(`<!-- commands: device-only: on the handheld -->\n${fence}bash\nrm -rf x\n${fence}\n`),
    []
  )
})

test('ci: each command must be in one of the named files, which must exist', () => {
  const block = `<!-- commands: ci: package.json, LICENSE -->\n${fence}bash\nnpm test\nnpm run nope\n${fence}\n`
  assert.deepEqual(check(block, { 'package.json': '"test": "npm test"' }), [
    'README.md:2: "npm run nope" is in none of package.json, LICENSE'
  ])
  assert.deepEqual(check(`<!-- commands: ci: no/such.ts -->\n${fence}bash\nls\n${fence}\n`), [
    'README.md:2: no/such.ts is not a file in the repository',
    'README.md:2: "ls" is in none of no/such.ts'
  ])
})

test('anchors follow GitHub: emoji dropped to a leading hyphen, code marks gone, repeats numbered', () => {
  const anchors = anchorsOf(
    [
      '## 📥 Install',
      '### Builds from the tip of `main`',
      '## Notes',
      '## Notes',
      `${fence}`,
      '## not a heading',
      fence
    ].join('\n')
  )
  assert.deepEqual([...anchors], ['-install', 'builds-from-the-tip-of-main', 'notes', 'notes-1'])
})

test('links are read from Markdown, images and HTML, never from code', () => {
  const links = linksOf(
    [
      '[a](CONTRIBUTING.md#x) ![b](site/img/home.webp "t")',
      '<img src="packaging/icon.png">',
      '`[c](nope.md)`',
      fence,
      '[d](no.md)',
      fence
    ].join('\n')
  )
  assert.deepEqual(links, [
    { line: 1, target: 'CONTRIBUTING.md#x' },
    { line: 1, target: 'site/img/home.webp' },
    { line: 2, target: 'packaging/icon.png' }
  ])
})

test('a relative link must lead to a file, and a fragment to a heading in it', () => {
  const markdown = [
    '## 📥 Install',
    '[ok](#-install) [file](LICENSE) [heading](CONTRIBUTING.md#getting-set-up)',
    '[gone](#nowhere) [missing](docs/nope.md) [badheading](CONTRIBUTING.md#nope) [out](../../etc/passwd)'
  ].join('\n')
  assert.deepEqual(linkProblems('README.md', markdown), [
    'README.md:3: #nowhere names no heading in README.md',
    'README.md:3: docs/nope.md is not in the repository',
    'README.md:3: CONTRIBUTING.md#nope names no heading in CONTRIBUTING.md',
    'README.md:3: ../../etc/passwd is not in the repository'
  ])
})

test('links into this repository on github.com are checked against the tree', () => {
  const markdown = [
    '[a](https://github.com/Rad-Thad/galleon/blob/main/install.sh)',
    '[b](https://github.com/Rad-Thad/galleon/blob/main/nope.sh)',
    '[c](https://github.com/Rad-Thad/galleon/actions/workflows/release.yml)',
    '[d](https://github.com/Rad-Thad/galleon/actions/workflows/pages.yml)',
    '[e](https://github.com/Rad-Thad/galleon/releases)'
  ].join('\n')
  assert.deepEqual(linkProblems('README.md', markdown), [
    'README.md:2: https://github.com/Rad-Thad/galleon/blob/main/nope.sh names nope.sh, which is not in the repository',
    'README.md:4: https://github.com/Rad-Thad/galleon/actions/workflows/pages.yml names a workflow that does not exist'
  ])
})

test('the web links fetched online are every one not checked against the tree, once each', () => {
  const markdown =
    '[a](https://romm.app) [b](https://romm.app) [c](https://github.com/Rad-Thad/galleon/releases) ' +
    '[d](LICENSE) [e](https://github.com/Rad-Thad/galleon/blob/main/install.sh)'
  assert.deepEqual(externalLinks(markdown), [
    'https://romm.app',
    'https://github.com/Rad-Thad/galleon/releases'
  ])
})
