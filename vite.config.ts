import { defineConfig } from 'vite';

// 舞台威亚飞行编排与安全校核系统
// 纯前端应用：所有解算在浏览器本地完成，剧目数据存 IndexedDB。
export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 1600,
  },
});
