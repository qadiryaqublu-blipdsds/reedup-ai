(() => {
  const header = document.querySelector('#topbar, #hdr');
  const sourceNav = document.querySelector('#nav, #main-menu');
  if (!header || !sourceNav) return;

  const mobile = window.matchMedia('(max-width: 900px)');
  const picker = document.createElement('details');
  picker.className = 'mobile-section-picker';
  picker.innerHTML = '<summary aria-label="Bölmə seç"><span>Bölmələr</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></summary>';

  const list = document.createElement('nav');
  list.className = 'mobile-section-picker__list';
  list.setAttribute('aria-label', 'Bölmə seçimi');
  picker.append(list);
  document.body.append(picker);

  let idleTimer;
  let optionPairs = [];

  function headerVisible() {
    return !header.classList.contains('hidden') && header.getClientRects().length > 0;
  }

  function updateOptions() {
    const seen = new Set();
    const links = [...sourceNav.querySelectorAll('a[href]')].filter((link) => {
      if (link.closest('.nav-head, .nav-foot')) return false;
      const href = link.getAttribute('href');
      const text = link.textContent.trim();
      if (!href || href === '#' || !text || seen.has(href)) return false;
      seen.add(href);
      return true;
    });

    list.replaceChildren();
    optionPairs = [];
    for (const source of links) {
      const option = document.createElement('a');
      option.href = source.getAttribute('href');
      option.textContent = source.textContent.trim();
      option.addEventListener('click', () => { picker.open = false; });
      list.append(option);
      optionPairs.push([source, option]);
    }
    return links.length > 0;
  }

  function updateActiveOption() {
    for (const [source, option] of optionPairs) {
      if (source.classList.contains('active') || source.getAttribute('aria-current')) {
        option.setAttribute('aria-current', 'page');
      } else {
        option.removeAttribute('aria-current');
      }
    }
  }

  function reset() {
    clearTimeout(idleTimer);
    picker.open = false;
    document.body.classList.remove('mobile-scroll-active');
  }

  function onScroll() {
    if (!mobile.matches || !headerVisible()) {
      reset();
      return;
    }
    if (!document.body.classList.contains('mobile-scroll-active')) {
      if (!updateOptions()) {
        reset();
        return;
      }
      document.body.classList.add('mobile-scroll-active');
    }
    updateActiveOption();
    picker.open = true;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(reset, 650);
  }

  function onScrollEnd() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(reset, 800);
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('scrollend', onScrollEnd, { passive: true });
  window.addEventListener('resize', () => {
    if (!mobile.matches) reset();
  }, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) reset();
  });
  new MutationObserver(() => {
    if (!headerVisible()) reset();
  }).observe(header, { attributes: true, attributeFilter: ['class'] });
})();
