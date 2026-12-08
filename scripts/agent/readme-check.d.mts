// The shape of readme-check.mjs, for the TypeScript that tests it.

export interface FencedBlock {
  line: number
  lang: string
  body: string[]
  marker: string
}

export function fencedBlocks(markdown: string): FencedBlock[]
export function commandsOf(body: string[]): string[]
export function exercises(text: string, command: string): boolean
export function commandProblems(
  file: string,
  markdown: string,
  read?: (path: string) => string
): string[]
export function anchorsOf(markdown: string): Set<string>
export function linksOf(markdown: string): { line: number; target: string }[]
export function linkProblems(file: string, markdown: string): string[]
export function externalLinks(markdown: string): string[]
