/**
 * Astro Configuration for Open SaaS Interview Project
 *
 * Enables:
 * - Content collections (blog posts)
 * - API endpoints (SEO checker)
 * - React components (SeoScore badge)
 * - Server-side rendering (SSR)
 *
 * For production, this would be integrated with the full
 * Open SaaS blog configuration in template/blog/astro.config.mjs
 */
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

// https://astro.build/config
export default defineConfig({
  site: 'https://opensaas.sh',
  output: 'static',
  integrations: [react()],
});
