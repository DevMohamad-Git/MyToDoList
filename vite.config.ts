import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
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
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'FlowOS',
        short_name: 'FlowOS',
        description: 'Local-first personal productivity operating system.',
        theme_color: '#0b0d10',
        background_color: '#0b0d10',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,svg,png,woff2}'],
        navigateFallback: null,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        runtimeCaching: [
          {
            // Never cache local server API or proxy traffic.
            urlPattern: /^https?:\/\/[^/]+\/api(-proxy)?\//,
            handler: 'NetworkOnly',
          },
          {
            // Never cache AI provider traffic — it must be live or fail loudly.
            urlPattern: /\/v1\/(chat\/)?completions/,
            handler: 'NetworkOnly',
          },
          {
            // Always prefer fresh index.html from the local server on navigation;
            // fall back to the cached shell only when offline.
            urlPattern: ({ request, url }) =>
              request.mode === 'navigate' &&
              !url.pathname.startsWith('/api/') &&
              !url.pathname.startsWith('/api-proxy/'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'flowos-html-navigation',
              networkTimeoutSeconds: 2,
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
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
    hookTimeout: 60_000,
    maxWorkers: 4,
  },
})
