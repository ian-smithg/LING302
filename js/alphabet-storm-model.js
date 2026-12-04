/* LingStormModel.data is the fixed toy data. create({ random, promptIndex,
 * temperature }) defaults to Math.random, prompt 0 and balanced. Random draws
 * must be in [0, 1). choose(index) and switchPrompt(index) use zero-based indices.
 * Actions return true when applied. Read .state for an immutable UI snapshot.
 * Batch edges are { step, from, to, count }; step is the destination position,
 * from/to are candidate indices, and from is null for the fixed prompt prefix.
 * firstNextChoiceCounts is ordered by candidate index at batch.startStep.
 */
(function () {
  'use strict';

  const LingStormData = {
    mode: 'illustrative',
    label: 'Illustrative weights',
    weights: { safe: [70, 22, 8], balanced: [52, 31, 17], wild: [38, 34, 28] },
    prompts: [
      { input: 'I had a rough week.', prefix: 'That sounds', positions: [
        ['hard', 'tough', 'exhausting'], ['and', 'but', 'yet'],
        ['still', 'quite', 'perfectly'], ['manageable', 'possible', 'doable'],
      ] },
      { input: 'Do we only use 10% of our brains?', prefix: 'No. We', positions: [
        ['use', 'activate', 'engage'], ['our', 'many', 'multiple'],
        ['networks', 'circuits', 'pathways'], ['daily', 'often', 'regularly'],
      ] },
    ],
  };

  function freeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }

  freeze(LingStormData);
  const { weights, prompts } = LingStormData;
  const temperatures = Object.freeze({ safe: 'Safe', balanced: 'Balanced', wild: 'Wild' });
  const complete = 'All four choices are set. Choose Start over to try another path.';
  const empty = 'The path is at its starting prompt.';
  const batchSize = 20;

  function create({ random = Math.random, promptIndex: initialPrompt = 0, temperature: initialTemperature = 'balanced' } = {}) {
    const hasPrompt = (index) => Number.isInteger(index) && index >= 0 && index < prompts.length;
    if (!hasPrompt(initialPrompt) || !Object.hasOwn(weights, initialTemperature) || typeof random !== 'function') {
      throw new TypeError('Expected a valid prompt index, temperature, and random function.');
    }
    let promptIndex = initialPrompt;
    let temperature = initialTemperature;
    let path = Object.freeze([]);
    let batch = null;
    let status = 'Roll or choose a word to extend the reply.';
    const prompt = () => prompts[promptIndex];
    const done = () => path.length === prompt().positions.length;

    function sample() {
      const draw = random();
      if (!Number.isFinite(draw) || draw < 0 || draw >= 1) throw new RangeError('Random draw must be in [0, 1).');
      const [first, second] = weights[temperature];
      if (draw < first / 100) return 0;
      return draw < (first + second) / 100 ? 1 : 2;
    }

    function append(index, method) {
      const word = prompt().positions[path.length][index];
      path = freeze([...path, { index, word, method }]);
      batch = null;
      status = `${method === 'manual' ? 'Manual choice' : 'Rolled'}: ${word}. ${done() ? complete : `Choice ${path.length} of ${prompt().positions.length}.`}`;
      return true;
    }

    function reset(message) {
      path = Object.freeze([]);
      batch = null;
      status = message;
      return true;
    }

    return Object.freeze({
      get state() {
        const current = prompt();
        const step = path.length;
        const end = done() ? complete : null;
        const sentence = [current.prefix, ...path.map(({ word }) => word)].join(' ');
        return freeze({
          promptIndex, prompt: current, temperature, path, step, batch,
          candidates: current.positions[step] ?? [], weights: weights[temperature],
          reply: done() ? `${sentence}.` : sentence,
          complete: done(), status,
          disabled: { roll: end, batch: end, choose: end, back: step ? null : empty, startOver: step ? null : empty },
        });
      },
      roll() { return !done() && append(sample(), 'roll'); },
      choose(index) {
        const candidates = prompt().positions[path.length];
        return Boolean(candidates && Number.isInteger(index) && index >= 0 && index < candidates.length && append(index, 'manual'));
      },
      rewindTo(position) {
        if (!Number.isInteger(position) || position < 0 || position > path.length) return false;
        if (position < path.length) path = freeze(path.slice(0, position));
        batch = null;
        status = position === 0
          ? 'Rewound to the starting prompt.'
          : `Rewound to choice ${position} of ${prompt().positions.length}: ${path.at(-1).word}.`;
        return true;
      },
      back() {
        if (!path.length) return false;
        status = `Removed ${path.at(-1).word}. Choose a word for position ${path.length}.`;
        path = Object.freeze(path.slice(0, -1));
        batch = null;
        return true;
      },
      switchPrompt(index) {
        if (!hasPrompt(index) || index === promptIndex) return false;
        promptIndex = index;
        return reset(`Prompt changed. Reply starts with ${prompt().prefix}.`);
      },
      setTemperature(next) {
        if (!Object.hasOwn(weights, next) || next === temperature) return false;
        temperature = next;
        batch = null;
        status = `Future choices use ${temperatures[next]} weights.${done() ? ` ${complete}` : ''}`;
        return true;
      },
      startOver() { return Boolean(path.length && reset(`Reply starts over from ${prompt().prefix}.`)); },
      runBatch() {
        if (done()) return false;
        const startStep = path.length;
        const firstNextChoiceCounts = [0, 0, 0];
        const edges = new Map();
        for (let run = 0; run < batchSize; run++) {
          let from = path.at(-1)?.index ?? null;
          for (let step = startStep; step < prompt().positions.length; step++) {
            const to = sample();
            if (step === startStep) firstNextChoiceCounts[to]++;
            const key = `${step}:${from}:${to}`;
            const edge = edges.get(key) ?? { step, from, to, count: 0 };
            edge.count++;
            edges.set(key, edge);
            from = to;
          }
        }
        batch = freeze({ size: batchSize, startStep, firstNextChoiceCounts, edges: [...edges.values()] });
        status = `Rolled ${batchSize} paths. Next choices: ${firstNextChoiceCounts.map((count, index) => `${prompt().positions[startStep][index]} ${count}`).join(', ')}.`;
        return true;
      },
    });
  }

  const model = Object.freeze({ data: LingStormData, temperatures, create });
  if (typeof window !== 'undefined') window.LingStormModel = model;
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
}());
