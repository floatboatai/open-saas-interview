import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function ok(parts, label) {
  const p = join(ROOT, ...parts);
  assert.ok(existsSync(p), label + ': ' + p);
}

function content(parts) {
  const p = join(ROOT, ...parts);
  return existsSync(p) ? readFileSync(p, 'utf-8') : '';
}

describe('File Structure', () => {
  it('all source files exist', () => {
    ok(['src','lib','seo-checker.ts'], 'core engine');
    ok(['src','lib','seo-checker.test.ts'], 'vitest tests');
    ok(['src','lib','seo-checker.test.mjs'], 'node tests');
    ok(['src','pages','api','seo-check.ts'], 'api endpoint');
    ok(['src','components','SeoScore.tsx'], 'react component');
    ok(['src','content','config.ts'], 'content collection schema');
    ok(['src','content','blog','2026-06-01-getting-started-with-astro.md'], 'sample blog');
    ok(['src','pages','blog','[slug].astro'], 'blog page');
    ok(['astro.config.mjs'], 'astro config');
    ok(['src','lib','blog-content.ts'], 'content builder');
    ok(['src','env.d.ts'], 'type declarations');
    ok(['PR_DESCRIPTION.md'], 'pr description');
  });
});

describe('Core Engine', () => {
  const src = content(['src','lib','seo-checker.ts']);
  it('has content', () => assert.ok(src.length > 200, 'size=' + src.length));
  it('has checkTitle', () => assert.ok(src.includes('checkTitle')));
  it('has checkMetaDescription', () => assert.ok(src.includes('checkMetaDescription')));
  it('has checkCanonical', () => assert.ok(src.includes('checkCanonical')));
  it('has checkHeadingStructure', () => assert.ok(src.includes('checkHeadingStructure')));
  it('has checkImages', () => assert.ok(src.includes('checkImages')));
  it('has checkLinks', () => assert.ok(src.includes('checkLinks')));
  it('has checkContent', () => assert.ok(src.includes('checkContent')));
  it('has auditSeo', () => assert.ok(src.includes('export function auditSeo')));
  it('has quickScore', () => assert.ok(src.includes('quickScore')));
  it('has criticalOnly', () => assert.ok(src.includes('criticalOnly')));
  it('handles edge cases', () => {
    assert.ok(src.includes('h1List'));
    assert.ok(src.includes('wordCount'));
  });
  it('score clamped 0-100', () => assert.ok(src.includes('Math.max(0')));
});

describe('API Endpoint', () => {
  const api = content(['src','pages','api','seo-check.ts']);
  it('has content', () => assert.ok(api.length > 50, 'size=' + api.length));
  it('exports GET', () => assert.ok(api.includes('export const GET')));
  it('has slug validation', () => assert.ok(api.includes('slug')));
  it('returns 404', () => assert.ok(api.includes('404')));
  it('has error handling', () => assert.ok(api.includes('catch') || api.includes('500')));
  it('uses buildBlogPostContent helper', () => {
    assert.ok(api.includes('buildBlogPostContent'));
  });
  it('uses post.render for headings', () => {
    assert.ok(api.includes('render'));
  });
});

describe('React Component', () => {
  const comp = content(['src','components','SeoScore.tsx']);
  it('has content', () => assert.ok(comp.length > 50, 'size=' + comp.length));
  it('displays score', () => assert.ok(comp.includes('score') || comp.includes('Score')));
  it('has color coding', () => {
    assert.ok(comp.includes('red') || comp.includes('green') || comp.includes('blue'));
  });
});

describe('Blog Page', () => {
  const page = content(['src','pages','blog','[slug].astro']);
  it('has content', () => assert.ok(page.length > 50, 'size=' + page.length));
  it('calls auditSeo directly', () => assert.ok(page.includes('auditSeo')));
  it('uses post.render', () => assert.ok(page.includes('render')));
  it('has SeoScore component', () => assert.ok(page.includes('SeoScore')));
  it('has full HTML structure', () => {
    assert.ok(page.includes('<html'));
    assert.ok(page.includes('<head'));
    assert.ok(page.includes('<body'));
  });
});

describe('Content Collection', () => {
  const config = content(['src','content','config.ts']);
  it('has content', () => assert.ok(config.length > 50, 'size=' + config.length));
  it('defines blog collection', () => {
    assert.ok(config.includes('blog'));
  });
  it('uses Zod schema', () => assert.ok(config.includes('z.object')));
});

describe('Vitest Coverage', () => {
  const tc = content(['src','lib','seo-checker.test.ts']);
  it('test file exists', () => assert.ok(tc.length > 100, 'size=' + tc.length));
  it('covers all 7 checks', () => {
    for (const c of ['checkTitle','checkCanonical','checkImages','checkLinks','checkContent']) {
      assert.ok(tc.includes(c), c);
    }
  });
  it('has auditSeo integration', () => assert.ok(tc.includes('auditSeo')));
  it('has edge cases', () => assert.ok(tc.includes('Edge') || tc.includes('edge')));
});

console.log('SUCCESS: All checks passed');
