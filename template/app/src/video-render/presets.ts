import type { AnimationPreset } from "./types";

export const ANIMATION_PRESETS: AnimationPreset[] = [
  {
    id: "particle-vortex",
    title: "Quantum Particle Vortex",
    description:
      "Dynamic neon particle vortex with glowing spiral trajectories on HTML5 Canvas.",
    category: "particles",
    defaultDuration: 5,
    defaultFps: 30,
    defaultWidth: 1280,
    defaultHeight: 720,
    htmlContent: `<!DOCTYPE html>
<html>
<head>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { background: #050510; display: flex; justify-content: center; align-items: center; width: 100vw; height: 100vh; overflow: hidden; }
    canvas { display: block; filter: drop-shadow(0 0 20px rgba(99, 102, 241, 0.6)); }
  </style>
</head>
<body>
  <canvas id="c"></canvas>
  <script>
    const canvas = document.getElementById('c');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const particles = [];
    const count = 120;
    for (let i = 0; i < count; i++) {
      particles.push({
        angle: (i / count) * Math.PI * 2,
        radius: 40 + (i % 6) * 35,
        speed: 0.03 + (i % 5) * 0.01,
        size: 2 + (i % 4) * 1.5,
        hue: (i * 360 / count) % 360
      });
    }

    function render(timeMs) {
      const t = (timeMs || 0) * 0.001;
      ctx.fillStyle = 'rgba(5, 5, 16, 0.2)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const cx = canvas.width / 2;
      const cy = canvas.height / 2;

      particles.forEach((p, idx) => {
        const currentAngle = p.angle + t * (idx % 2 === 0 ? 2 : -2) * p.speed;
        const currentRadius = p.radius + Math.sin(t * 3 + idx) * 20;
        const x = cx + Math.cos(currentAngle) * currentRadius;
        const y = cy + Math.sin(currentAngle) * currentRadius;

        ctx.beginPath();
        ctx.arc(x, y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = \`hsl(\${(p.hue + t * 60) % 360}, 90%, 65%)\`;
        ctx.shadowColor = ctx.fillStyle;
        ctx.shadowBlur = 12;
        ctx.fill();
      });
    }

    window.__stepAnimation = render;
    let start = performance.now();
    function loop(now) {
      render(now - start);
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  </script>
</body>
</html>`,
  },
  {
    id: "planetary-orbit",
    title: "Cosmic Planetary System",
    description:
      "Glowing sun with elliptical orbital planetary animations and stardust background.",
    category: "canvas",
    defaultDuration: 5,
    defaultFps: 30,
    defaultWidth: 1280,
    defaultHeight: 720,
    htmlContent: `<!DOCTYPE html>
<html>
<head>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { background: #00020a; display: flex; justify-content: center; align-items: center; width: 100vw; height: 100vh; overflow: hidden; }
    canvas { display: block; }
  </style>
</head>
<body>
  <canvas id="c"></canvas>
  <script>
    const canvas = document.getElementById('c');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const planets = [
      { r: 70, speed: 2.2, size: 8, color: '#38bdf8' },
      { r: 120, speed: 1.4, size: 12, color: '#f59e0b' },
      { r: 180, speed: 0.9, size: 16, color: '#ec4899' },
      { r: 240, speed: 0.6, size: 14, color: '#10b981' }
    ];

    function render(timeMs) {
      const t = (timeMs || 0) * 0.001;
      ctx.fillStyle = 'rgba(0, 2, 10, 0.25)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const cx = canvas.width / 2;
      const cy = canvas.height / 2;

      // Sun
      ctx.beginPath();
      ctx.arc(cx, cy, 26, 0, Math.PI * 2);
      ctx.fillStyle = '#fbbf24';
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = 35;
      ctx.fill();

      // Planets & Orbits
      planets.forEach(p => {
        ctx.beginPath();
        ctx.arc(cx, cy, p.r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.lineWidth = 1.5;
        ctx.shadowBlur = 0;
        ctx.stroke();

        const angle = t * p.speed;
        const x = cx + Math.cos(angle) * p.r;
        const y = cy + Math.sin(angle) * p.r;

        ctx.beginPath();
        ctx.arc(x, y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 18;
        ctx.fill();
      });
    }

    window.__stepAnimation = render;
    let start = performance.now();
    function loop(now) {
      render(now - start);
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  </script>
</body>
</html>`,
  },
  {
    id: "neon-cyber-pulse",
    title: "Neon Cyber Pulse",
    description:
      "High-tech pulsating cybernetic rings with gradient glows and digital frequency meters.",
    category: "css",
    defaultDuration: 5,
    defaultFps: 30,
    defaultWidth: 1280,
    defaultHeight: 720,
    htmlContent: `<!DOCTYPE html>
<html>
<head>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { background: #070913; display: flex; justify-content: center; align-items: center; width: 100vw; height: 100vh; overflow: hidden; font-family: sans-serif; }
    .core { position: relative; width: 220px; height: 220px; display: flex; justify-content: center; align-items: center; }
    .ring { position: absolute; border-radius: 50%; border: 2px solid transparent; animation: rotate 4s linear infinite; }
    .ring:nth-child(1) { width: 100%; height: 100%; border-top-color: #6366f1; border-right-color: #a855f7; box-shadow: 0 0 25px rgba(99, 102, 241, 0.5); }
    .ring:nth-child(2) { width: 75%; height: 75%; border-bottom-color: #06b6d4; border-left-color: #3b82f6; animation-direction: reverse; animation-duration: 2.5s; box-shadow: 0 0 25px rgba(6, 182, 212, 0.5); }
    .ring:nth-child(3) { width: 50%; height: 50%; border-top-color: #ec4899; border-bottom-color: #f43f5e; animation-duration: 1.5s; }
    .center-text { color: #fff; font-size: 14px; font-weight: 700; letter-spacing: 3px; text-transform: uppercase; text-shadow: 0 0 10px #6366f1; }
    @keyframes rotate { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
  </style>
</head>
<body>
  <div class="core">
    <div class="ring"></div>
    <div class="ring"></div>
    <div class="ring"></div>
    <div class="center-text">FLOATBOAT</div>
  </div>
</body>
</html>`,
  },
];
