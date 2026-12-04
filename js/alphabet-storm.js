/* Build a reply one word at a time interactive exhibit controller.
 * Consumes window.LingStormModel (state) and window.LingShaderStage (WebGL).
 * All meaningful text, odds, diagrams, and controls live in DOM/SVG.
 * The visual layer reads state and never mutates it.
 */
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const DESKTOP_BREAKPOINT = 768;
  const DESKTOP_BOX = { width: 960, height: 440, cols: [96, 288, 480, 672, 864], rows: [92, 220, 348] };
  const MOBILE_BOX = { width: 350, height: 260, startX: 74, endX: 258, startY: 130, rows: [52, 130, 208] };
  const FRAGMENT_WORDS = ['sounds', 'hard', 'tough', 'perhaps', 'might', 'because', 'maybe', 'still', 'words', 'circuits', 'often', 'engage'];

  const FRAGMENT_SHADER = `
    precision highp float;
    varying vec2 vUv;
    uniform vec2 uResolution;
    uniform vec2 uPointer;
    uniform float uTime;
    uniform float uStrikeAge;
    uniform float uStrikeSeed;
    uniform float uIsBatch;
    uniform vec2 uStrikeStart;
    uniform vec2 uStrikeEnd;
    uniform vec2 uAnchor;
    uniform float uSegCount;
    uniform vec4 uSeg0;
    uniform vec4 uSeg1;
    uniform vec4 uSeg2;
    uniform vec4 uSeg3;

    float segDist(vec2 p, vec2 a, vec2 b, out float along) {
      vec2 ab = b - a;
      float denom = max(dot(ab, ab), 0.00001);
      along = clamp(dot(p - a, ab) / denom, 0.0, 1.0);
      return length(p - a - ab * along);
    }

    float boltGlow(vec2 p, vec2 a, vec2 b, float progress, float seed) {
      vec2 ab = b - a;
      float len = max(length(ab), 0.0001);
      vec2 dir = ab / len;
      vec2 perp = vec2(-dir.y, dir.x);
      float along;
      float rawD = segDist(p, a, b, along);
      float mask = smoothstep(progress + 0.02, progress - 0.08, along);
      if (progress <= 0.001) return 0.0;
      float wave = sin(along * 22.0 + seed * 13.7) * 0.009 + sin(along * 47.0 - seed * 7.3) * 0.004;
      float pinned = sin(along * 3.14159265) * wave;
      float d = abs(dot(p - (a + ab * along), perp) - pinned);
      float behind = step(dot(p - a, dir), 0.0);
      d = mix(d, rawD, behind);
      float endDist = length(p - (a + ab * min(along, progress)));
      d = max(d, endDist * 0.35 * step(progress, along));
      float head = exp(-length(p - mix(a, b, progress)) * 32.0);
      float core = exp(-d * 175.0) * mask;
      float halo = exp(-d * 24.0) * mask;
      return core * 0.95 + halo * 0.36 + head * 0.42;
    }

    float offshoot(vec2 p, vec2 origin, vec2 baseDir, float angle, float len, float fade) {
      if (fade <= 0.005) return 0.0;
      float c = cos(angle);
      float s = sin(angle);
      vec2 dVec = vec2(baseDir.x * c - baseDir.y * s, baseDir.x * s + baseDir.y * c);
      vec2 tip = origin + dVec * len;
      float along;
      float d = segDist(p, origin, tip, along);
      float taper = (1.0 - along * 0.72);
      return (exp(-d * 120.0) * 0.90 + exp(-d * 24.0) * 0.35) * taper * fade;
    }

    float settledLine(vec2 p, vec4 seg) {
      float along;
      float d = segDist(p, seg.xy, seg.zw, along);
      return exp(-d * 140.0) * 0.24 + exp(-d * 28.0) * 0.08;
    }

    void main() {
      vec2 basis = vec2(min(uResolution.x / max(uResolution.y, 1.0), 3.0), 1.0);
      vec2 p = vUv * basis;

      // Ambient topographic line field
      float wave = sin(p.x * 4.2 + uTime * 0.28) * 0.045 + cos(p.y * 5.0 - uTime * 0.16) * 0.025;
      float field = abs(sin((p.y + p.x * 0.14 + wave) * 28.0 + uTime * 0.14));
      float hair = pow(1.0 - field, 20.0) * (0.055 + 0.025 * sin(p.x * 2.5 + uTime * 0.4));

      // Faint pointer-responsive line mosaic
      float mosaic = 0.0;
      if (uPointer.x >= 0.0) {
        vec2 ptr = uPointer * basis;
        float ptrDist = length(p - ptr);
        float ptrField = exp(-ptrDist * 6.5);
        vec2 cell = fract(p * 18.0) - 0.5;
        float tick = exp(-abs(cell.y) * 22.0) * smoothstep(0.45, 0.05, abs(cell.x));
        mosaic = tick * ptrField * 0.12;
      }

      // Settled chosen path glow
      float settled = 0.0;
      if (uSegCount > 0.5) settled += settledLine(p, uSeg0 * vec4(basis, basis));
      if (uSegCount > 1.5) settled += settledLine(p, uSeg1 * vec4(basis, basis));
      if (uSegCount > 2.5) settled += settledLine(p, uSeg2 * vec4(basis, basis));
      if (uSegCount > 3.5) settled += settledLine(p, uSeg3 * vec4(basis, basis));

      // Gentle breathing ring at active anchor node
      vec2 anchor = uAnchor * basis;
      float anchorDist = length(p - anchor);
      float anchorRing = exp(-abs(anchorDist - 0.032) * 110.0) * (0.14 + 0.06 * sin(uTime * 2.2));

      // User-triggered bolt strike (core, soft halo, two fading offshoots)
      float strikeGlow = 0.0;
      float coreWhite = 0.0;
      if (uStrikeAge >= 0.0 && uStrikeAge < 0.95) {
        vec2 a = uStrikeStart * basis;
        vec2 b = uStrikeEnd * basis;
        if (uIsBatch > 0.5) {
          float sweep = smoothstep(0.0, 0.45, uStrikeAge);
          float fade = exp(-max(0.0, uStrikeAge - 0.25) * 3.5);
          float band = exp(-abs(p.x - mix(a.x, basis.x * 0.92, sweep)) * 12.0);
          strikeGlow = band * fade * 0.28;
        } else {
          float t = clamp(uStrikeAge / 0.34, 0.0, 1.0);
          float progress = 1.0 - pow(1.0 - t, 2.4);
          float envelope = exp(-max(0.0, uStrikeAge - 0.28) * 3.2);
          float mainBolt = boltGlow(p, a, b, progress, uStrikeSeed);
          vec2 baseDir = normalize(b - a);
          float f1 = smoothstep(0.06, 0.13, uStrikeAge) * exp(-max(0.0, uStrikeAge - 0.14) * 3.8);
          float f2 = smoothstep(0.12, 0.20, uStrikeAge) * exp(-max(0.0, uStrikeAge - 0.20) * 3.8);
          float b1 = offshoot(p, mix(a, b, 0.38), baseDir, 0.48, 0.13, f1);
          float b2 = offshoot(p, mix(a, b, 0.68), baseDir, -0.45, 0.11, f2);
          float arrival = exp(-length(p - b) * 26.0) * smoothstep(0.24, 0.34, uStrikeAge) * envelope;
          strikeGlow = (mainBolt + b1 + b2 + arrival * 0.65) * envelope;
          coreWhite = (mainBolt + (b1 + b2) * 0.35) * envelope * 0.42;
        }
      }

      vec3 bg = vec3(0.1333, 0.1490, 0.1098);
      vec3 accent = vec3(0.5882, 0.8000, 0.6510);
      vec3 linen = vec3(0.9569, 0.9294, 0.8745);
      vec3 color = bg + accent * (hair + mosaic + settled + anchorRing + strikeGlow) + linen * coreWhite;
      gl_FragColor = vec4(color, 1.0);
    }
  `;

  function svgEl(tag, attrs, parent) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    if (parent) parent.append(node);
    return node;
  }

  function isDesktop() {
    return window.innerWidth >= DESKTOP_BREAKPOINT;
  }

  function toUv(x, y, box) {
    return [x / box.width, 1 - y / box.height];
  }

  function initExhibit(root) {
    const ModelApi = window.LingStormModel;
    if (!ModelApi) return;

    const svg = root.querySelector('[data-storm-svg]');
    const canvas = root.querySelector('canvas');
    const fragmentsHost = root.querySelector('[data-storm-fragments]');
    const replyEl = root.querySelector('[data-storm-reply]');
    const statusEl = root.querySelector('[data-storm-status]');
    const readingCueEl = root.querySelector('[data-storm-reading-cue]');
    const oddsListEl = root.querySelector('[data-storm-odds-list]');
    const oddsHeadingEl = root.querySelector('[data-storm-odds-heading]');
    const candidatesHost = root.querySelector('[data-storm-candidates]');
    const rollBtn = root.querySelector('[data-storm-roll]');
    const backBtn = root.querySelector('[data-storm-back]');
    const startOverBtn = root.querySelector('[data-storm-start-over]');
    const batchBtn = root.querySelector('[data-storm-batch]');
    const pauseBtn = root.querySelector('[data-storm-pause]');
    const endNoteEl = root.querySelector('[data-storm-end-note]');
    const batchPanel = root.querySelector('[data-storm-batch-panel]');
    const batchList = root.querySelector('[data-storm-batch-list]');
    const batchNote = root.querySelector('[data-storm-batch-note]');
    const promptBtns = [...root.querySelectorAll('[data-storm-prompt]')];
    const tempBtns = [...root.querySelectorAll('[data-storm-temp]')];

    const randomFn = () => (typeof window.__lingStormTestRandom === 'function' ? window.__lingStormTestRandom() : Math.random());
    const model = ModelApi.create({ random: randomFn });
    let paused = false;
    let strikeSeed = 0.25;
    let strikeStartUv = [0.104, 0.5];
    let strikeEndUv = [0.302, 0.783];
    let isBatchStrike = 0;
    let stage = null;
    let jumpSequence = 0;
    let pendingFocusIdentity = null;
    let rovingFocusIdentity = 'anchor';
    const strikeSpacing = 700;

    // Populate faint drifting prompt fragments in top and bottom margins only
    if (fragmentsHost) {
      fragmentsHost.replaceChildren(...FRAGMENT_WORDS.map((word, index) => {
        const span = document.createElement('span');
        span.className = 'storm-fragment';
        span.textContent = word;
        const isTop = index % 2 === 0;
        const slot = Math.floor(index / 2);
        span.style.left = `${4 + (slot * 14) % 72}%`;
        span.style.top = isTop ? `${1.5 + (slot % 2) * 2.2}%` : `${91.5 + (slot % 2) * 2.2}%`;
        span.style.setProperty('--dur', `${7 + (index % 5) * 1.4}s`);
        span.style.setProperty('--delay', `${-(index * 1.3)}s`);
        return span;
      }));
    }

    function desktopPoint(col, row) {
      return [DESKTOP_BOX.cols[col], col === 0 ? 220 : DESKTOP_BOX.rows[row]];
    }

    function getAnchorUv(state) {
      if (isDesktop()) {
        const col = Math.min(state.step, 4);
        const row = col === 0 ? 0 : state.path[col - 1].index;
        const [x, y] = desktopPoint(col, row);
        return toUv(x, y, DESKTOP_BOX);
      }
      return toUv(MOBILE_BOX.startX, MOBILE_BOX.startY, MOBILE_BOX);
    }

    function getStepSegmentUvs(prevStep, chosenIndex, prevChosenIndex) {
      if (isDesktop()) {
        const [sx, sy] = desktopPoint(prevStep, prevStep === 0 ? 0 : prevChosenIndex);
        const [ex, ey] = desktopPoint(prevStep + 1, chosenIndex);
        return [toUv(sx, sy, DESKTOP_BOX), toUv(ex, ey, DESKTOP_BOX)];
      }
      return [
        toUv(MOBILE_BOX.startX, MOBILE_BOX.startY, MOBILE_BOX),
        toUv(MOBILE_BOX.endX, MOBILE_BOX.rows[chosenIndex], MOBILE_BOX),
      ];
    }

    function getSettledSegs(state) {
      const segs = [
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ];
      if (!isDesktop()) {
        if (state.complete && state.path.length) {
          const last = state.path.at(-1).index;
          const [sx, sy] = toUv(MOBILE_BOX.startX, MOBILE_BOX.startY, MOBILE_BOX);
          const [ex, ey] = toUv(MOBILE_BOX.endX, MOBILE_BOX.rows[last], MOBILE_BOX);
          segs[0] = [sx, sy, ex, ey];
          return { count: 1, segs };
        }
        return { count: 0, segs };
      }
      for (let i = 0; i < state.path.length; i++) {
        const [sx, sy] = desktopPoint(i, i === 0 ? 0 : state.path[i - 1].index);
        const [ex, ey] = desktopPoint(i + 1, state.path[i].index);
        const [u1, v1] = toUv(sx, sy, DESKTOP_BOX);
        const [u2, v2] = toUv(ex, ey, DESKTOP_BOX);
        segs[i] = [u1, v1, u2, v2];
      }
      return { count: state.path.length, segs };
    }

    function drawNode(parent, x, y, label, sub, stateClass, identity, column, row, width = 136, height = 54) {
      const g = svgEl('g', {
        class: `storm-node ${stateClass}`,
        transform: `translate(${x}, ${y})`,
        role: 'button',
        tabindex: -1,
        focusable: 'true',
        'data-storm-node': identity,
        'data-storm-column': column,
        'data-storm-row': row,
        'aria-label': column === 0
          ? `Rewind to the starting prompt, ${label}`
          : `Choose ${label} at position ${column}, row ${row + 1}`,
      }, parent);
      svgEl('rect', { class: 'storm-node-box', x: -width / 2, y: -height / 2, width, height, rx: 6, ry: 6 }, g);
      svgEl('text', { class: 'storm-node-label', x: 0, y: sub ? -9 : 0 }, g).textContent = label;
      if (sub) svgEl('text', { class: 'storm-node-sub', x: 0, y: 12 }, g).textContent = sub;
      return g;
    }

    function renderDesktopSvg(state) {
      svg.setAttribute('viewBox', `0 0 ${DESKTOP_BOX.width} ${DESKTOP_BOX.height}`);
      svg.replaceChildren();
      const edgesGroup = svgEl('g', { class: 'storm-svg-edges' }, svg);
      const nodesGroup = svgEl('g', { class: 'storm-svg-nodes' }, svg);

      // Column guides
      for (let col = 0; col < 5; col++) {
        const x = DESKTOP_BOX.cols[col];
        svgEl('line', { class: 'storm-col-guide', x1: x, y1: 28, x2: x, y2: 412 }, edgesGroup);
      }

      // Base branch edges
      for (let col = 0; col < 4; col++) {
        const fromCount = col === 0 ? 1 : 3;
        for (let from = 0; from < fromCount; from++) {
          const [x1, y1] = desktopPoint(col, from);
          for (let to = 0; to < 3; to++) {
            const [x2, y2] = desktopPoint(col + 1, to);
            svgEl('line', { class: 'storm-edge', x1, y1, x2, y2 }, edgesGroup);
          }
        }
      }

      // Batch thickened edges
      if (state.batch) {
        for (const edge of state.batch.edges) {
          const col = edge.step;
          const [x1, y1] = desktopPoint(col, edge.from ?? 0);
          const [x2, y2] = desktopPoint(col + 1, edge.to);
          const strokeWidth = Math.min(9, 1.5 + edge.count * 0.45);
          svgEl('line', { class: 'storm-edge--batch', x1, y1, x2, y2, 'stroke-width': strokeWidth }, edgesGroup);
        }
      }

      // Active chosen path edges
      for (let i = 0; i < state.path.length; i++) {
        const [x1, y1] = desktopPoint(i, i === 0 ? 0 : state.path[i - 1].index);
        const [x2, y2] = desktopPoint(i + 1, state.path[i].index);
        svgEl('line', { class: 'storm-edge--active', x1, y1, x2, y2 }, edgesGroup);
      }

      // Prefix node
      const [px, py] = desktopPoint(0, 0);
      drawNode(nodesGroup, px, py, state.prompt.prefix, 'Start', 'storm-node--prefix', 'anchor', 0, 0, 138, 54);

      // Position nodes
      for (let pos = 0; pos < 4; pos++) {
        const words = state.prompt.positions[pos];
        const chosen = state.path[pos]?.index;
        const isCurrent = pos === state.step;
        for (let row = 0; row < 3; row++) {
          const [nx, ny] = desktopPoint(pos + 1, row);
          const isChosen = chosen === row;
          let cls = 'storm-node--future';
          let sub = '';
          if (isChosen) {
            cls = 'storm-node--chosen';
            sub = state.path[pos].method === 'manual' ? 'manual' : 'rolled';
          } else if (pos < state.step) {
            cls = 'storm-node--unchosen';
          } else if (isCurrent) {
            cls = 'storm-node--current';
            sub = `${state.weights[row]}%`;
          }
          drawNode(nodesGroup, nx, ny, words[row], sub, cls, `${pos + 1}:${row}`, pos + 1, row, 136, 54);
        }
      }
    }

    function renderMobileSvg(state) {
      svg.setAttribute('viewBox', `0 0 ${MOBILE_BOX.width} ${MOBILE_BOX.height}`);
      svg.replaceChildren();
      const edgesGroup = svgEl('g', { class: 'storm-svg-edges' }, svg);
      const nodesGroup = svgEl('g', { class: 'storm-svg-nodes' }, svg);

      const anchorLabel = state.step === 0 ? state.prompt.prefix : state.path[state.step - 1].word;
      const anchorSub = state.step === 0 ? 'Start' : `Step ${state.step}`;

      if (state.complete) {
        const last = state.path.at(-1);
        const prevLabel = state.path.length > 1 ? state.path.at(-2).word : state.prompt.prefix;
        const [x1, y1] = [MOBILE_BOX.startX, MOBILE_BOX.startY];
        const [x2, y2] = [MOBILE_BOX.endX, MOBILE_BOX.rows[last.index]];
        svgEl('line', { class: 'storm-edge--active', x1, y1, x2, y2 }, edgesGroup);
        drawNode(nodesGroup, x1, y1, prevLabel, 'Step 3', 'storm-node--prefix', `3:${state.path.at(-2)?.index ?? 0}`, 3, state.path.at(-2)?.index ?? 0, 124, 54);
        drawNode(nodesGroup, x2, y2, `${last.word}.`, 'Complete', 'storm-node--chosen', `4:${last.index}`, 4, last.index, 144, 54);
        return;
      }

      const [ax, ay] = [MOBILE_BOX.startX, MOBILE_BOX.startY];
      const batchCounts = state.batch && state.batch.startStep === state.step ? state.batch.firstNextChoiceCounts : null;

      for (let row = 0; row < 3; row++) {
        const [bx, by] = [MOBILE_BOX.endX, MOBILE_BOX.rows[row]];
        svgEl('line', { class: 'storm-edge', x1: ax, y1: ay, x2: bx, y2: by }, edgesGroup);
        if (batchCounts && batchCounts[row] > 0) {
          svgEl('line', {
            class: 'storm-edge--batch',
            x1: ax,
            y1: ay,
            x2: bx,
            y2: by,
            'stroke-width': Math.min(9, 1.5 + batchCounts[row] * 0.45),
          }, edgesGroup);
        }
      }

      const anchorIdentity = state.step === 0 ? 'anchor' : `${state.step}:${state.path.at(-1).index}`;
      drawNode(nodesGroup, ax, ay, anchorLabel, anchorSub, 'storm-node--prefix', anchorIdentity, state.step, state.path.at(-1)?.index ?? 0, 124, 54);
      state.candidates.forEach((word, row) => {
        const [bx, by] = [MOBILE_BOX.endX, MOBILE_BOX.rows[row]];
        const sub = batchCounts ? `${state.weights[row]}% (${batchCounts[row]}/20)` : `${state.weights[row]}%`;
        drawNode(nodesGroup, bx, by, word, sub, 'storm-node--current', `${state.step + 1}:${row}`, state.step + 1, row, 144, 54);
      });
    }

    function render(announceStatus) {
      const state = model.state;
      if (isDesktop()) renderDesktopSvg(state);
      else renderMobileSvg(state);
      const nodes = [...svg.querySelectorAll('[data-storm-node]')];
      const rovingNode = nodes.find((node) => node.dataset.stormNode === rovingFocusIdentity)
        ?? nodes.find((node) => node.dataset.stormColumn === String(state.step))
        ?? nodes[0];
      if (rovingNode) {
        rovingFocusIdentity = rovingNode.dataset.stormNode;
        rovingNode.setAttribute('tabindex', '0');
      }
      if (pendingFocusIdentity) {
        const identity = pendingFocusIdentity;
        queueMicrotask(() => {
          svg.querySelector(`[data-storm-node="${identity}"]`)?.focus({ preventScroll: true });
        });
      }

      if (readingCueEl) {
        readingCueEl.textContent = isDesktop()
          ? 'Left to right: starting prompt, then four word positions with three candidates each.'
          : `Current step ${Math.min(state.step + 1, 4)} of 4: active word on the left, three candidates on the right.`;
      }

      if (replyEl) replyEl.textContent = state.reply;
      if (statusEl && announceStatus !== false) statusEl.textContent = state.status;

      // Prompt tabs
      promptBtns.forEach((btn, idx) => {
        const active = idx === state.promptIndex;
        btn.setAttribute('aria-pressed', String(active));
      });

      // Temperature tabs
      tempBtns.forEach((btn) => {
        const active = btn.dataset.stormTemp === state.temperature;
        btn.setAttribute('aria-pressed', String(active));
      });

      // Candidate direct choice buttons
      if (candidatesHost) {
        const buttons = [...candidatesHost.querySelectorAll('[data-storm-choice]')];
        const choices = state.complete ? state.prompt.positions[3] : state.candidates;
        buttons.forEach((btn, idx) => {
          const word = choices[idx] ?? '';
          const pct = state.weights[idx];
          btn.disabled = Boolean(state.disabled.choose);
          btn.setAttribute('aria-pressed', String(state.complete && state.path[3]?.index === idx));
          btn.innerHTML = `<span class="storm-candidate-word">${word}</span> <span class="storm-candidate-pct">${pct}%</span>`;
          btn.setAttribute('aria-label', `Choose ${word} manually (${pct}% illustrative weight)`);
        });
      }

      // Odds list (always readable, especially on mobile)
      if (oddsListEl) {
        const choices = state.complete ? state.prompt.positions[3] : state.candidates;
        if (oddsHeadingEl) {
          oddsHeadingEl.textContent = state.complete
            ? 'Final position weights (illustrative)'
            : `Next word odds at position ${state.step + 1} (illustrative)`;
        }
        oddsListEl.replaceChildren(...choices.map((word, idx) => {
          const li = document.createElement('li');
          const nameSpan = document.createElement('span');
          nameSpan.textContent = word;
          const pctSpan = document.createElement('span');
          pctSpan.textContent = `${state.weights[idx]}%`;
          li.append(nameSpan, pctSpan);
          return li;
        }));
      }

      // Action buttons
      if (rollBtn) rollBtn.disabled = Boolean(state.disabled.roll);
      if (batchBtn) batchBtn.disabled = Boolean(state.disabled.batch);
      if (backBtn) backBtn.disabled = Boolean(state.disabled.back);
      if (startOverBtn) startOverBtn.disabled = Boolean(state.disabled.startOver);
      if (endNoteEl) endNoteEl.hidden = !state.complete;

      // Batch tally readout
      if (batchPanel && batchList) {
        if (state.batch) {
          batchPanel.hidden = false;
          const stepWords = state.prompt.positions[state.batch.startStep];
          const total = state.batch.firstNextChoiceCounts.reduce((a, b) => a + b, 0);
          if (batchNote) {
            batchNote.textContent = `20 independent paths from position ${state.batch.startStep + 1} (first-next-choice counts sum to ${total}):`;
          }
          batchList.replaceChildren(...state.batch.firstNextChoiceCounts.map((count, idx) => {
            const li = document.createElement('li');
            li.textContent = `${stepWords[idx]}: ${count}`;
            return li;
          }));
        } else {
          batchPanel.hidden = true;
          batchList.replaceChildren();
        }
      }
    }

    function triggerStrikeForStep(prevStep, chosenIndex, prevChosenIndex, batchMode) {
      const [startUv, endUv] = getStepSegmentUvs(prevStep, chosenIndex, prevChosenIndex);
      strikeStartUv = startUv;
      strikeEndUv = endUv;
      isBatchStrike = batchMode ? 1 : 0;
      strikeSeed = (strikeSeed + 0.37) % 1;
      if (stage && canvas && window.LingShaderStage?.getStats(canvas)?.draws) {
        stage.invalidate({
          strike: {
            uStrikeStart: new window.THREE.Vector2(startUv[0], startUv[1]),
            uStrikeEnd: new window.THREE.Vector2(endUv[0], endUv[1]),
            uStrikeSeed: strikeSeed,
            uIsBatch: isBatchStrike,
          },
        });
      }
    }

    function cancelJump() {
      jumpSequence++;
    }

    function restoreNodeFocus(identity) {
      window.setTimeout(() => {
        const node = svg.querySelector(`[data-storm-node="${identity}"]`);
        if (!node) return;
        svg.querySelectorAll('[data-storm-node][tabindex="0"]').forEach((item) => item.setAttribute('tabindex', '-1'));
        rovingFocusIdentity = identity;
        node.setAttribute('tabindex', '0');
        node.focus({ preventScroll: true });
      }, 0);
    }

    function moveRovingFocus(node, key) {
      const nodes = [...svg.querySelectorAll('[data-storm-node]')];
      const currentColumn = Number(node.dataset.stormColumn);
      const currentRow = Number(node.dataset.stormRow);
      let target;
      if (key === 'Home') target = nodes[0];
      else if (key === 'End') target = nodes.at(-1);
      else if (key === 'ArrowUp' || key === 'ArrowDown') {
        const rows = [...new Set(nodes.filter((item) => Number(item.dataset.stormColumn) === currentColumn).map((item) => Number(item.dataset.stormRow)))].sort((a, b) => a - b);
        if (rows.length) {
          const offset = key === 'ArrowUp' ? -1 : 1;
          const rowIndex = rows.indexOf(currentRow);
          const nextRow = rows[(rowIndex + offset + rows.length) % rows.length];
          target = nodes.find((item) => Number(item.dataset.stormColumn) === currentColumn && Number(item.dataset.stormRow) === nextRow);
        }
      } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const columns = [...new Set(nodes.map((item) => Number(item.dataset.stormColumn)))].sort((a, b) => a - b);
        const offset = key === 'ArrowLeft' ? -1 : 1;
        const columnIndex = columns.indexOf(currentColumn);
        const nextColumn = columns[(columnIndex + offset + columns.length) % columns.length];
        const candidates = nodes.filter((item) => Number(item.dataset.stormColumn) === nextColumn);
        target = candidates.reduce((closest, item) => {
          const distance = Math.abs(Number(item.dataset.stormRow) - currentRow);
          const closestDistance = closest ? Math.abs(Number(closest.dataset.stormRow) - currentRow) : Infinity;
          return distance < closestDistance ? item : closest;
        }, null);
      }
      if (target) {
        node.setAttribute('tabindex', '-1');
        target.setAttribute('tabindex', '0');
        rovingFocusIdentity = target.dataset.stormNode;
        target.focus({ preventScroll: true });
      }
    }

    function lastStrikeAt() {
      if (!stage || !canvas) return 0;
      const stats = window.LingShaderStage?.getStats(canvas);
      return stats?.draws ? (stats.strikes.at(-1) ?? 0) : 0;
    }

    function waitForNextStrike(sequence) {
      if (!stage || !window.LingShaderStage?.getStats(canvas)?.draws) return Promise.resolve(sequence === jumpSequence);
      const remaining = Math.max(0, lastStrikeAt() + strikeSpacing - performance.now());
      return new Promise((resolve) => {
        window.setTimeout(() => resolve(sequence === jumpSequence), remaining);
      });
    }

    async function waitForAcceptedStrike(previousCount, sequence) {
      if (!stage || !canvas) return sequence === jumpSequence;
      const initial = window.LingShaderStage?.getStats(canvas);
      if (!initial?.draws) return sequence === jumpSequence;
      const started = performance.now();
      while (sequence === jumpSequence && performance.now() - started < 1000) {
        const stats = window.LingShaderStage?.getStats(canvas);
        if (!stats?.draws || stats.strikes.length > previousCount) return true;
        await new Promise((resolve) => window.setTimeout(resolve, 16));
      }
      return sequence === jumpSequence;
    }

    async function activateNode(node) {
      cancelJump();
      const sequence = jumpSequence;
      const column = Number(node.dataset.stormColumn);
      const row = Number(node.dataset.stormRow);
      const identity = node.dataset.stormNode;
      pendingFocusIdentity = identity;
      const state = model.state;

      if (column === 0) {
        if (model.rewindTo(0)) {
          if (stage) stage.invalidate({ cancelStrike: true });
          render();
          restoreNodeFocus(identity);
        }
        return;
      }

      if (column <= state.step && state.path[column - 1]?.index === row) {
        model.rewindTo(column);
        if (stage) stage.invalidate({ cancelStrike: true });
        render();
        restoreNodeFocus(identity);
        return;
      }

      if (column <= state.step) {
        model.rewindTo(column - 1);
      }

      while (model.state.step < column && sequence === jumpSequence) {
        if (!await waitForNextStrike(sequence)) return;
        const before = model.state;
        const endpoint = before.step + 1 === column;
        if (endpoint ? model.choose(row) : model.roll()) {
          render();
          const previousStrikeCount = stage && canvas
            ? window.LingShaderStage?.getStats(canvas)?.strikes.length ?? 0
            : 0;
          triggerStrikeForStep(before.step, model.state.path.at(-1).index, before.path.at(-1)?.index ?? 0, false);
          if (!await waitForAcceptedStrike(previousStrikeCount, sequence)) return;
        }
      }
      restoreNodeFocus(identity);
    }

    // Mount WebGL shader stage
    if (canvas && window.LingShaderStage && window.THREE) {
      stage = window.LingShaderStage.mount({
        canvas,
        fragmentSource: FRAGMENT_SHADER,
        readState() {
          const state = model.state;
          const anchor = getAnchorUv(state);
          const { count, segs } = getSettledSegs(state);
          const T = window.THREE;
          return {
            uStrikeSeed: strikeSeed,
            uIsBatch: isBatchStrike,
            uStrikeStart: new T.Vector2(strikeStartUv[0], strikeStartUv[1]),
            uStrikeEnd: new T.Vector2(strikeEndUv[0], strikeEndUv[1]),
            uAnchor: new T.Vector2(anchor[0], anchor[1]),
            uSegCount: count,
            uSeg0: new T.Vector4(...segs[0]),
            uSeg1: new T.Vector4(...segs[1]),
            uSeg2: new T.Vector4(...segs[2]),
            uSeg3: new T.Vector4(...segs[3]),
          };
        },
        onFallback() {
          render(false);
        },
      });
    }

    // Wire controls
    svg.addEventListener('pointerdown', (event) => {
      const node = event.target.closest('[data-storm-node]');
      if (!node) return;
      event.preventDefault();
      activateNode(node);
    });

    window.addEventListener('pointerup', () => {
      if (pendingFocusIdentity) restoreNodeFocus(pendingFocusIdentity);
    }, { passive: true });

    svg.addEventListener('keydown', (event) => {
      const node = event.target.closest('[data-storm-node]');
      if (!node) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        moveRovingFocus(node, event.key);
        return;
      }
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      const identity = node.dataset.stormNode;
      activateNode(node).then(() => {
        restoreNodeFocus(identity);
        pendingFocusIdentity = null;
      });
    });

    if (rollBtn) {
      rollBtn.addEventListener('click', () => {
        cancelJump();
        const prevStep = model.state.step;
        const prevChosen = model.state.path.at(-1)?.index ?? 0;
        if (model.roll()) {
          const chosen = model.state.path.at(-1).index;
          render();
          triggerStrikeForStep(prevStep, chosen, prevChosen, false);
        }
      });
    }

    if (candidatesHost) {
      candidatesHost.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-storm-choice]');
        if (!btn) return;
        cancelJump();
        const idx = Number(btn.dataset.stormChoice);
        const prevStep = model.state.step;
        const prevChosen = model.state.path.at(-1)?.index ?? 0;
        if (model.choose(idx)) {
          render();
          triggerStrikeForStep(prevStep, idx, prevChosen, false);
          // Keep focus on the direct choice button (or Start over if path completed? Spec says direct choice holds focus)
          if (!btn.disabled) btn.focus();
        }
      });
    }

    if (backBtn) {
      backBtn.addEventListener('click', () => {
        cancelJump();
        if (model.back()) {
          if (stage) stage.invalidate({ cancelStrike: true });
          render();
        }
      });
    }

    if (startOverBtn) {
      startOverBtn.addEventListener('click', () => {
        cancelJump();
        if (model.startOver()) {
          if (stage) stage.invalidate({ cancelStrike: true });
          render();
        }
      });
    }

    promptBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        cancelJump();
        const idx = Number(btn.dataset.stormPrompt);
        if (model.switchPrompt(idx)) {
          if (stage) stage.invalidate({ cancelStrike: true });
          render();
        }
      });
    });

    tempBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        cancelJump();
        const temp = btn.dataset.stormTemp;
        if (model.setTemperature(temp)) {
          if (stage) stage.invalidate();
          render();
        }
      });
    });

    if (batchBtn) {
      batchBtn.addEventListener('click', () => {
        cancelJump();
        const prevStep = model.state.step;
        const prevChosen = model.state.path.at(-1)?.index ?? 0;
        if (model.runBatch()) {
          render();
          triggerStrikeForStep(prevStep, 1, prevChosen, true);
        }
      });
    }

    if (pauseBtn) {
      pauseBtn.addEventListener('click', () => {
        paused = !paused;
        pauseBtn.setAttribute('aria-pressed', String(paused));
        pauseBtn.textContent = paused ? 'Resume motion' : 'Pause motion';
        root.classList.toggle('is-paused', paused);
        if (stage) stage.setPaused(paused);
      });
    }

    // The interactive regions ship with the hidden attribute so no dead controls
    // render without JavaScript; reveal each one once its handlers are bound.
    root.querySelectorAll('.storm-quick-bar, .storm-controls-grid').forEach((el) => { el.hidden = false; });

    // Re-render SVG on viewport width breakpoint change
    let lastDesktop = isDesktop();
    window.addEventListener('resize', () => {
      const next = isDesktop();
      if (next !== lastDesktop) {
        lastDesktop = next;
        render(false);
        if (stage) stage.invalidate();
      }
    });

    // Walkthrough (Home integration: single compact card above the chart)
    const walkthrough = root.querySelector('[data-storm-walkthrough]');
    if (walkthrough) {
      const steps = [...walkthrough.querySelectorAll('[data-storm-step]')];
      const listEl = walkthrough.querySelector('[data-walkthrough-list]');
      const progressEl = walkthrough.querySelector('[data-walkthrough-progress]');
      const stepStatusEl = walkthrough.querySelector('[data-storm-step-status]');
      const dots = [...walkthrough.querySelectorAll('[data-dot]')];
      const prevBtn = walkthrough.querySelector('[data-step-prev]');
      const nextBtn = walkthrough.querySelector('[data-step-next]');
      const skipFreeLink = walkthrough.querySelector('a[href="#alphabet-storm-free-play"]');
      const actionsEl = walkthrough.querySelector('.storm-walkthrough-actions');
      let activeStep = 0;

      function syncCardMinHeight() {
        if (!steps.length) return;
        walkthrough.style.minBlockSize = '';
        if (listEl) listEl.style.minBlockSize = '';
        if (nextBtn) nextBtn.hidden = false;
        steps.forEach((card) => { card.hidden = false; });
        const maxStepH = Math.max(...steps.map((card) => card.getBoundingClientRect().height));
        if (listEl && maxStepH > 0) listEl.style.minBlockSize = `${Math.ceil(maxStepH)}px`;
        steps.forEach((card, i) => { card.hidden = i !== activeStep; });
        const cardH = Math.ceil(walkthrough.getBoundingClientRect().height);
        if (cardH > 0) walkthrough.style.minBlockSize = `${cardH}px`;
        if (nextBtn) nextBtn.hidden = activeStep === steps.length - 1;
      }

      function setActiveStep(index, source) {
        if (index < 0 || index >= steps.length) return;
        activeStep = index;
        root.setAttribute('data-walkthrough-step', String(activeStep));
        steps.forEach((card, i) => {
          const isActive = i === activeStep;
          card.hidden = !isActive;
          card.setAttribute('data-active', String(isActive));
        });
        if (progressEl) progressEl.textContent = `Step ${activeStep + 1} of ${steps.length}`;
        if (stepStatusEl) {
          const heading = steps[activeStep]?.querySelector('h4');
          const label = heading ? heading.textContent.replace(/^\s*\d+\.\s*/, '').trim() : '';
          const statusText = `Step ${activeStep + 1} of ${steps.length}${label ? `: ${label}` : ''}`;
          if (stepStatusEl.textContent !== statusText) stepStatusEl.textContent = statusText;
        }
        dots.forEach((dot, i) => dot.setAttribute('data-active', String(i === activeStep)));
        if (prevBtn) prevBtn.disabled = activeStep === 0;
        if (nextBtn) nextBtn.hidden = activeStep === steps.length - 1;

        if (source === 'prev' && activeStep === 0 && nextBtn) {
          nextBtn.focus({ preventScroll: true });
        } else if (source === 'next' && activeStep === steps.length - 1 && prevBtn) {
          prevBtn.focus({ preventScroll: true });
        }
      }

      if (prevBtn) prevBtn.addEventListener('click', () => setActiveStep(activeStep - 1, 'prev'));
      if (nextBtn) nextBtn.addEventListener('click', () => setActiveStep(activeStep + 1, 'next'));
      if (skipFreeLink) {
        skipFreeLink.addEventListener('click', (event) => {
          event.preventDefault();
          setActiveStep(steps.length - 1, 'skip');
          const rollEl = root.querySelector('[data-storm-roll]');
          if (rollEl) {
            rollEl.scrollIntoView({ block: 'center' });
            rollEl.focus({ preventScroll: true });
          }
        });
      }

      if (actionsEl) actionsEl.hidden = false;
      setActiveStep(0, 'init');
      syncCardMinHeight();
      window.addEventListener('resize', syncCardMinHeight);
    }

    render(false);
  }

  function initLegacyDisclosure() {
    const details = document.querySelector('details[data-legacy-storm]');
    if (!details) return;
    const legacyRoot = details.querySelector('#storm-exhibit');
    if (!legacyRoot) return;

    // Resolve the fragment once. A malformed percent-encoded fragment falls
    // back to its raw text so initialization cannot throw a URIError.
    function fragmentId(hash) {
      if (!hash || hash === '#') return null;
      const raw = hash.slice(1);
      try {
        return decodeURIComponent(raw);
      } catch (error) {
        if (!(error instanceof URIError)) throw error;
        return raw;
      }
    }

    function targetsLegacy(id) {
      if (!id) return false;
      const target = document.getElementById(id);
      return Boolean(target && (target === legacyRoot || legacyRoot.contains(target)));
    }

    function openAndReveal(id, moveFocus) {
      if (!targetsLegacy(id)) return false;
      details.open = true;
      const target = document.getElementById(id);
      if (target) {
        target.scrollIntoView();
        if (moveFocus) {
          if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
          target.focus({ preventScroll: true });
        }
      }
      return true;
    }

    // Collapse on initial enhancement only when page hash is outside legacy subtree
    const initialId = fragmentId(window.location.hash);
    if (!targetsLegacy(initialId)) {
      details.open = false;
    } else {
      openAndReveal(initialId, false);
    }

    window.addEventListener('hashchange', () => {
      openAndReveal(fragmentId(window.location.hash), true);
    });

    document.addEventListener('click', (event) => {
      const link = event.target.closest('a[href^="#"]');
      if (!link) return;
      const href = link.getAttribute('href');
      const id = fragmentId(href);
      if (targetsLegacy(id)) {
        event.preventDefault();
        if (window.location.hash !== href) {
          window.history.pushState(null, '', href);
        }
        openAndReveal(id, true);
      }
    });
  }

  window.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-storm-exhibit]').forEach(initExhibit);
    initLegacyDisclosure();
  }, { once: true });
}());
