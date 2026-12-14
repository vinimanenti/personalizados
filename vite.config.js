import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { lapisGeminiPlugin } from './server/vite-plugin.mjs';
import { fileURLToPath } from 'node:url';

// Dois ONNX Runtime no projeto, cada um na versão que precisa:
// - aba Ampliar: onnxruntime-web 1.22 (versão que baixa o .wasm da internet, sem embutir no build);
// - aba Montar Adesivos (@imgly/background-removal): onnxruntime-web 1.21 (pacote "onnxruntime-web-imgly"),
//   porque os arquivos .wasm que a imgly baixa do CDN dela são dessa versão.
const ort = (pkg, file) => fileURLToPath(new URL(`./node_modules/${pkg}/dist/${file}`, import.meta.url));
function onnxRuntimes() {
  return {
    name: 'onnx-runtimes',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!/^onnxruntime-web(\/webgpu)?$/.test(source)) return null;
      const gpu = source.endsWith('/webgpu');
      if (importer && /[\\/]@imgly[\\/]background-removal[\\/]/.test(importer)) return ort('onnxruntime-web-imgly', gpu ? 'ort.webgpu.min.mjs' : 'ort.min.mjs');
      if (gpu) return ort('onnxruntime-web', 'ort.webgpu.min.mjs');
      return null;
    },
  };
}

export default defineConfig({
  plugins: [onnxRuntimes(), react(), lapisGeminiPlugin()],
  base: '/personalizados/',
  optimizeDeps: {
    // A remoção de fundo usa o próprio ONNX Runtime (1.21); fora do pré-empacotamento para o plugin acima valer.
    exclude: ['@imgly/background-removal'],
    include: ['@imgly/background-removal > ndarray', '@imgly/background-removal > lodash-es', '@imgly/background-removal > zod'],
  },
  server: {
    port: 3000,
    open: true,
  },
  build: {
    outDir: 'dist',
  },
});
