import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// 화면은 이 컴퓨터의 Lab 서버만 부른다
const api = process.env.LAB_API ?? 'http://127.0.0.1:8790'

export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5173, proxy: { '/api': { target: api, changeOrigin: true } } },
})
