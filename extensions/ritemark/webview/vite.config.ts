import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const enableSourceMaps = process.env.RITEMARK_WEBVIEW_SOURCEMAP === 'true'

// Two bundles from one source tree (Sprint 124 R3):
//   vite build               -> media/webview.js        every editor and panel
//   vite build --mode office -> media/office-preview.js the Office previews (Word, PowerPoint)
//                               and office-preview.NOTICES.txt, its third-party notices
// Keeping the Office renderers out of webview.js keeps them off every other
// view, and a Word tab loads ~1 MB instead of the whole editor bundle.
const BUNDLES = {
  webview: { input: 'src/main.tsx', name: 'webview' },
  office: { input: 'src/office/main.tsx', name: 'office-preview' },
} as const

const LICENSE_FILE = /^(licen[cs]e|copying|notice|third[-_]party[-_]notices)(\.|$)/i

/** The package folder a bundled module belongs to: the last `node_modules/<name>` in its path. */
function packageDirOf(id: string): string | null {
  // Rollup's module ids use forward slashes on Windows too, so match on '/' (path.sep there is '\\', and a
  // Windows build found no KaTeX at all, Sprint 145)
  const file = id.split('?')[0].replace(/\\/g, '/')
  const marker = '/node_modules/'
  const at = file.lastIndexOf(marker)
  if (at < 0) return null
  const rest = file.slice(at + marker.length).split('/')
  const nameParts = rest[0].startsWith('@') ? rest.slice(0, 2) : rest.slice(0, 1)
  return file.slice(0, at + marker.length) + nameParts.join('/')
}

/**
 * Sprint 186 (tasks.md L28): what webview.js carries that is not an npm package, credited before the packages.
 * The faces are CC0, which asks for nothing; the credit is the spec's (R10). The fonts are SIL OFL 1.1, whose
 * copyright notices and licence text travel with them (review of #1264); the copyright lines are the fonts' own
 * (branding/ATTRIBUTION.md, media/fonts/OFL.txt).
 */
function webviewAssets(): string {
  // #1302: a Windows checkout may give the file CRLF line endings; the notices are LF on every OS.
  const ofl = fs.readFileSync(path.resolve(__dirname, '../media/fonts/OFL.txt'), 'utf8').replace(/\r\n/g, '\n')
  const licence = ofl.slice(ofl.indexOf('SIL OPEN FONT LICENSE Version 1.1')).trim()
  return [
    'Assets in this bundle',
    '',
    'Notionists by Zoish - CC0 1.0 (public domain dedication) - https://heyzoish.gumroad.com/l/notionists',
    'The team faces (webview/src/components/ai-sidebar/team/faces.ts), rendered once with DiceBear 9.x and inlined.',
    '',
    'Sofia Sans 4.101 (SofiaSans-latin.woff2, SofiaSans-latin-ext.woff2) - SIL Open Font License 1.1',
    'Copyright 2019 The Sofia Sans Project Authors (https://github.com/lettersoup/Sofia-Sans)',
    '',
    'Ritemark Grid Sans and Ritemark Grid Serif (RitemarkGrid*.woff2) - SIL Open Font License 1.1',
    'Modified versions (Latin subsets, renamed as the licence asks) of:',
    'Carlito: Copyright 2013 The Carlito Project Authors (https://github.com/googlefonts/carlito), with Reserved Font Name "Carlito". Carlito is a trademark of tyPoland Lukasz Dziedzic.',
    'Caladea: Copyright 2012 The Caladea Project Authors (https://github.com/huertatipografica/Caladea). Caladea is a trademark of Carolina Giovagnoli & Andres Torresi.',
    '',
    licence,
  ].join('\n')
}

/** The MIT licence's standard text, for a package that declares MIT but ships no licence file (review of #1264). */
const MIT_TEXT = [
  'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:',
  '',
  'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.',
  '',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
].join('\n')

/** Who holds a package's copyright when it ships no licence file: its author, else its project's owner. */
const COPYRIGHT_OF_SCOPE: Record<string, string> = {
  '@tiptap/': 'Tiptap GmbH (https://github.com/ueberdosis/tiptap)',
  '@radix-ui/': 'WorkOS (https://github.com/radix-ui/primitives)',
}

