/* Study Vault page curl.
   The turning leaf is folded along the perpendicular bisector of (page corner, finger). What stays flat is the
   old page; the folded flap shows the back of the same leaf (the next page), mirrored across the fold; the page
   revealed underneath is the one after. All geometry is in "spine coordinates": x grows away from the spine
   towards the turning page's outer edge, so one set of maths serves both directions. */
(function (global) {
  'use strict';
  if (global.StudyVaultTurn) return;

  // Keeps the part of a convex polygon where (X - m) . n has the wanted sign.
  function clip(poly, m, n, sign) {
    const out = [];
    const side = p => sign * ((p[0] - m[0]) * n[0] + (p[1] - m[1]) * n[1]);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], sa = side(a), sb = side(b);
      if (sa >= 0) out.push(a);
      if ((sa > 0 && sb < 0) || (sa < 0 && sb > 0)) {
        const t = sa / (sa - sb);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    return out;
  }

  const polyCss = pts => (pts.length < 3 ? 'polygon(0 0,0 0,0 0)' : `polygon(${pts.map(p => `${p[0].toFixed(1)}px ${p[1].toFixed(1)}px`).join(',')})`);

  function fold(W, H, cornerY, p, lift) {
    const C = [W, cornerY];
    const up = cornerY > H / 2 ? -1 : 1;
    let P = [W - 2 * W * p, cornerY + up * H * 0.16 * Math.sin(Math.PI * p) + lift * (1 - p)];
    // the paper cannot stretch away from its spine
    const limit = (anchor, max) => {
      const dx = P[0] - anchor[0], dy = P[1] - anchor[1], d = Math.hypot(dx, dy);
      if (d > max) P = [anchor[0] + dx * (max / d), anchor[1] + dy * (max / d)];
    };
    limit([0, cornerY], W);
    limit([0, H - cornerY], Math.hypot(W, H));
    let nx = C[0] - P[0], ny = C[1] - P[1];
    const len = Math.hypot(nx, ny);
    if (len < 0.5) return null;
    nx /= len; ny /= len;
    return { P, m: [(C[0] + P[0]) / 2, (C[1] + P[1]) / 2], n: [nx, ny] };
  }

  function create(host) {
    let st = null, raf = 0;
    const reduced = () => global.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function strip(parent, cls) {
      const d = document.createElement('div');
      d.className = 'svt-strip ' + cls;
      parent.appendChild(d);
      return d;
    }
    // A gradient band lying along the fold: its x axis runs along the normal n, starting at the fold.
    function lay(el, m, n, width, length, strength) {
      el.style.width = width + 'px';
      el.style.height = length + 'px';
      el.style.transform = `translate(${m[0]}px,${m[1]}px) rotate(${Math.atan2(n[1], n[0])}rad) translate(0,${-length / 2}px)`;
      el.style.opacity = strength.toFixed(3);
    }

    function layer(cls, content, left, width, height) {
      const l = document.createElement('div');
      l.className = 'svt-layer ' + cls;
      l.style.left = left + 'px';
      l.style.width = width + 'px';
      l.style.height = height + 'px';
      if (content) l.appendChild(content);
      return l;
    }

    function begin(dir, startY) {
      cancel();
      const n = host.perSpread(), max = host.maxSpread(), from = host.getSpread(), target = from + dir;
      if (target < 0 || target > max) return null;
      const spread = host.spreadEl();
      const R = spread.getBoundingClientRect();
      const W = R.width / n, H = R.height;
      const mode = reduced() ? 'none' : (host.animStyle() === 'slide' ? 'slide' : 'curl');
      st = { dir, from, target, mode, p: 0, W, H, n, lift: 0, cornerY: (startY === undefined || startY - R.top > H * 0.35) ? H : 0 };
      if (mode === 'none') return st;

      const wrap = document.createElement('div');
      wrap.className = 'svt svt-' + mode;
      wrap.setAttribute('aria-hidden', 'true');
      st.wrap = wrap;

      if (mode === 'slide') {
        const old = layer('svt-flat', host.snapshot(0), 0, R.width, H);
        if (n === 2) old.appendChild(host.snapshot(1));
        host.setSpread(target); host.render();
        wrap.appendChild(old);
        st.front = old;
      } else if (n === 2) {
        const lifted = dir > 0 ? 1 : 0;
        const front = host.snapshot(lifted);
        host.setSpread(target); host.render();
        const back = host.snapshot(1 - lifted);
        host.paint(1 - lifted, from);                 // the page that stays keeps its old content until covered
        st.s = dir > 0 ? 1 : -1; st.spine = W;
        build(wrap, front, back);
      } else {
        st.s = 1; st.spine = 0; st.reverse = dir < 0;
        let front;
        if (dir > 0) { front = host.snapshot(0); host.setSpread(target); host.render(); }
        else { host.setSpread(target); host.render(); front = host.snapshot(0); host.setSpread(from); host.render(); }
        build(wrap, front, null);
      }
      spread.appendChild(wrap);
      draw(0);
      return st;
    }

    function build(wrap, front, back) {
      const { W, H, s, spine } = st;
      const left = s > 0 ? spine : spine - W;
      st.under = layer('svt-under', null, left, W, H);
      st.underShade = strip(st.under, 'svt-cast');
      st.front = layer('svt-front', front, left, W, H);
      st.frontShade = strip(st.front, 'svt-crease');
      st.flapWrap = layer('svt-flapwrap', null, 0, W, H);
      st.flap = layer('svt-flap', back, 0, W, H);
      if (!back) st.flap.classList.add('svt-blank');
      st.flapShade = strip(st.flap, 'svt-roll');
      st.flapWrap.appendChild(st.flap);
      wrap.append(st.under, st.front, st.flapWrap);
    }

    function draw(p) {
      if (!st) return;
      st.p = p;
      if (st.mode === 'none') return;
      if (st.mode === 'slide') {
        st.front.style.transform = `translateX(${-st.dir * 34 * p}px)`;
        st.front.style.opacity = String(1 - p);
        return;
      }
      const { W, H, s } = st;
      const q = st.reverse ? 1 - p : p;
      const f = fold(W, H, st.cornerY, Math.min(0.9995, Math.max(0, q)), st.lift);
      const page = [[0, 0], [W, 0], [W, H], [0, H]];
      const toFront = pt => [s > 0 ? pt[0] : W - pt[0], pt[1]];
      const toBack = pt => [s > 0 ? W - pt[0] : pt[0], pt[1]];
      if (!f) {
        st.front.style.clipPath = 'none';
        st.flapWrap.style.visibility = st.under.style.visibility = 'hidden';
        return;
      }
      st.flapWrap.style.visibility = st.under.style.visibility = 'visible';
      const { m, n } = f;
      const kept = clip(page, m, n, -1), folded = clip(page, m, n, 1);
      st.front.style.clipPath = polyCss(kept.map(toFront));
      st.under.style.clipPath = polyCss(folded.map(toFront));
      st.flap.style.clipPath = polyCss(folded.map(toBack));

      // back-of-leaf coordinates (u,v) -> spread coordinates, via the reflection across the fold
      const screen = (u, v) => {
        const x = s > 0 ? W - u : u;
        const d = 2 * ((x - m[0]) * n[0] + (v - m[1]) * n[1]);
        return [st.spine + s * (x - d * n[0]), v - d * n[1]];
      };
      const o = screen(0, 0), a = screen(1, 0), b = screen(0, 1);
      st.flap.style.transform = `matrix(${a[0] - o[0]},${a[1] - o[1]},${b[0] - o[0]},${b[1] - o[1]},${o[0]},${o[1]})`;

      const depth = Math.sin(Math.PI * Math.min(1, Math.max(0, q)));
      const length = 2 * (W + H);
      const nf = [s * n[0], n[1]], mf = toFront(m);
      lay(st.underShade, mf, nf, 26 + W * 0.2 * depth, length, 0.25 + 0.75 * depth);
      lay(st.frontShade, mf, [-nf[0], -nf[1]], 16 + W * 0.06 * depth, length, depth);
      lay(st.flapShade, toBack(m), [-s * n[0], n[1]], 40 + W * 0.42 * depth, length, 0.35 + 0.65 * depth);
      st.flapWrap.style.filter = `drop-shadow(${(-s * 10 * depth).toFixed(1)}px ${(4 * depth).toFixed(1)}px ${(6 + 16 * depth).toFixed(1)}px rgba(28,20,10,${(0.16 + 0.2 * depth).toFixed(2)}))`;
    }

    // Finger position -> progress. The free corner follows the finger, a little ahead of it.
    function drag(dx, dy) {
      if (!st) return;
      st.lift = Math.max(-st.H * 0.3, Math.min(st.H * 0.3, dy * 0.7));
      const travel = Math.max(0, -dx * st.dir);
      draw(Math.min(0.985, st.mode === 'curl' ? travel / (st.W * (st.n === 2 ? 1.45 : 1.5)) : travel / (st.W * 0.7)));
    }

    function settle(commit, velocity) {
      if (!st) return;
      const s0 = st, from = s0.p, to = commit ? 1 : 0, span = Math.abs(to - from);
      const full = s0.mode === 'curl' ? 560 : 180;
      const boost = 1 + Math.min(2, Math.abs(velocity || 0));
      const dur = s0.mode === 'none' ? 0 : Math.max(130, full * (0.35 + 0.65 * span) / boost);
      const done = () => {
        if (st !== s0) return;
        s0.wrap?.remove(); st = null; raf = 0;
        host.setSpread(commit ? s0.target : s0.from);
        host.render();
        if (commit) host.committed();
      };
      s0.commit = commit;
      if (!dur) return done();
      const t0 = performance.now(), lift0 = s0.lift;
      // a tap starts from rest (ease in and out); a released drag is already moving (ease out only)
      const ease = from < 0.03 ? t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2) : t => 1 - Math.pow(1 - t, 2.6);
      const tick = now => {
        if (st !== s0) return;
        const t = Math.min(1, Math.max(0, (now - t0) / dur)), e = ease(t);
        s0.lift = lift0 * (1 - e);
        draw(from + (to - from) * e);
        if (t < 1) raf = requestAnimationFrame(tick); else done();
      };
      raf = requestAnimationFrame(tick);
    }

    function cancel() {
      if (!st) return;
      cancelAnimationFrame(raf);
      const s0 = st;
      s0.wrap?.remove(); st = null; raf = 0;
      host.setSpread(s0.commit === false || s0.commit === undefined ? s0.from : s0.target);
      host.render();
      if (s0.commit) host.committed();
    }

    return { begin, draw, drag, settle, cancel, get active() { return !!st; }, get progress() { return st ? st.p : 0; } };
  }

  global.StudyVaultTurn = { create, fold, clip };
})(window);
