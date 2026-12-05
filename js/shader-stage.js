/* Load after the local Three bundle. Give the decorative canvas a CSS size
 * independent of its drawing buffer, with the static surface beside or under it.
 * mount({ canvas, fragmentSource, readState, onFallback }) owns its visibility.
 * readState() returns a stable set of GLSL uniform names mapped to Three values.
 * onFallback(reason, error?) receives 'initial', 'paused', 'reduced-motion',
 * a permanent failure reason, 'destroyed', or null when a valid frame is live.
 * Shaders get vUv (bottom-left origin), uResolution (buffer pixels), uTime
 * (active seconds), uPointer (UV, or -1/-1), and uStrikeAge (-1 or seconds).
 * invalidate({ strike: { ...uniformOverrides } }) requests one strike. Supply
 * matching defaults in readState and use fresh values for the overrides. An
 * empty map suffices for a strike without overrides. Gate shader effects on
 * uStrikeAge. invalidate({ cancelStrike: true }) drops a pending/live strike.
 * setPaused(boolean) shows or releases the static surface. destroy() is final.
 * getStats() on the handle, or LingShaderStage.getStats(canvas), reports draw
 * counts, buffer size and timestamps in performance.now() milliseconds.
 * Callers own the DOM state and all controls.
 */
(function () {
  'use strict';

  const pixelCap = 1_500_000;
  const frameInterval = 1000 / 30;
  const strikeInterval = 700;
  const stageStats = new WeakMap();
  const vertexShader = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  function bufferSize(rect) {
    const dprLimit = window.innerWidth < 768 ? 1.5 : 2;
    const scale = Math.min(window.devicePixelRatio || 1, dprLimit, Math.sqrt(pixelCap / (rect.width * rect.height)));
    const width = Math.min(pixelCap, Math.max(1, Math.floor(rect.width * scale)));
    const height = Math.min(Math.floor(pixelCap / width), Math.max(1, Math.floor(rect.height * scale)));
    return { width, height };
  }

  function mount({ canvas, fragmentSource, readState, onFallback = () => undefined }) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const strikes = [];
    let visible = false;
    let paused = false;
    let closed = false;
    let frame = null;
    let reason;
    let lastDraw = null;
    let elapsed = 0;
    let timeOrigin = null;
    let draws = 0;
    let contextAttempts = 0;
    let pointer = null;
    let pendingStrike = null;
    let activeStrike = null;
    let shaderError = null;
    let context;
    let renderer;
    let material;
    let geometry;
    let scene;
    let camera;
    let owned;

    function surface(next, error) {
      if (next === reason) return;
      reason = next;
      canvas.style.visibility = next === null ? 'visible' : 'hidden';
      onFallback(next, error);
    }

    function suspend() {
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = null;
      timeOrigin = null;
      pointer = pendingStrike = activeStrike = null;
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
      sync();
    });

    function finish(next, cause) {
      if (closed) return;
      closed = true;
      suspend();
      observer.disconnect();
      listeners.abort();
      let cleanupError;
      for (const resource of [material, geometry, renderer]) {
        try { resource?.dispose(); } catch (error) { cleanupError ??= error; }
      }
      try {
        if (context) {
          if (!context.isContextLost()) context.getExtension('WEBGL_lose_context')?.loseContext();
          canvas.width = canvas.height = 1;
        }
      } catch (error) { cleanupError ??= error; }
      context = renderer = material = geometry = scene = camera = owned = null;
      surface(next, cause ?? cleanupError);
    }

    function canDraw() {
      return !closed && visible && !paused && !document.hidden && !reduced.matches && canvas.isConnected;
    }

    function sync() {
      if (closed) return;
      if (canDraw()) {
        frame ??= window.requestAnimationFrame(draw);
        return;
      }
      suspend();
      if (reduced.matches) surface('reduced-motion');
      else if (paused) surface('paused');
      else if (reason !== null) surface('initial');
    }

    function setup(size, values) {
      const three = window.THREE;
      if (!three) return false;
      const attributes = { alpha: false, antialias: false, depth: false, stencil: false };
      canvas.width = 1;
      canvas.height = 1;
      contextAttempts++;
      context = canvas.getContext('webgl2', attributes);
      if (!context) return false;
      renderer = new three.WebGLRenderer({ canvas, context });
      renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
        shaderError = new Error([gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment)].filter(Boolean).join('\n') || 'Shader link failed.');
      };
      owned = {
        uResolution: { value: new three.Vector2(size.width, size.height) },
        uTime: { value: 0 },
        uPointer: { value: new three.Vector2(-1, -1) },
        uStrikeAge: { value: -1 },
      };
      const uniforms = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }]));
      material = new three.ShaderMaterial({ vertexShader, fragmentShader: fragmentSource,
        uniforms: { ...uniforms, ...owned }, depthTest: false, depthWrite: false });
      geometry = new three.PlaneGeometry(2, 2);
      const quad = new three.Mesh(geometry, material);
      quad.frustumCulled = false;
      scene = new three.Scene();
      scene.add(quad);
      camera = new three.OrthographicCamera(-1, 1, 1, -1, 0, 2);
      camera.position.z = 1;
      return true;
    }

    function draw() {
      frame = null;
      if (!canDraw()) { sync(); return; }
      const now = window.performance.now();
      if (lastDraw !== null && now - lastDraw < frameInterval) { sync(); return; }
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1 || rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) {
        suspend();
        sync();
        return;
      }

      try {
        const size = bufferSize(rect);
        const values = readState();
        if (!renderer && !setup(size, values)) { finish('webgl-unavailable'); return; }
        if (canvas.width !== size.width || canvas.height !== size.height) {
          if (size.width > canvas.width && size.height < canvas.height) canvas.height = size.height;
          renderer.setSize(size.width, size.height, false);
        }
        owned.uResolution.value.set(context.drawingBufferWidth, context.drawingBufferHeight);
        if (pointer) owned.uPointer.value.set((pointer.x - rect.left) / rect.width, (rect.bottom - pointer.y) / rect.height);
        else owned.uPointer.value.set(-1, -1);

        const at = window.performance.now();
        if (timeOrigin !== null) elapsed += (at - timeOrigin) / 1000;
        timeOrigin = at;
        owned.uTime.value = elapsed;
        const starting = pendingStrike !== null && at - (strikes.at(-1) ?? -Infinity) >= strikeInterval;
        if (starting) activeStrike = { at, uniforms: pendingStrike };
        pendingStrike = null;
        owned.uStrikeAge.value = activeStrike ? (at - activeStrike.at) / 1000 : -1;
        const overrides = activeStrike?.uniforms ?? {};
        for (const [name, value] of Object.entries(values)) {
          if (!Object.hasOwn(owned, name)) material.uniforms[name].value = Object.hasOwn(overrides, name) ? overrides[name] : value;
        }
        renderer.render(scene, camera);
        if (shaderError) { finish('shader-error', shaderError); return; }
        if (context.isContextLost()) { finish('context-lost'); return; }
        if (!draws && (renderer.info.render.calls !== 1 || context.getError() !== context.NO_ERROR)) throw new Error('Stage first frame failed.');
        if (starting) strikes.push(at);
        lastDraw = at;
        draws++;
      } catch (error) {
        finish(shaderError ? 'shader-error' : 'render-error', shaderError ?? error);
        return;
      }
      surface(null);
      sync();
    }

    reduced.addEventListener('change', sync, options);
    document.addEventListener('visibilitychange', sync, options);
    canvas.addEventListener('webglcontextlost', () => finish('context-lost'), options);
    canvas.addEventListener('pointermove', (event) => {
      if (canDraw() && event.pointerType !== 'touch') pointer = { x: event.clientX, y: event.clientY };
    }, options);
    canvas.addEventListener('pointerleave', () => { pointer = null; }, options);
    observer.observe(canvas);
    sync();

    const handle = Object.freeze({
      invalidate({ strike, cancelStrike = false } = {}) {
        if (cancelStrike) pendingStrike = activeStrike = null;
        if (strike && canDraw() && pendingStrike === null && window.performance.now() - (strikes.at(-1) ?? -Infinity) >= strikeInterval) {
          pendingStrike = { ...strike };
        }
        sync();
      },
      setPaused(value) { paused = Boolean(value); sync(); },
      destroy() { finish('destroyed'); },
      getStats() {
        const width = context?.drawingBufferWidth ?? 0;
        const height = context?.drawingBufferHeight ?? 0;
        return { draws, width, height, pixels: width * height, lastDraw, strikes: strikes.slice(), contextAttempts, reason };
      },
    });
    stageStats.set(canvas, handle.getStats);
    return handle;
  }

  window.LingShaderStage = Object.freeze({ mount, getStats: (canvas) => stageStats.get(canvas)?.() });
}());
