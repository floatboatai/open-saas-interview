/**
 * Astro Configuration for Open SaaS Interview Project
 *
 * Minimal setup that enables:
 * - Content collections (blog posts)
 * - API endpoints (SEO checker)
 * - Server-side rendering (SSR)
 *
 * For production, this would be integrated with the full
 * Open SaaS blog configuration in template/blog/astro.config.mjs
 */
import { defineConfig } from 'astro';

// https://astro.build/config
export default defineConfig({
  site: 'https://opensaas.sh',
  output: 'server',
  integrations: [],
});
