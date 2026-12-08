import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const ROOT = resolve(import.meta.dirname, '..')

/**
 * Fail the build if anything from node_modules would be bundled.
 *
 * The panel reads React and Decky's components from the page (see
 * `src/index.tsx`), so the only code in the zip is Galleon's own, under MIT.
 * A stray value import of `react` or `@decky/ui` would quietly bundle a copy,
 * LGPL-2.1 in `@decky/ui`'s case, and this is what notices.
 */
export function ownCodeOnly(): Plugin {
  return {
    name: 'galleon:decky-own-code-only',
    generateBundle(_options, bundle) {
      const foreign = Object.values(bundle)
        .flatMap((chunk) => (chunk.type === 'chunk' ? Object.keys(chunk.modules) : []))
        .filter((id) => id.includes('/node_modules/') || id.startsWith('\0'))
      if (foreign.length > 0) {
        this.error(`the Decky panel would bundle code that is not Galleon's: ${foreign.join(', ')}`)
      }
    }
  }
}

export default defineConfig({
  root: import.meta.dirname,
  // The classic transform, aimed at Steam's own React: the automatic one
  // imports `react/jsx-runtime`, which would be bundled.
  esbuild: {
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment'
  },
  build: {
    outDir: resolve(ROOT, 'out/decky/dist'),
    emptyOutDir: true,
    // Steam's browser is a current Chromium; nothing older loads Decky.
    target: 'es2022',
    minify: false,
    lib: {
      entry: resolve(import.meta.dirname, 'src/index.tsx'),
      formats: ['es'],
      fileName: () => 'index.js'
    },
    rollupOptions: {
      output: { exports: 'default' }
    }
  },
  plugins: [ownCodeOnly()]
})
