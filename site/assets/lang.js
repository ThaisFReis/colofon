// Shows each page in the reader's language: the one they picked (shared with the app), else the browser's.
(() => {
  const key = 'colofon:lang';
  const page = document.documentElement.lang.toLowerCase().startsWith('pt') ? 'pt' : 'en';
  let saved;
  // Without storage a manual choice could not be remembered, so nothing is redirected.
  try { saved = localStorage.getItem(key); } catch { return; }
  const wanted = saved === 'pt' || saved === 'en' ? saved : (navigator.language || '').toLowerCase().startsWith('pt') ? 'pt' : 'en';
  // Only on arrival: links inside the site and the app already carry the reader's language.
  const arriving = !document.referrer.startsWith(location.origin + '/');
  if (arriving && wanted !== page) {
    const other = document.querySelector(`link[rel="alternate"][hreflang="${wanted === 'pt' ? 'pt-BR' : 'en'}"]`);
    if (other) location.replace(other.href + location.hash);
  }
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('.lang a');
    if (link) try { localStorage.setItem(key, link.hreflang.startsWith('pt') ? 'pt' : 'en'); } catch { /* keep the click working */ }
  });
})();
