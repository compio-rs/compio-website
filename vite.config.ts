import { resolve } from 'node:path'
import react from '@vitejs/plugin-react-swc'
import { defineConfig, type Plugin } from 'vite'
import vitePluginFaviconsInject from 'vite-plugin-favicons-inject'
import { contributorPages, markdownToHtml } from './src/build/vite-plugin'

const site = process.env.SITE_URL ?? 'https://compio.rs'

export default defineConfig({
  plugins: [
    vitePluginFaviconsInject('assets/colored-bold.svg') as unknown as Plugin,
    // Read the HTML template before markdownToHtml adds the home metadata.
    contributorPages(site),
    markdownToHtml(site),
    react(),
  ],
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