function copyrightHolder(pkg: { name: string; author?: unknown; repository?: unknown }): string {
  const author = typeof pkg.author === 'string' ? pkg.author : (pkg.author as { name?: string } | undefined)?.name
  if (author) return author.replace(/\s*<[^>]*>/, '').trim()
  const scope = Object.keys(COPYRIGHT_OF_SCOPE).find((prefix) => pkg.name.startsWith(prefix))
  if (scope) return COPYRIGHT_OF_SCOPE[scope]
  const repo = typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository as { url?: string } | undefined)?.url
  return `the ${pkg.name} authors${repo ? ` (${repo.replace(/^git\+/, '')})` : ''}`
}

/** Code-unit order, never the machine's locale: a release built on another locale gets the same bytes. */
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

const NOTICE_HEADERS = {
  office: 'Third-party software in office-preview.js, the Ritemark Office preview (Word, PowerPoint).\nGenerated at build time from the packages the bundle contains.',
  webview: 'Third-party software in webview.js, the Ritemark editor and panels.\nGenerated at build time from the packages the bundle contains.',
} as const

/**
 * Sprint 125 (#285): the Office bundle carries third-party code whose licences
 * ask for their notices to travel with it — ECharts' Apache-2.0 NOTICE, and the
 * MPL-2.0 font decompressor inside the PowerPoint renderer (listed in the
 * renderer's own third-party notices). Written from what the bundle actually
 * contains, sorted, so it cannot drift and a rebuild does not change it.
 */
function thirdPartyNotices(outFile: string, kind: keyof typeof NOTICE_HEADERS) {
  return {
    name: 'ritemark-third-party-notices',
    generateBundle(this: { getModuleIds(): IterableIterator<string> }) {
      const dirs = new Set<string>()
      for (const id of this.getModuleIds()) {
        const dir = packageDirOf(id)
        if (dir && fs.existsSync(path.join(dir, 'package.json'))) dirs.add(dir)
      }
      // One section per package and version: nested copies of the same release are one entry.
      const byRelease = new Map<string, { name: string; text: string }>()
      for (const dir of dirs) {
        const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
        const release = `${pkg.name} ${pkg.version}`
        if (byRelease.has(release)) continue
        const license = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? 'see below'
        const texts = fs
          .readdirSync(dir)
          .filter((name) => LICENSE_FILE.test(name))
          .sort(byCodeUnit)
          .map((name) => fs.readFileSync(path.join(dir, name), 'utf8').replace(/\r\n/g, '\n').trim())
        // No licence file: the declared licence's standard text with the holder, or an explicit marker, never a
        // bare header (review of #1264).
        const fallback = texts.length > 0
          ? []
          : license === 'MIT'
            ? [`Copyright (c) ${copyrightHolder(pkg)}\n\n${MIT_TEXT}`]
            : [`Licence text not found in the package. Declared licence: ${license}.`]
        byRelease.set(release, { name: release, text: [`${release} (${license})`, ...texts, ...fallback].join('\n\n') })
      }
      const sections = [...byRelease.values()].sort((a, b) => byCodeUnit(a.name, b.name))
      const header = NOTICE_HEADERS[kind]
      const fixed = kind === 'webview' ? [webviewAssets()] : []
      fs.writeFileSync(outFile, `${[header, ...fixed, ...sections.map((s) => s.text)].join(`\n\n${'='.repeat(78)}\n\n`)}\n`)
    },
  }
}

/**
 * Sprint 138 (#481, R13): KaTeX's stylesheet and fonts as files in
 * `media/katex/`, loaded by the editor only when a document has math.
 * Inlined, they would add 400 KB (woff2 alone) to 1.5 MB (through this
 * config's font inlining) to every view (#107), so they are never imported.
 *
 * Copied from the one KaTeX the bundle holds: the build fails if the module
 * graph has two copies of `katex`, or one at another version than the pinned
 * dependency, since the stylesheet must match the code that typesets.
 */
