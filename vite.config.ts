import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

const apiProxy = {
  '/api-proxy/openrouter': {
    target: 'https://openrouter.ai/api/v1',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api-proxy\/openrouter/, ''),
  },
  '/api-proxy/groq': {
    target: 'https://api.groq.com/openai/v1',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api-proxy\/groq/, ''),
  },
  '/api-proxy/gemini': {
    target: 'https://generativelanguage.googleapis.com',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api-proxy\/gemini/, ''),
  },
  '/api-proxy/mistral': {
    target: 'https://api.mistral.ai',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api-proxy\/mistral/, ''),
  },
  '/api-proxy/cerebras': {
    target: 'https://api.cerebras.ai',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api-proxy\/cerebras/, ''),
  },
  '/api-proxy/tavily': {
    target: 'https://api.tavily.com',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api-proxy\/tavily/, ''),
  },
  '/api-proxy/serper': {
    target: 'https://google.serper.dev',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api-proxy\/serper/, ''),
  },
  '/api-proxy/exa': {
    target: 'https://api.exa.ai',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api-proxy\/exa/, ''),
  },
  '/api-proxy/jina': {
    target: 'https://s.jina.ai',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api-proxy\/jina/, ''),
  },
}

const localApiTarget = process.env.FLOWOS_API_TARGET || 'http://127.0.0.1:5174'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // `true` binds every interface (IPv4 + IPv6). The default `localhost` can
    // resolve to ::1 only on some Windows setups, leaving Chrome (which dials
    // 127.0.0.1) facing ERR_CONNECTION_REFUSED on a server that is technically
    // running.
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      '/api-proxy': {
        target: localApiTarget,
        changeOrigin: true,
      },
      '/api': {
        target: localApiTarget,
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: apiProxy,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
  test: {
    globals: true,
    passWithNoTests: true,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    maxWorkers: process.env.CI ? 2 : 4,
  },
})
