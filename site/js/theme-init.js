// Runs before the page paints, so the chosen theme and language apply without a flash.
// ?theme=dark|light and ?lang=ko|en override the saved choice for this visit.
(function () {
  var root = document.documentElement;
  try {
    var q = new URLSearchParams(location.search);
    var theme = q.get('theme') || localStorage.getItem('plexus-lang.theme');
    if (theme !== 'dark' && theme !== 'light') theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    var lang = q.get('lang') || localStorage.getItem('plexus-lang.lang');
    if (lang !== 'ko' && lang !== 'en') lang = (navigator.language || '').toLowerCase().indexOf('ko') === 0 ? 'ko' : 'en';
    root.dataset.theme = theme;
    root.lang = lang;
  } catch (e) {
    root.dataset.theme = 'light';
  }
})();
