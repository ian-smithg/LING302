(() => {
  'use strict';

  function initSiteNav() {
    const shell = document.querySelector('[data-site-shell]');
    const menu = document.getElementById('site-menu');
    const toggle = shell?.querySelector('[data-menu-toggle]');
    if (!shell || !menu || !toggle) return;

    const probeRoot = shell.closest('.site-redesign') || shell;
    const isMobile = () => getComputedStyle(probeRoot).getPropertyValue('--site-layout').trim() !== 'desktop';
    const activeLink = menu.querySelector('[aria-current="page"]') || menu.querySelector('a[href]');

    toggle.setAttribute('aria-controls', menu.id);
    shell.classList.add('is-enhanced');

    function setOpen(open, returnFocus = false) {
      const mobile = isMobile();
      const shouldOpen = Boolean(open) && mobile;
      menu.classList.toggle('is-open', shouldOpen);
      toggle.setAttribute('aria-expanded', String(shouldOpen));
      if (shouldOpen) {
        activeLink?.focus();
      } else if (returnFocus && mobile) {
        toggle.focus();
      }
    }

    function syncLayout() {
      const mobile = isMobile();
      if (!mobile) {
        const focusInToggle = document.activeElement === toggle;
        setOpen(false, false);
        if (focusInToggle) activeLink?.focus();
      }
    }

    setOpen(false, false);

    toggle.addEventListener('click', () => {
      if (!isMobile()) return;
      setOpen(!menu.classList.contains('is-open'), false);
    });

    window.addEventListener('resize', syncLayout);
    if ('ResizeObserver' in window) {
      new ResizeObserver(syncLayout).observe(shell);
    }

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented && menu.classList.contains('is-open')) {
        event.preventDefault();
        setOpen(false, true);
      }
    });

    document.addEventListener('click', (event) => {
      if (!menu.classList.contains('is-open')) return;
      if (toggle.contains(event.target) || menu.contains(event.target)) return;
      setOpen(false, menu.contains(document.activeElement));
    });

    document.addEventListener('focusin', (event) => {
      if (!menu.classList.contains('is-open')) return;
      if (!toggle.contains(event.target) && !menu.contains(event.target)) {
        setOpen(false, false);
      }
    });

    menu.addEventListener('click', (event) => {
      const link = event.target.closest('a[href]');
      if (!link || !menu.classList.contains('is-open') || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const destination = new URL(link.href, document.baseURI);
      const samePage = destination.origin === location.origin && destination.pathname === location.pathname && destination.search === location.search;
      setOpen(false, samePage && !destination.hash);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSiteNav, { once: true });
  } else {
    initSiteNav();
  }
})();
