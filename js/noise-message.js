(function () {
  'use strict';

  function isValidData(data) {
    if (!data || typeof data !== 'object') return false;
    if (data.mode !== 'illustrative' && data.mode !== 'measured') return false;
    if (!Array.isArray(data.examples) || data.examples.length !== 2) return false;
    const ids = new Set();
    for (const ex of data.examples) {
      if (!ex || typeof ex !== 'object') return false;
      if (typeof ex.id !== 'string' || !ex.id.trim() || ids.has(ex.id)) return false;
      ids.add(ex.id);
      if (typeof ex.prompt !== 'string' || typeof ex.reply !== 'string') return false;
      if (!Number.isInteger(ex.start) || !Number.isInteger(ex.end)) return false;
      if (ex.start < 0 || ex.end <= ex.start || ex.end > ex.reply.length) return false;
      if (typeof ex.likelihood !== 'number' || !Number.isFinite(ex.likelihood) || ex.likelihood < 0 || ex.likelihood > 1) return false;
      if ('mode' in ex && ex.mode !== data.mode) return false;
      if (data.mode === 'illustrative') {
        if ('tokenIds' in ex || 'conditionalProbabilities' in ex) return false;
      } else {
        if (!Array.isArray(ex.tokenIds) || !ex.tokenIds.length || !ex.tokenIds.every((id) => Number.isInteger(id) && id >= 0)) return false;
        if (!Array.isArray(ex.conditionalProbabilities) || ex.conditionalProbabilities.length !== ex.tokenIds.length) return false;
        if (!ex.conditionalProbabilities.every((p) => typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1)) return false;
        const product = ex.conditionalProbabilities.reduce((acc, p) => acc * p, 1);
        if (Math.abs(product - ex.likelihood) > 1e-9) return false;
      }
    }
    return true;
  }

  const fragmentSource = `
    varying vec2 vUv;
    uniform vec2 uResolution;
    uniform vec2 uPointer;
    uniform vec2 uTarget;
    uniform float uTime;
    uniform float uStrikeAge;

    void main() {
      vec3 paper = vec3(0.9804, 0.9647, 0.9333);
      vec3 inkTint = vec3(0.1843, 0.3647, 0.2745);
      vec3 warmTint = vec3(0.9255, 0.8902, 0.8157);
      vec3 base = paper;

      float aspect = max(uResolution.x / max(uResolution.y, 1.0), 1.0);
      vec2 uv = vUv;
      vec2 delta = (uv - uTarget) * vec2(aspect, 1.0);
      float distToTarget = length(delta);

      float ripple = 0.0;
      float settle = 0.0;
      if (uStrikeAge >= 0.0 && uStrikeAge < 2.4) {
        float travel = smoothstep(0.0, 0.95, uStrikeAge);
        float envelope = sin(clamp(uStrikeAge / 1.15, 0.0, 1.0) * 3.14159265);
        float frontX = mix(-0.1, uTarget.x, travel);
        float waveBand = exp(-abs(uv.x - frontX) * 14.0) * exp(-abs(uv.y - uTarget.y) * 5.5);
        ripple = 0.14 * envelope * waveBand;

        float ring = exp(-abs(distToTarget - (1.0 - travel) * 0.45) * 18.0);
        settle = 0.12 * smoothstep(0.35, 0.95, uStrikeAge) * (1.0 - smoothstep(1.2, 2.35, uStrikeAge)) * (ring + 0.55 * exp(-distToTarget * 7.5));
      }

      float grain = 0.012 * sin(uv.x * 24.0 + uTime * 0.4) * cos(uv.y * 14.0);
      vec3 color = mix(base, warmTint, clamp(0.18 + grain, 0.0, 0.3));
      color = mix(color, inkTint, clamp(ripple + settle, 0.0, 0.22));
      gl_FragColor = vec4(color, 1.0);
    }
  `;

  function initExhibit(root) {
    const controlsWrap = root.querySelector('[data-noise-controls]');
    const fallbackNote = root.querySelector('[data-noise-fallback-note]');
    const statusEl = root.querySelector('[data-noise-status]');
    const data = window.LingNoiseData;

    if (!isValidData(data)) {
      root.dataset.noiseState = 'invalid';
      if (controlsWrap) {
        controlsWrap.hidden = true;
        for (const btn of controlsWrap.querySelectorAll('button')) {
          btn.disabled = true;
        }
      }
      if (fallbackNote) fallbackNote.hidden = false;
      if (statusEl) statusEl.textContent = 'Interactive controls unavailable; static explanation shown.';
      return;
    }

    root.dataset.noiseState = 'ready';
    if (fallbackNote) fallbackNote.hidden = true;
    if (controlsWrap) controlsWrap.hidden = false;

    const canvas = root.querySelector('canvas');
    const fallbackSvg = root.querySelector('[data-noise-static]');
    const promptEl = root.querySelector('[data-noise-prompt]');
    const replyEl = root.querySelector('[data-noise-reply]');
    const revealBox = root.querySelector('[data-noise-reveal]');
    const scoreEl = root.querySelector('[data-noise-score]');
    const scoreLabelEl = root.querySelector('[data-noise-score-label]');
    const responseNoteEl = root.querySelector('[data-noise-response-note]');
    const exampleButtons = [...root.querySelectorAll('[data-noise-example]')];
    const choiceButtons = [...root.querySelectorAll('button[data-noise-choice]')];
    const showButton = root.querySelector('button[data-noise-show]');

    let activeIndex = 0;
    let currentChoice = null;
    let revealed = false;
    let pauseTimer = null;
    let stage = null;

    function targetUv() {
      const targetSpan = replyEl?.querySelector('[data-noise-target]');
      if (!canvas || !targetSpan) return { x: 0.5, y: 0.45 };
      const cRect = canvas.getBoundingClientRect();
      const tRect = targetSpan.getBoundingClientRect();
      if (cRect.width < 1 || cRect.height < 1) return { x: 0.5, y: 0.45 };
      const x = Math.min(0.95, Math.max(0.05, (tRect.left + tRect.width * 0.5 - cRect.left) / cRect.width));
      const y = Math.min(0.9, Math.max(0.1, (cRect.bottom - (tRect.top + tRect.height * 0.5)) / cRect.height));
      return { x, y };
    }

    function renderExample() {
      const ex = data.examples[activeIndex];
      if (promptEl) promptEl.textContent = ex.prompt;
      if (replyEl) {
        replyEl.textContent = '';
        const before = ex.reply.slice(0, ex.start);
        const word = ex.reply.slice(ex.start, ex.end);
        const after = ex.reply.slice(ex.end);
        if (before) replyEl.appendChild(document.createTextNode(before));
        const mark = document.createElement('span');
        mark.className = 'noise-word';
        mark.setAttribute('data-noise-target', '');
        mark.textContent = word;
        replyEl.appendChild(mark);
        if (after) replyEl.appendChild(document.createTextNode(after));
      }
      exampleButtons.forEach((btn, idx) => {
        btn.setAttribute('aria-pressed', String(idx === activeIndex));
      });
    }

    function resetReveal(announce) {
      currentChoice = null;
      revealed = false;
      root.classList.remove('is-revealed');
      choiceButtons.forEach((btn) => btn.setAttribute('aria-pressed', 'false'));
      if (revealBox) revealBox.hidden = true;
      if (scoreEl) scoreEl.textContent = '';
      if (responseNoteEl) responseNoteEl.textContent = '';
      if (pauseTimer) {
        window.clearTimeout(pauseTimer);
        pauseTimer = null;
      }
      if (stage) {
        stage.invalidate({ cancelStrike: true });
        stage.setPaused(true);
      }
      if (announce && statusEl) {
        const ex = data.examples[activeIndex];
        const word = ex.reply.slice(ex.start, ex.end);
        statusEl.textContent = `Example switched: "${word}" highlighted. Choose a response or select Show example.`;
      }
    }

    function triggerReveal(choiceKey) {
      const ex = data.examples[activeIndex];
      const word = ex.reply.slice(ex.start, ex.end);
      currentChoice = choiceKey;
      revealed = true;
      root.classList.add('is-revealed');

      choiceButtons.forEach((btn) => {
        const isMatch = btn.getAttribute('data-noise-choice') === choiceKey;
        btn.setAttribute('aria-pressed', String(isMatch));
      });

      const scoreText = ex.likelihood.toFixed(2);
      const labelText = data.source?.label || 'Illustrative probabilities';
      if (scoreEl) scoreEl.textContent = scoreText;
      if (scoreLabelEl) scoreLabelEl.textContent = labelText;

      let choiceLabel = 'Shown without a personal judgment.';
      if (choiceKey === 'deliberate') choiceLabel = 'Your response: Felt deliberate.';
      else if (choiceKey === 'unsure') choiceLabel = 'Your response: Unsure.';
      if (responseNoteEl) responseNoteEl.textContent = choiceLabel;

      if (revealBox) revealBox.hidden = false;
      if (statusEl) {
        statusEl.textContent = `Score for "${word}": ${scoreText} (${labelText}). ${choiceLabel}`;
      }

      if (stage && window.THREE) {
        if (pauseTimer) window.clearTimeout(pauseTimer);
        const pos = targetUv();
        stage.setPaused(false);
        stage.invalidate({ strike: { uTarget: new window.THREE.Vector2(pos.x, pos.y) } });
        pauseTimer = window.setTimeout(() => {
          pauseTimer = null;
          stage?.setPaused(true);
        }, 2600);
      }
    }

    exampleButtons.forEach((btn, idx) => {
      if (data.examples[idx]) btn.textContent = data.examples[idx].prompt;
      btn.addEventListener('click', () => {
        if (activeIndex === idx) return;
        activeIndex = idx;
        renderExample();
        resetReveal(true);
      });
    });

    choiceButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-noise-choice');
        if (revealed && currentChoice === key) {
          resetReveal(false);
          if (statusEl) statusEl.textContent = 'Selection cleared. Choose a response or select Show example.';
          return;
        }
        triggerReveal(key);
      });
    });

    if (showButton) {
      showButton.addEventListener('click', () => {
        triggerReveal(null);
      });
    }

    renderExample();
    if (statusEl) {
      statusEl.textContent = 'Choose a response or select Show example to reveal the score.';
    }

    if (canvas && window.LingShaderStage && window.THREE) {
      stage = window.LingShaderStage.mount({
        canvas,
        fragmentSource,
        readState() {
          const pos = targetUv();
          return {
            uTarget: new window.THREE.Vector2(pos.x, pos.y),
          };
        },
        onFallback(reason) {
          if (fallbackSvg) {
            fallbackSvg.style.visibility = reason ? 'visible' : 'hidden';
          }
          if (reason === null && !revealed && stage) {
            stage.setPaused(true);
          }
        },
      });
    }
  }

  window.addEventListener('DOMContentLoaded', () => {
    const exhibits = document.querySelectorAll('#noise-or-message, [data-exhibit="noise"]');
    exhibits.forEach(initExhibit);
  }, { once: true });
}());
