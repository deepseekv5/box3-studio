import react from '@vitejs/plugin-react';
import { box3 } from '@boxplay/box3/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  // 发布到 BoxPlay 时使用相对资源路径
  base: './',
  plugins: [react(), box3()],
  build: {
    chunkSizeWarningLimit: 6000,
  },
});