function katexAssets(outDir: string) {
  return {
    name: 'ritemark-katex-assets',
    generateBundle(this: { getModuleIds(): IterableIterator<string>; error(message: string): never }) {
      const versions = new Map<string, string>()
      for (const id of this.getModuleIds()) {
        const dir = packageDirOf(id)
        if (!dir || path.basename(dir) !== 'katex') continue
        versions.set(dir, JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version)
      }
      const pinned = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')).dependencies.katex
      if (versions.size !== 1) {
        this.error(`webview.js must hold exactly one KaTeX; found ${versions.size}: ${[...versions].map(([dir, v]) => `${v} at ${dir}`).join(', ')}`)
      }
      const [[katexDir, version]] = [...versions]
      if (version !== pinned) {
        this.error(`webview.js holds KaTeX ${version}, but package.json pins ${pinned}; media/katex/ must match the code`)
      }

      const dist = path.join(katexDir, 'dist')
      const target = path.join(outDir, 'katex')
      fs.mkdirSync(path.join(target, 'fonts'), { recursive: true })
      // Each @font-face names only its woff2 file, so nothing else is ever requested.
      const css = fs.readFileSync(path.join(dist, 'katex.min.css'), 'utf8')
        .replace(/src:url\((fonts\/[^)]+\.woff2)\) format\("woff2"\)(?:,url\([^)]+\) format\("[^"]+"\))*/g, 'src:url($1) format("woff2")')
      if (/\.(woff|ttf)\)/.test(css)) this.error('katex.min.css still names a font that is not woff2')
      fs.writeFileSync(path.join(target, 'katex.min.css'), css)
      const faces = fs.readdirSync(path.join(dist, 'fonts')).filter(name => name.endsWith('.woff2')).sort()
      for (const face of faces) fs.copyFileSync(path.join(dist, 'fonts', face), path.join(target, 'fonts', face))
      for (const name of fs.readdirSync(path.join(target, 'fonts'))) {
        if (!faces.includes(name)) fs.unlinkSync(path.join(target, 'fonts', name))
      }
      fs.copyFileSync(path.join(katexDir, 'LICENSE'), path.join(target, 'LICENSE'))
      fs.writeFileSync(path.join(target, 'VERSION'), `${version}\n`)
    },
  }
}

export default defineConfig(({ mode }) => {
  const bundle = mode === 'office' ? BUNDLES.office : BUNDLES.webview
  const sourceMapPath = path.resolve(__dirname, `../media/${bundle.name}.js.map`)

  return {
    plugins: [
      react(),
      {
        name: 'ritemark-webview-sourcemap-cleanup',
        buildStart() {
          if (!enableSourceMaps && fs.existsSync(sourceMapPath)) {
            fs.unlinkSync(sourceMapPath)
          }
        },
      },
      // Sprint 186 (tasks.md L28): webview.js gets its notices too; it shipped with none before.
      mode === 'office'
        ? thirdPartyNotices(path.resolve(__dirname, '../media/office-preview.NOTICES.txt'), 'office')
        : thirdPartyNotices(path.resolve(__dirname, '../media/webview.NOTICES.txt'), 'webview'),
      ...(mode === 'office' ? [] : [katexAssets(path.resolve(__dirname, '../media'))]),
    ],
    build: {
      outDir: '../media',
      emptyOutDir: false,
      assetsInlineLimit: 50000, // Inline fonts as base64 (avoids webview URL access issues)
      rollupOptions: {
        input: bundle.input,
        output: {
          entryFileNames: `${bundle.name}.js`,
          assetFileNames: `${bundle.name}.[ext]`,
          format: 'iife',
          inlineDynamicImports: true,
        },
      },
      // External source maps trigger blocked fetch noise inside VS Code webview CSP.
      sourcemap: enableSourceMaps,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
      // Sprint 161: the block slide's renderer lives in `src/decks/` (shared with the host), where a bare `marked`
      // would resolve to the extension's copy; the bundle keeps the webview's one.
      dedupe: ['marked'],
    },
  }
})
