import { resolve } from 'node:path'
import react from '@vitejs/plugin-react-swc'
import { defineConfig, type Plugin } from 'vite'
import vitePluginFaviconsInject from 'vite-plugin-favicons-inject'
import {
  contributorPages,
  markdownToHtml,
  sitemap,
} from './src/build/vite-plugin'

const site = process.env.SITE_URL ?? 'https://compio.rs'
const favicon = 'assets/colored-bold.svg'

export default defineConfig({
  plugins: [
    vitePluginFaviconsInject(favicon) as unknown as Plugin,
    // Read the HTML template before markdownToHtml adds the home metadata.
    contributorPages(site),
    markdownToHtml(site),
    // Use the canonical URLs emitted by both page plugins.
    sitemap(site),
    react(),
  ],
  build: {
    assetsInlineLimit: file =>
      file.endsWith(`/${favicon}`) ? false : undefined,
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      'content': resolve(__dirname, 'content'),
    },
  },
  css: {
    modules: {
      localsConvention: 'camelCaseOnly',
    },
  },
})
