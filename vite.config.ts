import react from '@vitejs/plugin-react-swc'
import { resolve } from 'node:path'
import { type Plugin, defineConfig } from 'vite'
import vitePluginFaviconsInject from 'vite-plugin-favicons-inject'
import { contributorPages, markdownToHtml } from './src/build/vite-plugin'

export default defineConfig(({ mode }) => {
  const site = process.env.SITE_URL ?? 'https://compio.rs'
  return {
    plugins: [
      vitePluginFaviconsInject('assets/colored-bold.svg') as unknown as Plugin,
      // Read the HTML template before markdownToHtml adds the home metadata.
      mode === 'contributors' &&
        contributorPages(site, 'node_modules/.compio-contributors.json'),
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
  }
})
