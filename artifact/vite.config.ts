import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** 아티팩트는 격리된 화면에서 열리므로 스크립트와 스타일을 한 파일에 넣는다. */
const inline = (): Plugin => ({
  name: 'inline', enforce: 'post',
  generateBundle(_o, bundle) {
    const html = bundle['index.html']
    if (html?.type !== 'asset') return
    let page = String(html.source), js = ''
    for (const [name, f] of Object.entries(bundle)) {
      if (f.type === 'chunk') {
        js += f.code
        page = page.replace(new RegExp(`\\s*<script[^>]*${f.fileName}[^>]*></script>`), '')
      } else if (name.endsWith('.css')) {
        page = page.replace(new RegExp(`<link[^>]*${f.fileName}[^>]*>`), () => `<style>${f.source}</style>`)
      } else continue
      delete bundle[name]
    }
    html.source = page.replace('</body>', () => `<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script></body>`)
  },
})
export default defineConfig({
  root: import.meta.dirname, base: './', plugins: [react(), inline()],
  build: { outDir: '../dist-artifact', emptyOutDir: true, modulePreload: false },
})
