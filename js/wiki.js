(() => {
  'use strict';

  const examples = [
    {
      prompt: 'I had a rough week.',
      words: ['That', 'sounds', 'hard.', 'Want', 'to', 'talk', 'about', 'it?'],
      slot: 2,
      predictions: [['hard', 52], ['tough', 31], ['exhausting', 17]],
    },
    {
      prompt: 'Do we only use 10% of our brains?',
      words: ['No,', 'that', 'is', 'a', 'myth.'],
      slot: 4,
      predictions: [['myth', 65], ['misconception', 25], ['rumor', 10]],
    },
  ];

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const button = (className, text) => {
    const node = make('button', className, text);
    node.type = 'button';
    return node;
  };

  const part = (root, selector, parent, create) => {
    const node = root.querySelector(selector);
    return node || parent.appendChild(create());
  };

  const press = (control, pressed) => control.setAttribute('aria-pressed', String(pressed));
  const status = (root) => {
    const node = part(root, '[data-status]', root, () => make('p', 'sr-only'));
    node.setAttribute('role', 'status');
    node.dataset.status = '';
    return node;
  };

  function initNav() {
    const toggle = document.querySelector('#nav-toggle');
    const sidebar = document.querySelector('.wiki-sidebar');
    if (!toggle || !sidebar) return;

    const mobile = matchMedia('(max-width: 960px)');
    const bar = toggle.closest('.mobile-bar');
    const activeLink = sidebar.querySelector('[aria-current="page"]') || sidebar.querySelector('a[href]');
    sidebar.id ||= 'wiki-sidebar';
    toggle.setAttribute('aria-controls', sidebar.id);
    sidebar.classList.add('is-enhanced');

    function position() {
      if (bar && mobile.matches) sidebar.style.setProperty('--drawer-top', `${Math.max(0, bar.getBoundingClientRect().bottom)}px`);
    }

    function setOpen(open, returnFocus = false) {
      sidebar.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (open) {
        position();
        activeLink?.focus();
      } else if (returnFocus) toggle.focus();
    }

    setOpen(false);
    toggle.addEventListener('click', () => setOpen(mobile.matches && !sidebar.classList.contains('is-open')));
    mobile.addEventListener('change', () => {
      const focus = document.activeElement;
      setOpen(false, mobile.matches && sidebar.contains(focus));
      if (!mobile.matches && focus === toggle) activeLink?.focus();
    });
    window.addEventListener('resize', position);
    if (bar && 'ResizeObserver' in window) new ResizeObserver(position).observe(bar);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented && sidebar.classList.contains('is-open')) {
        event.preventDefault();
        setOpen(false, true);
      }
    });
    document.addEventListener('click', (event) => {
      if (!sidebar.classList.contains('is-open') || toggle.contains(event.target)) return;
      if (!sidebar.contains(event.target)) setOpen(false, sidebar.contains(document.activeElement));
    });
    document.addEventListener('focusin', (event) => {
      if (sidebar.classList.contains('is-open') && !toggle.contains(event.target) && !sidebar.contains(event.target)) setOpen(false);
    });
    sidebar.addEventListener('click', (event) => {
      const link = event.target.closest('a[href]');
      if (!link || !sidebar.classList.contains('is-open') || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const destination = new URL(link.href, document.baseURI);
      const samePage = destination.origin === location.origin && destination.pathname === location.pathname && destination.search === location.search;
      setOpen(false, samePage && !destination.hash);
    });
  }

  function predictionList(list, predictions, selected, choose) {
    list.classList.add('storm-predictions');
    list.replaceChildren(...predictions.map(([word, percentage], index) => {
      const row = make('li', 'prediction-row');
      const choice = button('prediction-choice', word);
      choice.setAttribute('aria-label', `${word}, ${percentage} percent`);
      press(choice, index === selected);
      choice.addEventListener('click', () => choose(index));
      const track = make('span', 'prob-track');
      const fill = make('span', 'prob-fill');
      fill.style.setProperty('--probability', `${percentage}%`);
      track.setAttribute('aria-hidden', 'true');
      track.append(fill);
      const value = make('span', 'prob-value', `${percentage}%`);
      value.setAttribute('aria-hidden', 'true');
      row.append(choice, track, value);
      return row;
    }));
  }

  function promptButtons(root, parent) {
    let controls = [...root.querySelectorAll('.prompt-tab')].slice(0, examples.length);
    if (controls.length !== examples.length) {
      let group = controls[0]?.parentElement;
      if (!group) {
        group = parent.appendChild(make('div', 'storm-prompts'));
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', 'Example prompts');
      }
      while (controls.length < examples.length) controls.push(group.appendChild(button('prompt-tab', examples[controls.length].prompt)));
    }
    controls.forEach((control, index) => {
      control.type = 'button';
      control.textContent = examples[index].prompt;
    });
    return controls;
  }

  function initStorm(root) {
    const body = root.querySelector('.exhibit-body') || root;
    const ui = part(root, '.storm-interface', body, () => make('div', 'storm-interface'));
    const prompts = promptButtons(root, ui);
    const toggle = document.getElementById('toggle-storm-btn') || ui.appendChild(button('btn btn-primary', 'Show the storm'));
    const stage = part(root, '.storm-stage', ui, () => make('div', 'storm-stage'));
    const sentence = part(root, '[data-storm-sentence], .storm-sentence, #storm-sentence', stage, () => make('p', 'storm-sentence'));
    const tokens = part(root, '[data-storm-tokens], .storm-tokens, #storm-tokens', stage, () => make('div', 'storm-tokens'));
    const scatter = part(root, '.storm-scatter', stage, () => make('div', 'storm-scatter'));
    const details = part(root, '[data-storm-details], #storm-details', ui, () => make('div', 'storm-details'));
    const caption = part(details, '.storm-caption', details, () => make('p', 'storm-caption', 'Illustrative next-token probabilities. Choose a prediction or select the outlined token to cycle through the choices.'));
    const rewrite = part(details, '.storm-rewrite', details, () => make('p', 'storm-rewrite'));
    const list = part(details, '[data-predictions], .storm-predictions', details, () => make('ul', 'storm-predictions'));
    const live = status(root);
    let active = 0;
    let showing = false;
    const selections = examples.map(() => 0);
    let tokenButton;

    sentence.classList.add('storm-sentence');
    tokens.classList.add('storm-tokens');
    scatter.setAttribute('aria-hidden', 'true');
    caption.id ||= 'storm-caption';
    details.id ||= 'storm-details';
    toggle.id = 'toggle-storm-btn';
    toggle.type = 'button';
    toggle.setAttribute('aria-controls', details.id);
    list.setAttribute('aria-describedby', caption.id);

    function currentWords() {
      const { words, slot, predictions } = examples[active];
      return words.map((word, index) => index === slot ? word.replace(/^\w+/, () => predictions[selections[active]][0]) : word);
    }

    function updateSentence() {
      const words = currentWords();
      sentence.textContent = words.join(' ');
      rewrite.textContent = `Current reply: ${sentence.textContent}`;
      if (tokenButton) {
        const token = words[examples[active].slot];
        tokenButton.textContent = token;
        tokenButton.setAttribute('aria-label', `Swap token: ${token}`);
      }
    }

    function choose(index) {
      selections[active] = index;
      updateSentence();
      list.querySelectorAll('.prediction-choice').forEach((choice, position) => press(choice, index === position));
      live.textContent = rewrite.textContent;
    }

    function renderStorm() {
      const { slot, predictions } = examples[active];
      tokens.replaceChildren(...currentWords().map((word, index) => {
        const token = index === slot ? button('storm-token', word) : make('span', 'storm-token', word);
        token.style.setProperty('--delay', `${index * 43}ms`);
        if (index === slot) {
          tokenButton = token;
          token.addEventListener('click', () => choose((selections[active] + 1) % predictions.length));
        } else token.setAttribute('aria-hidden', 'true');
        return token;
      }));
      scatter.replaceChildren(...Array.from(currentWords().join('').replace(/[^A-Za-z]/g, '')).slice(0, 30).map((letter, index) => {
        const glyph = make('span', 'storm-glyph', letter);
        glyph.style.setProperty('--x', `${3 + (index * 37 % 91)}%`);
        glyph.style.setProperty('--y', `${4 + (index * 11 % 24)}%`);
        glyph.style.setProperty('--delay', `${index % 9 * 24}ms`);
        glyph.style.setProperty('--drift', `${index % 2 ? -18 : 18}px`);
        return glyph;
      }));
      predictionList(list, predictions, selections[active], choose);
    }

    function render(message = '') {
      prompts.forEach((prompt, index) => press(prompt, index === active));
      root.classList.toggle('is-storming', showing);
      sentence.hidden = showing;
      tokens.hidden = !showing;
      scatter.hidden = !showing;
      details.hidden = !showing;
      toggle.textContent = showing ? 'Restore the sentence' : 'Show the storm';
      toggle.setAttribute('aria-expanded', String(showing));
      if (showing) renderStorm();
      else {
        tokenButton = undefined;
        tokens.replaceChildren();
        scatter.replaceChildren();
      }
      updateSentence();
      if (message) live.textContent = `${message} ${rewrite.textContent}`;
    }

    prompts.forEach((prompt, index) => prompt.addEventListener('click', () => {
      if (index === active) return;
      active = index;
      render('Prompt changed.');
    }));
    toggle.addEventListener('click', () => {
      showing = !showing;
      render(showing ? 'Tokens and predictions are visible.' : 'Sentence restored.');
    });
    render();
  }

  function initNextWord(root) {
    const body = root.querySelector('.exhibit-body') || root;
    const prompts = promptButtons(root, body);
    const fragment = part(root, '[data-next-prefix]', body, () => make('p', 'storm-rewrite'));
    const note = part(root, '[data-next-note]', body, () => make('p', 'storm-caption', 'Illustrative probabilities for the next token.'));
    const list = part(root, '[data-predictions]', body, () => make('ul', 'storm-predictions'));
    const live = status(root);
    const select = root.querySelector('select[data-prompt]');
    let active = 0;
    let selected = 0;

    function choose(index, announce) {
      selected = index;
      const { words, slot, predictions } = examples[active];
      fragment.textContent = `${words.slice(0, slot).join(' ')} ${predictions[selected][0]}`;
      list.querySelectorAll('.prediction-choice').forEach((choice, position) => press(choice, position === selected));
      if (announce) live.textContent = `Current continuation: ${fragment.textContent}.`;
    }

    function render(announce = false) {
      prompts.forEach((prompt, index) => press(prompt, index === active));
      if (select) select.selectedIndex = active;
      predictionList(list, examples[active].predictions, selected, (index) => choose(index, true));
      choose(selected, announce);
    }

    function setPrompt(index) {
      if (!examples[index] || index === active) return;
      active = index;
      selected = 0;
      render(true);
    }

    note.id ||= `next-word-note-${[...document.querySelectorAll('[data-widget="next-word"]')].indexOf(root) + 1}`;
    list.setAttribute('aria-describedby', note.id);
    prompts.forEach((prompt, index) => prompt.addEventListener('click', () => setPrompt(index)));
    select?.addEventListener('change', () => setPrompt(select.selectedIndex));
    render();
  }

  function initGlossary() {
    const terms = [...document.querySelectorAll('.term-btn[data-def]')];
    if (!terms.length) return;
    const popover = make('div', 'glossary-popover');
    const title = make('strong', 'glossary-title');
    const definition = make('div', 'glossary-definition');
    popover.id = 'wiki-glossary-definition';
    popover.hidden = true;
    popover.tabIndex = -1;
    popover.setAttribute('role', 'region');
    title.id = 'wiki-glossary-title';
    definition.id = 'wiki-glossary-text';
    popover.setAttribute('aria-labelledby', title.id);
    popover.setAttribute('aria-describedby', definition.id);
    popover.append(title, definition);
    document.body.append(popover);
    let active;

    function close(returnFocus = false) {
      if (!active) return;
      const trigger = active;
      active = undefined;
      trigger.setAttribute('aria-expanded', 'false');
      popover.hidden = true;
      if (returnFocus) trigger.focus();
    }

    function position() {
      if (!active) return;
      const anchor = active.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      if (anchor.bottom <= 0 || anchor.top >= height) {
        close();
        return;
      }
      const { offsetWidth, offsetHeight } = popover;
      const left = Math.max(12, Math.min(anchor.left, width - offsetWidth - 12));
      const top = anchor.bottom + offsetHeight + 20 <= height ? anchor.bottom + 8 : anchor.top - offsetHeight - 8;
      popover.style.left = `${left}px`;
      popover.style.top = `${Math.max(12, Math.min(top, height - offsetHeight - 12))}px`;
    }

    terms.forEach((term) => {
      term.type = 'button';
      term.setAttribute('aria-expanded', 'false');
      term.setAttribute('aria-controls', popover.id);
      term.addEventListener('click', () => {
        if (term === active) return close(true);
        close();
        active = term;
        title.textContent = term.dataset.term || term.textContent.trim();
        definition.textContent = term.dataset.def;
        popover.hidden = false;
        term.setAttribute('aria-expanded', 'true');
        position();
        if (!popover.hidden) popover.focus({ preventScroll: true });
      });
    });
    document.addEventListener('click', (event) => {
      if (active && !active.contains(event.target) && !popover.contains(event.target)) close(popover.contains(document.activeElement));
    });
    document.addEventListener('focusin', (event) => {
      if (active && !active.contains(event.target) && !popover.contains(event.target)) close();
    });
    document.addEventListener('keydown', (event) => {
      if (!active) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
      } else if (event.key === 'Tab' && popover.contains(document.activeElement)) {
        event.preventDefault();
        close(true);
      }
    }, true);
    window.addEventListener('resize', position);
    document.addEventListener('scroll', position, { capture: true, passive: true });
  }

  function initPanels(root) {
    const controls = [...root.querySelectorAll('button[data-show], button[data-target], button[data-mode], button[data-view], button[value], button[aria-controls]')];
    const panels = [...root.querySelectorAll('[data-panel], [data-view], [id]')].filter((node) => !node.matches('button'));
    const key = (panel) => panel.dataset.panel || panel.dataset.view || panel.id;
    const target = (control) => (control.dataset.show || control.dataset.target || control.dataset.mode || control.dataset.view || control.value || control.getAttribute('aria-controls') || '').replace(/^#/, '');
    const pairs = controls.map((control) => {
      const destination = target(control);
      return [control, destination && panels.find((panel) => key(panel) === destination || panel.id === destination)];
    }).filter(([, panel]) => panel);
    if (!pairs.length) return false;
    const views = new Set(pairs.map(([, panel]) => panel));
    const live = status(root);

    function show(panel, control, announce) {
      pairs.forEach(([item, destination]) => press(item, destination === panel));
      views.forEach((item) => { item.hidden = item !== panel; });
      if (announce) live.textContent = `${control.textContent.trim()} view selected.`;
    }

    pairs.forEach(([control, panel]) => {
      control.type = 'button';
      control.classList.add('seg-btn');
      if (panel.id) control.setAttribute('aria-controls', panel.id);
      control.addEventListener('click', () => show(panel, control, true));
    });
    const [initial, panel] = pairs.find(([control]) => control.getAttribute('aria-pressed') === 'true') || pairs.find(([, item]) => !item.hidden) || pairs[0];
    show(panel, initial, false);
    return true;
  }

  function initFilter(root, isResource) {
    const controls = [...root.querySelectorAll('button[data-filter]')];
    const select = root.querySelector('select[data-filter]');
    const listId = root.dataset.items;
    const scope = (listId && document.getElementById(listId.replace(/^#/, ''))) || root.closest('.wiki-main') || root.parentElement;
    const itemSelector = isResource ? '.resource-card, [data-resource-item]' : '.case-card, [data-case-item]';
    const items = [...scope.querySelectorAll(itemSelector)];
    if ((!controls.length && !select) || !items.length) return;
    const live = status(root);
    const empty = root.querySelector('[data-empty]');
    const normalize = (value) => value.trim().toLowerCase();

    function filter(value) {
      const wanted = normalize(value);
      const all = !wanted || wanted === 'all' || wanted === '*';
      let count = 0;
      items.forEach((item) => {
        const categories = [item.dataset.category, item.dataset.categories, item.dataset.tags, item.dataset.mechanism, item.dataset.type, item.dataset.filter].filter(Boolean).join(',');
        const tags = normalize(categories).split(/[,|]+/).map(normalize);
        item.hidden = !all && !tags.some((tag) => tag === wanted || tag.split(/\s+/).includes(wanted));
        if (!item.hidden) count += 1;
      });
      controls.forEach((control) => press(control, normalize(control.dataset.filter) === wanted));
      if (select && [...select.options].some((option) => option.value === value)) select.value = value;
      if (empty) empty.hidden = count !== 0;
      const noun = isResource ? 'resource' : 'case study';
      const plural = isResource ? 'resources' : 'case studies';
      live.textContent = `${count} ${count === 1 ? noun : plural} shown.`;
    }

    controls.forEach((control) => {
      control.type = 'button';
      control.addEventListener('click', () => filter(control.dataset.filter));
    });
    select?.addEventListener('change', () => filter(select.value));
    const initial = controls.find((control) => control.getAttribute('aria-pressed') === 'true') || controls.find((control) => ['all', '*'].includes(normalize(control.dataset.filter)));
    filter(select?.value ?? initial?.dataset.filter ?? controls[0].dataset.filter);
  }

  function initSelfCheck(root) {
    const form = root.matches('form') ? root : root.querySelector('form');
    const choices = [...root.querySelectorAll('input[type="checkbox"], input[type="radio"]')];
    if (!choices.length) return;
    const result = part(root, '[data-result], [data-status]', root, () => make('p', 'content-note'));
    const check = root.querySelector('button[data-check], button[data-action="check"]');
    const reset = root.querySelector('button[data-reset], button[data-action="reset"]');
    result.setAttribute('role', 'status');
    result.hidden = false;
    const initial = result.textContent.trim();

    function update() {
      const selected = choices.filter((choice) => choice.checked).length;
      const total = choices.filter((choice) => choice.type === 'checkbox').length + new Set(choices.filter((choice) => choice.type === 'radio').map((choice) => choice.name || choice)).size;
      result.classList.remove('sr-only');
      result.textContent = `${selected} of ${total} items marked. Use the resources below for any item you want to revisit.`;
    }

    function clear() {
      choices.forEach((choice) => { choice.checked = false; });
      result.textContent = initial;
      result.classList.toggle('sr-only', !initial);
    }

    choices.forEach((choice) => {
      choice.autocomplete = 'off';
      if (!check && !form?.querySelector('[type="submit"], button:not([type])')) choice.addEventListener('change', update);
    });
    form?.setAttribute('autocomplete', 'off');
    form?.addEventListener('submit', (event) => { event.preventDefault(); update(); });
    form?.addEventListener('reset', (event) => { event.preventDefault(); clear(); });
    if (check) {
      check.type = 'button';
      check.addEventListener('click', update);
    }
    if (reset) {
      reset.type = 'button';
      reset.addEventListener('click', clear);
    }
    clear();
  }

  function init() {
    initNav();
    initGlossary();
    document.querySelectorAll('#storm-exhibit').forEach(initStorm);
    document.querySelectorAll('[data-widget="next-word"]').forEach(initNextWord);
    document.querySelectorAll('[data-widget="twins-reveal"], [data-widget="ullman-bag"], [data-widget="warmth-compare"]').forEach(initPanels);
    document.querySelectorAll('[data-widget="case-filter"]').forEach((root) => initFilter(root, false));
    document.querySelectorAll('[data-widget="resource-filter"]').forEach((root) => initFilter(root, true));
    document.querySelectorAll('[data-widget="self-check"]').forEach(initSelfCheck);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
