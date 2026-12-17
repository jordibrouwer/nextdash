/*
 * The confetti for "Small celebrations" set to Confetti.
 *
 * One <canvas> over the page, about 1.2 s of requestAnimationFrame, removed when
 * the last piece has faded. Fetched on first use (see lazyLoadedAssets): most
 * visits never celebrate, so none of this belongs in the page load. The caller
 * has already checked prefers-reduced-motion.
 */
(function (global) {
    'use strict';

    const DURATION_MS = 1200;
    const COUNT = 70;
    const COLORS = ['#f5c542', '#e8604c', '#4aa3df', '#6cc070', '#b57edc', '#f08fc0'];

    let canvas = null;

    /** Where the burst starts: the middle of the element, else the top centre. */
    function origin(anchor) {
        const r = anchor?.getBoundingClientRect?.();
        if (r && r.width + r.height > 0) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        return { x: global.innerWidth / 2, y: 0 };
    }

    function burst(anchor) {
        if (canvas) canvas.remove();
        const dpr = global.devicePixelRatio || 1;
        const w = global.innerWidth;
        const h = global.innerHeight;
        canvas = document.createElement('canvas');
        canvas.setAttribute('aria-hidden', 'true');
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        // top/left and pixel sizes rather than inset:0, which falls short of a scrollbar gutter.
        canvas.style.cssText = `position:fixed;top:0;left:0;width:${w}px;height:${h}px;pointer-events:none;z-index:2147483000`;
        canvas.dataset.celebrateConfetti = '';
        document.body.appendChild(canvas);
        const mine = canvas;
        const ctx = mine.getContext('2d');
        ctx.scale(dpr, dpr);
        const o = origin(anchor);
        // Fan out downwards from the top edge, in every direction from an element.
        const downOnly = o.y < 8;
        const pieces = Array.from({ length: COUNT }, () => {
            const angle = downOnly ? Math.PI * (0.1 + Math.random() * 0.8) : Math.random() * Math.PI * 2;
            const speed = 260 + Math.random() * 420;
            return {
                x: o.x, y: o.y,
                vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - (downOnly ? 0 : 180),
                size: 5 + Math.random() * 5, spin: Math.random() * 6, vr: (Math.random() - 0.5) * 14,
                color: COLORS[Math.floor(Math.random() * COLORS.length)],
            };
        });
        const start = performance.now();
        let prev = start;
        function frame(now) {
            const age = now - start;
            const dt = Math.min((now - prev) / 1000, 0.05);
            prev = now;
            if (age >= DURATION_MS || !mine.isConnected) {
                mine.remove();
                if (canvas === mine) canvas = null;
                return;
            }
            ctx.clearRect(0, 0, w, h);
            ctx.globalAlpha = Math.min(1, (DURATION_MS - age) / 400);
            for (const p of pieces) {
                p.vy += 900 * dt;
                p.vx *= 0.985;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.spin += p.vr * dt;
                ctx.save();
                ctx.translate(p.x, p.y);
                ctx.rotate(p.spin);
                ctx.fillStyle = p.color;
                ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
                ctx.restore();
            }
            global.requestAnimationFrame(frame);
        }
        global.requestAnimationFrame(frame);
    }

    global.CelebrateConfetti = { burst };
}(typeof window !== 'undefined' ? window : globalThis));
