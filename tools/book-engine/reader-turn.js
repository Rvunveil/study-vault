/* Study Vault page turn: Apple Books-inspired spine-hinged 3D leaf (two-page spreads) and crisp layered
   sheet glide (single-page portrait and Slide preference). Animates only GPU-composited transform and
   opacity layers, keeping page content sharp, calm, and jitter-free without clipping or layout thrash. */
(function (global) {
  'use strict';
  if (global.StudyVaultTurn) return;

  // Cubic Bezier evaluator (P1x, P1y, P2x, P2y) for Apple-style ease curves.
  function cubicBezier(x1, y1, x2, y2) {
    const sampleX = t => ((1 - 3 * x2 + 3 * x1) * t + (3 * x2 - 6 * x1)) * t * t + 3 * x1 * t;
    const sampleDX = t => (3 * (1 - 3 * x2 + 3 * x1) * t + 2 * (3 * x2 - 6 * x1)) * t + 3 * x1;
    const sampleY = t => ((1 - 3 * y2 + 3 * y1) * t + (3 * y2 - 6 * y1)) * t + 3 * y1;
    return x => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 5; i++) {
        const dx = sampleDX(t);
        if (Math.abs(dx) < 1e-5) break;
        t -= (sampleX(t) - x) / dx;
      }
      t = Math.min(1, Math.max(0, t));
      return sampleY(t);
    };
  }

  const EASE_TAP_LEAF = cubicBezier(0.24, 0.12, 0.22, 1.0);
  const EASE_TAP_SLIDE = cubicBezier(0.22, 0.14, 0.22, 1.0);
  const EASE_RELEASE = t => 1 - Math.pow(1 - t, 2.75);
  const EASE_RETURN = t => 1 - Math.pow(1 - t, 2.4);

  function create(host) {
    let st = null, raf = 0;
    const reduced = () => global.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function div(cls, child) {
      const el = document.createElement('div');
      el.className = cls;
      if (child) el.appendChild(child);
      return el;
    }

    function begin(dir, originY, rapid, originX) {
      cancel();
      const n = host.perSpread(), max = host.maxSpread(), from = host.getSpread(), target = from + dir;
      if (target < 0 || target > max) return null;
      const spread = host.spreadEl();
      const R = spread.getBoundingClientRect();
      const W = R.width / n, H = R.height;
      const oyRatio = originY !== undefined ? Math.max(0.06, Math.min(0.94, (originY - R.top) / Math.max(1, H))) : 0.5;
      const oxRatio = originX !== undefined ? Math.max(0.04, Math.min(0.96, (originX - R.left) / Math.max(1, R.width))) : (dir > 0 ? 0.85 : 0.15);
      const yBias = (oyRatio - 0.5) * 2;
      const mode = reduced() ? 'none' : (host.animStyle() === 'slide' ? 'slide' : (n === 2 ? 'leaf' : 'sheet'));
      st = { dir, from, target, mode, p: 0, dragU: 0, W, H, n, rapid: !!rapid, lifted: dir > 0 ? 1 : 0, oyRatio, oxRatio, yBias, dyNorm: 0 };
      if (mode === 'none') return st;

      const wrap = document.createElement('div');
      wrap.className = `svt svt-${mode} ${dir > 0 ? 'svt-fwd' : 'svt-bwd'}`;
      wrap.setAttribute('aria-hidden', 'true');
      wrap.style.perspectiveOrigin = `${(oxRatio * 100).toFixed(1)}% ${(oyRatio * 100).toFixed(1)}%`;
      st.wrap = wrap;

      if (mode === 'leaf') {
        const lifted = st.lifted, stay = 1 - lifted;
        // Build outgoing & incoming snapshots cleanly without touching live slot DOM during drag.
        const frontSnap = host.snapshot(lifted);
        const revealSnap = host.buildSlot(lifted, target);
        const backSnap = host.buildSlot(stay, target);

        const revealLayer = div('svt-reveal', revealSnap);
        const revealShade = div('svt-shade svt-cast-reveal');
        const landShade = div('svt-shade svt-cast-land');
        const flap = div('svt-flap');
        flap.style.transformOrigin = `${dir > 0 ? '0%' : '100%'} ${(oyRatio * 100).toFixed(1)}%`;

        const localX = dir > 0 ? Math.max(0.08, Math.min(0.92, (oxRatio - 0.5) * 2)) : Math.max(0.08, Math.min(0.92, oxRatio * 2));
        const frontSheen = div('svt-grab-sheen');
        frontSheen.style.background = `radial-gradient(circle at ${(localX * 100).toFixed(1)}% ${(oyRatio * 100).toFixed(1)}%, rgba(255,252,242,.22), rgba(24,18,10,.09) 42%, transparent 72%)`;
        const frontFace = div('svt-face svt-front', frontSnap);
        const frontDim = div('svt-face-shade');
        const frontEdge = div('svt-edge-shadow');
        frontFace.append(frontSheen, frontDim, frontEdge);

        const rearFace = div('svt-face svt-rear', backSnap);
        const rearDim = div('svt-face-shade');
        const rearEdge = div('svt-edge-shadow');
        rearFace.append(rearDim, rearEdge);

        flap.append(frontFace, rearFace);
        wrap.append(revealLayer, revealShade, landShade, flap);

        st.flap = flap;
        st.revealShade = revealShade;
        st.landShade = landShade;
        st.frontSheen = frontSheen;
        st.frontDim = frontDim;
        st.rearDim = rearDim;
        st.frontEdge = frontEdge;
        st.rearEdge = rearEdge;
      } else {
        // Apple Books sheet glide / slide: keep live slots intact under .svt until turn commits.
        let movingContent;
        if (dir > 0) {
          movingContent = div('svt-spread-pack');
          movingContent.appendChild(host.snapshot(0));
          if (n === 2) movingContent.appendChild(host.snapshot(1));
          const underContent = div('svt-spread-pack');
          underContent.appendChild(host.buildSlot(0, target));
          if (n === 2) underContent.appendChild(host.buildSlot(1, target));
          wrap.appendChild(div('svt-under', underContent));
        } else {
          movingContent = div('svt-spread-pack');
          movingContent.appendChild(host.buildSlot(0, target));
          if (n === 2) movingContent.appendChild(host.buildSlot(1, target));
        }

        const veil = div('svt-veil');
        const flap = div('svt-flap svt-sheet-flap', movingContent);
        flap.style.transformOrigin = `50% ${(oyRatio * 100).toFixed(1)}%`;
        const edge = div('svt-sheet-edge');
        flap.appendChild(edge);
        wrap.append(veil, flap);

        st.veil = veil;
        st.flap = flap;
        st.edge = edge;
      }

      spread.appendChild(wrap);
      host.fitWrap?.(wrap);
      draw(0);
      return st;
    }

    function draw(p, rawU, dyPx) {
      if (!st) return;
      const clamped = Math.min(1, Math.max(0, p));
      st.p = clamped;
      st.dragU = rawU !== undefined ? rawU : clamped;
      if (dyPx !== undefined) st.dyNorm = Math.max(-0.45, Math.min(0.45, dyPx / Math.max(220, st.H)));
      if (st.mode === 'none') return;

      if (st.mode === 'leaf') {
        // Avoid sitting dead edge-on at exactly 90deg during manual drag pauses.
        const q = Math.abs(clamped - 0.5) < 0.002 ? (clamped < 0.5 ? 0.498 : 0.502) : clamped;
        const deg = -st.dir * 180 * q;
        const sinP = Math.sin(Math.PI * q);
        const tiltX = (st.yBias * 7.6 + st.dyNorm * 6.0) * sinP;
        const tiltZ = (-st.dir * st.yBias * 3.2 + st.dyNorm * 2.2) * sinP;
        st.flap.style.transform = `rotateX(${tiltX.toFixed(2)}deg) rotateZ(${tiltZ.toFixed(2)}deg) rotateY(${deg.toFixed(3)}deg)`;

        // Subtle directional shading purely via GPU opacity layers.
        const revealOp = q < 0.72 ? (1 - q / 0.72) * 0.82 : 0;
        const landOp = q > 0.34 ? Math.sin(Math.PI * ((q - 0.34) / 0.66)) * 0.78 : 0;
        st.revealShade.style.opacity = revealOp.toFixed(3);
        st.landShade.style.opacity = landOp.toFixed(3);
        if (st.frontSheen) st.frontSheen.style.opacity = (q <= 0.55 ? Math.sin(Math.PI * Math.min(1, q * 1.45)) * 0.88 : 0).toFixed(3);

        const frontOp = q < 0.5 ? Math.pow(q * 2, 1.25) * 0.92 : 0.92;
        const rearOp = q > 0.5 ? Math.pow((1 - q) * 2, 1.25) * 0.88 : 0.88;
        st.frontDim.style.opacity = frontOp.toFixed(3);
        st.rearDim.style.opacity = rearOp.toFixed(3);

        const edgeOp = Math.pow(sinP, 0.75);
        st.frontEdge.style.opacity = (q <= 0.52 ? edgeOp : 0).toFixed(3);
        st.rearEdge.style.opacity = (q >= 0.48 ? edgeOp : 0).toFixed(3);
        return;
      }

      // Sheet / Slide mode (forward: 0% -> -100%; backward: -100% -> 0%) with origin tilt
      const xPct = st.dir > 0 ? -clamped * 100 : (-1 + clamped) * 100;
      const sinP = Math.sin(Math.PI * clamped);
      const sheetRot = (-st.dir * st.yBias * 1.6 + st.dyNorm * 1.4) * sinP;
      st.flap.style.transform = `translate3d(${xPct.toFixed(3)}%, 0, 0) rotate(${sheetRot.toFixed(2)}deg)`;
      const veilScale = st.mode === 'sheet' ? 1.0 : 0.85;
      st.veil.style.opacity = ((st.dir > 0 ? 1 - clamped : clamped) * veilScale).toFixed(3);
      st.edge.style.opacity = sinP.toFixed(3);
    }

    function drag(dx, travelDir, customSpan, dy) {
      if (!st) return;
      const sign = travelDir !== undefined ? travelDir : -st.dir;
      const travel = Math.max(0, dx * sign);
      const span = customSpan || (st.mode === 'leaf' ? st.W * 1.15 : st.W * 0.92);
      const u = Math.min(0.992, travel / Math.max(96, span));
      if (st.mode === 'leaf') {
        const physical = Math.acos(Math.max(-1, Math.min(1, 1 - 2 * u))) / Math.PI;
        draw(0.55 * physical + 0.45 * u, u, dy);
      } else {
        draw(u, u, dy);
      }
    }

    function finishDom(s0, commit) {
      host.setSpread(commit ? s0.target : s0.from);
      if (commit) host.render();
      s0.wrap?.remove();
    }

    function settle(commit, velocity) {
      if (!st) return;
      const s0 = st, from = s0.p, to = commit ? 1 : 0, span = Math.abs(to - from);
      const base = s0.mode === 'leaf'
        ? (s0.rapid ? 250 : 410)
        : (s0.mode === 'sheet' ? (s0.rapid ? 200 : 340) : (s0.rapid ? 170 : 260));
      const boost = commit ? (1 + Math.min(1.6, Math.abs(velocity || 0) * 0.9)) : 1;
      const dur = s0.mode === 'none'
        ? 0
        : Math.max(130, Math.round((commit ? base : Math.min(base, 260)) * (0.28 + 0.72 * span) / boost));

      const done = () => {
        if (st !== s0) return;
        st = null; raf = 0;
        finishDom(s0, commit);
        if (commit) host.committed();
      };
      s0.commit = commit;
      if (!dur) return done();

      const t0 = performance.now();
      const ease = !commit ? EASE_RETURN : (from < 0.03 ? (s0.mode === 'leaf' ? EASE_TAP_LEAF : EASE_TAP_SLIDE) : EASE_RELEASE);
      const tick = now => {
        if (st !== s0) return;
        const t = Math.min(1, Math.max(0, (now - t0) / dur));
        draw(from + (to - from) * ease(t));
        if (t < 1) raf = requestAnimationFrame(tick); else done();
      };
      raf = requestAnimationFrame(tick);
    }

    function cancel() {
      if (!st) return;
      cancelAnimationFrame(raf);
      const s0 = st;
      st = null; raf = 0;
      const commit = s0.commit === true;
      finishDom(s0, commit);
      if (commit) host.committed();
    }

    return {
      begin, draw, drag, settle, cancel,
      get active() { return !!st; },
      get progress() { return st ? st.dragU : 0; },
      get origin() { return st ? { x: st.oxRatio, y: st.oyRatio, transformOrigin: st.flap?.style.transformOrigin, perspectiveOrigin: st.wrap?.style.perspectiveOrigin } : null; }
    };
  }

  global.StudyVaultTurn = { create };
})(window);
