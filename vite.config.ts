import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const outDir =
    mode === 'test' ? 'dist-test' : mode === 'capture' ? 'dist-capture' : 'dist';
  const enableDebug = mode === 'test' || mode === 'capture';

  return {
    base: './',
    define: {
      __TIMEBRUSH_DEBUG__: JSON.stringify(enableDebug),
    },
    worker: {
      format: 'es',
    },
    build: {
      outDir,
      emptyOutDir: true,
      target: 'es2022',
      sourcemap: mode === 'test',
    },
  };
});
