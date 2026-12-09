import { defineConfig } from 'vite';

// base './': Electron의 file:// 로딩과 정적 호스팅 양쪽에서 상대 경로로 동작한다.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    target: 'chrome120'
  }
});
