import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// 화면은 이 컴퓨터의 조회 서버만 부른다
const api = process.env.WORKBENCH_API ?? 'http://127.0.0.1:8791'

export default defineConfig({
  base: './',
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5174, proxy: { '/api': { target: api, changeOrigin: true } } },
})
