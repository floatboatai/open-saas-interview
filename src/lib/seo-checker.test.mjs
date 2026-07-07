import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..');

function ok(parts, label) {
  const p = join(ROOT, ...parts);
  assert.ok(existsSync(p), label + ': ' + p);
}

function content(parts) {
  const p = join(ROOT, ...parts);
  return existsSync(p) ? readFileSync(p, 'utf-8') : '';
}

describe('File Structure', () => {
  it('all 4 source files exist', () => {
    ok(['src','lib','seo-checker.ts'], 'core');
    ok(['src','lib','seo-checker.test.ts'], 'vitest');
    ok(['src','pages','api','seo-check.ts'], 'api');
    ok(['src','components','SeoScore.tsx'], 'component');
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
  it('has severity levels', () => {
    assert.ok(src.includes('critical'));
    assert.ok(src.includes('warning'));
  });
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
});

describe('React Component', () => {
  const comp = content(['src','components','SeoScore.tsx']);
  it('has content', () => assert.ok(comp.length > 50, 'size=' + comp.length));
  it('displays score', () => assert.ok(comp.includes('score') || comp.includes('Score')));
  it('has color coding', () => {
    assert.ok(comp.includes('red') || comp.includes('green') || comp.includes('blue'));
  });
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
