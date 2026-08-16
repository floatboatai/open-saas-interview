import { describe, it, expect } from 'vitest';
import { validateHtmlCode } from './validation';

describe('validateHtmlCode', () => {
  describe('safe HTML', () => {
    it('should accept valid HTML with inline styles', () => {
      const html = `
        <!DOCTYPE html>
        <html>
          <head>
            <style>
              .button { background: red; }
            </style>
          </head>
          <body>
            <button class="button">Click me</button>
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(true);
      expect(result.issues).toHaveLength(0);
    });

    it('should accept HTML with canvas animation', () => {
      const html = `
        <!DOCTYPE html>
        <html>
          <body>
            <canvas id="canvas"></canvas>
            <script>
              const ctx = document.getElementById('canvas').getContext('2d');
              ctx.fillStyle = 'red';
              ctx.fillRect(10, 10, 100, 100);
            </script>
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(true);
    });

    it('should accept HTML with SVG', () => {
      const html = `
        <!DOCTYPE html>
        <html>
          <body>
            <svg width="100" height="100">
              <circle cx="50" cy="50" r="40" fill="red" />
            </svg>
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(true);
    });
  });

  describe('dangerous patterns - data theft', () => {
    it('should reject document.cookie access', () => {
      const html = `
        <html>
          <script>
            const cookies = document.cookie;
          </script>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('document.cookie'))).toBe(true);
    });

    it('should reject localStorage access', () => {
      const html = `
        <html>
          <script>
            localStorage.setItem('key', 'value');
          </script>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('localStorage'))).toBe(true);
    });

    it('should reject sessionStorage access', () => {
      const html = `
        <html>
          <script>
            sessionStorage.getItem('key');
          </script>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('sessionStorage'))).toBe(true);
    });
  });

  describe('dangerous patterns - code execution', () => {
    it('should reject eval()', () => {
      const html = `
        <html>
          <script>
            eval('alert(1)');
          </script>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('eval'))).toBe(true);
    });

    it('should reject Function constructor', () => {
      const html = `
        <html>
          <script>
            const fn = new Function('return 1');
          </script>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('Function'))).toBe(true);
    });
  });

  describe('dangerous patterns - network requests', () => {
    it('should reject fetch()', () => {
      const html = `
        <html>
          <script>
            fetch('https://evil.com');
          </script>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('fetch'))).toBe(true);
    });

    it('should reject XMLHttpRequest', () => {
      const html = `
        <html>
          <script>
            const xhr = new XMLHttpRequest();
          </script>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('XMLHttpRequest'))).toBe(true);
    });
  });

  describe('dangerous patterns - DOM manipulation', () => {
    it('should reject innerHTML', () => {
      const html = `
        <html>
          <script>
            document.body.innerHTML = '<div>hacked</div>';
          </script>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('innerHTML'))).toBe(true);
    });

    it('should reject document.write', () => {
      const html = `
        <html>
          <script>
            document.write('<h1>hacked</h1>');
          </script>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('document.write'))).toBe(true);
    });
  });

  describe('dangerous patterns - dangerous elements', () => {
    it('should reject iframe', () => {
      const html = `
        <html>
          <body>
            <iframe src="https://evil.com"></iframe>
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('iframe'))).toBe(true);
    });

    it('should reject object tag', () => {
      const html = `
        <html>
          <body>
            <object data="malware.swf"></object>
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('object'))).toBe(true);
    });

    it('should reject embed tag', () => {
      const html = `
        <html>
          <body>
            <embed src="malware.swf">
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('embed'))).toBe(true);
    });
  });

  describe('dangerous patterns - inline handlers', () => {
    it('should reject onclick handler', () => {
      const html = `
        <html>
          <body>
            <button onclick="alert(1)">Click</button>
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('onclick'))).toBe(true);
    });

    it('should reject onerror handler', () => {
      const html = `
        <html>
          <body>
            <img src="x" onerror="alert(1)">
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('onerror'))).toBe(true);
    });
  });

  describe('dangerous patterns - protocol XSS', () => {
    it('should reject javascript: protocol', () => {
      const html = `
        <html>
          <body>
            <a href="javascript:alert(1)">Click</a>
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('javascript:'))).toBe(true);
    });

    it('should reject data:text/html', () => {
      const html = `
        <html>
          <body>
            <a href="data:text/html,<script>alert(1)</script>">Click</a>
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('data:text/html'))).toBe(true);
    });
  });

  describe('size limits', () => {
    it('should reject HTML over 50KB', () => {
      const html = `
        <!DOCTYPE html>
        <html>
          <body>
            ${'a'.repeat(60 * 1024)}
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      // Implementation uses Chinese message for size limit
      expect(result.issues.some(i => i.includes('过大') || i.includes('exceeds maximum allowed size'))).toBe(true);
    });

    it('should accept HTML under 50KB', () => {
      const html = `
        <!DOCTYPE html>
        <html>
          <body>
            ${'a'.repeat(40 * 1024)}
          </body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(true);
    });
  });

  describe('minimum content', () => {
    it('should reject very small HTML', () => {
      const html = '<html></html>';
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      // Implementation uses Chinese message for minimum content check
      expect(result.issues.some(i => i.includes('过小') || i.includes('too short'))).toBe(true);
    });

    it('should accept HTML with minimal content', () => {
      const html = `
        <!DOCTYPE html>
        <html>
          <body>Hello</body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(true);
    });
  });

  describe('HTML structure', () => {
    it('should reject HTML without DOCTYPE or html tag', () => {
      const html = '<div>Just a div</div>';
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.some(i => i.includes('DOCTYPE') || i.includes('<html>'))).toBe(true);
    });

    it('should accept HTML with DOCTYPE', () => {
      const html = `
        <!DOCTYPE html>
        <html>
          <body>Content</body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(true);
    });

    it('should accept HTML with html tag', () => {
      const html = `
        <html>
          <body>Content</body>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(true);
    });
  });

  describe('multiple issues', () => {
    it('should report all detected issues', () => {
      const html = `
        <html>
          <script>
            document.cookie;
            localStorage.getItem('key');
            eval('code');
          </script>
          <iframe src="evil.com"></iframe>
          <button onclick="alert(1)">Click</button>
        </html>
      `;
      const result = validateHtmlCode(html);
      expect(result.safe).toBe(false);
      expect(result.issues.length).toBeGreaterThanOrEqual(5);
    });
  });
});
