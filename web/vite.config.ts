import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

// portable 模式：JS/CSS 內嵌進 index.html、使用相對路徑，雙擊即可開啟（見 scripts/pack-portable.mjs）
export default defineConfig(({ mode }) => {
  const portable = mode === 'portable'
  return {
    base: portable ? './' : '/',
    plugins: portable ? [react(), viteSingleFile()] : [react()],
    build: portable ? { outDir: 'dist-portable', emptyOutDir: true } : undefined,
  }
})
