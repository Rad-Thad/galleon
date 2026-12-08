import { StringDecoder } from 'node:string_decoder'

/**
 * The longest unfinished line kept while waiting for its end. A program that
 * prints without newlines would otherwise grow it for the whole session; a
 * line longer than this is dropped whole, as it is nothing a reader looks for.
 */
export const OUTPUT_LINE_MAX = 4096

/**
 * One output stream of a child, handed to `onLine` a complete line at a time.
 * A chunk can end mid-line or mid-character, so the decoder and the unfinished
 * line carry over to the next; `end` hands over what the stream left last.
 */
export function outputLines(onLine: (line: string) => void): {
  write: (chunk: Buffer) => void
  end: () => void
} {
  const decoder = new StringDecoder('utf8')
  let partial = ''
  let overlong = false
  const take = (text: string): void => {
    const lines = (partial + text).split('\n')
    partial = lines.pop() ?? ''
    for (const line of lines) {
      if (!overlong) onLine(line.replace(/\r$/, ''))
      overlong = false
    }
    if (partial.length > OUTPUT_LINE_MAX) {
      partial = ''
      overlong = true
    }
  }
  return {
    write: (chunk) => take(decoder.write(chunk)),
    end: () => {
      take(decoder.end())
      if (partial !== '' && !overlong) onLine(partial.replace(/\r$/, ''))
      partial = ''
      overlong = false
    }
  }
}
