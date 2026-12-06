(() => {
  const header = document.querySelector('#topbar, #hdr');
  if (!header || !header.querySelector('#menu-btn, #menu-toggle')) return;

  const mobile = window.matchMedia('(max-width: 900px)');
  let idleTimer;

  function headerVisible() {
    return !header.classList.contains('hidden') && header.getClientRects().length > 0;
  }

  function reset() {
    clearTimeout(idleTimer);
    document.body.classList.remove('mobile-scroll-active');
  }

  function onScroll() {
    if (!mobile.matches || !headerVisible()) {
      reset();
      return;
    }
    document.body.classList.add('mobile-scroll-active');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(reset, 650);
  }

  function onScrollEnd() {
    if (!mobile.matches || !document.body.classList.contains('mobile-scroll-active')) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(reset, 450);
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
