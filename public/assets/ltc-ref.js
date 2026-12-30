/* Affiliate links. Remembers which affiliate sent this visitor and puts their code on the Shopify order.
   Someone arrives with ?ref=<code> (added by the affiliate's link, affiliate.libertytoolcompany.com/r/<code>, or typed by hand).
   The code is kept for the credit window and added to every link and checkout that goes to Shopify:
     cart links   -> attributes[ltc_ref], attributes[ltc_click] (they arrive on the order) and ref
     store pages  -> ref (Shopify keeps it with the visit)
   If the affiliate has a promo code, its discount is applied the same way, so buyers don't have to type it.
   The newest affiliate link wins. The portal decides who gets credit; this only carries the code.
   Also works on another site, like thetapecaddy.com: <script src="https://libertytoolcompany.com/assets/ltc-ref.js" defer></script>
   Pages that send people to Shopify from code must pass the address through ltcRef.url(). */
(function () {
  if (window.ltcRef) return;
  var KEY = 'ltc_ref', DAY = 864e5, h = location.hostname, own = /(^|\.)libertytoolcompany\.com$/.test(h);
  var API = window.LTC_PORTAL_API || (/\.onrender\.com$|^localhost$|^127\.0\.0\.1$/.test(h) ? 'https://ltc-portal-test.onrender.com' : 'https://partner.libertytoolcompany.com');
  var OK = /^[a-z0-9][a-z0-9_-]{1,39}$/i, TOKEN = /^[\w-]{8,40}$/, PROMO = /^[a-z0-9][a-z0-9_-]{2,29}$/i;
  var SHOP = /(^|\.)myshopify\.com$/i;
  function cookie() { var m = document.cookie.match(/(?:^|; )ltc_ref=([^;]+)/), p = m ? decodeURIComponent(m[1]).split('.') : []; return OK.test(p[0] || '') ? { c: p[0], k: TOKEN.test(p[1] || '') ? p[1] : '', d: PROMO.test(p[2] || '') ? p[2] : '' } : null; }
  function get() {
    var r = null;
    try { r = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    if (r && (!OK.test(r.c || '') || !(r.until > Date.now()))) { try { localStorage.removeItem(KEY); } catch (e) {} r = null; }
    return r || cookie();
  }
  function keep(code, token, days, promo) {
    promo = PROMO.test(promo || '') ? promo : '';
    var ms = (days || 30) * DAY, sent = cookie();
    try { localStorage.setItem(KEY, JSON.stringify({ c: code, k: token || '', d: promo, at: Date.now(), until: Date.now() + ms })); } catch (e) {}
    if (sent && token && sent.k === token) return; // the link already set it, for LTC's own number of days
    try { document.cookie = 'ltc_ref=' + encodeURIComponent(code + '.' + (token || '') + (promo ? '.' + promo : '')) + '; path=/; max-age=' + Math.round(ms / 1000) + '; samesite=lax' + (location.protocol === 'https:' ? '; secure' : '') + (own ? '; domain=.libertytoolcompany.com' : ''); } catch (e) {}
  }
  function url(u) {
    var r = get(), x;
    if (!r) return u;
    try { x = new URL(u, location.href); } catch (e) { return u; }
    if (!SHOP.test(x.hostname)) return u;
    var cart = /^\/cart\/\d/.test(x.pathname), d = PROMO.test(r.d || '') ? r.d : '';
    if (cart) { x.searchParams.set('attributes[ltc_ref]', r.c); if (r.k) x.searchParams.set('attributes[ltc_click]', r.k); if (d && !x.searchParams.get('discount')) x.searchParams.set('discount', d); }
    if (/^\/discount\//.test(x.pathname)) return x.href; // already done
    x.searchParams.set('ref', r.c);
    // Shopify's own address for "apply this code, then open that page".
    if (d && /^\/(products|collections)\//.test(x.pathname)) return x.origin + '/discount/' + encodeURIComponent(d) + '?redirect=' + encodeURIComponent(x.pathname + x.search);
    return x.href;
  }
  // For carts built through Shopify's Storefront API.
  function attributes() { var r = get(); return r ? [{ key: 'ltc_ref', value: r.c }].concat(r.k ? [{ key: 'ltc_click', value: r.k }] : []) : []; }
  window.ltcRef = { get: get, url: url, attributes: attributes };

  // Plain links to the store, whenever they're clicked or opened in a new tab.
  ['click', 'auxclick', 'contextmenu'].forEach(function (ev) {
    document.addEventListener(ev, function (e) { var a = e.target && e.target.closest && e.target.closest('a[href]'); if (a && SHOP.test(a.hostname)) a.href = url(a.href); }, true);
  });

  var q = new URLSearchParams(location.search), code = q.get('ref') || '', token = q.get('rc') || '', promo = q.get('dc') || '';
  if (!OK.test(code)) return;
  if (TOKEN.test(token)) {
    keep(code, token, 0, promo);
    // Take the one-time token out of the address, so a copied link counts as a new visit.
    try { q.delete('rc'); q.delete('dc'); history.replaceState(history.state, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash); } catch (e) {}
    return;
  }
  var was = get();
  if (was && was.k && was.c.toLowerCase() === code.toLowerCase() && was.at > Date.now() - 18e5) return; // a reload, not a new visit
  if (!window.fetch) return;
  fetch(API + '/api/public/ref?' + new URLSearchParams({ c: code, p: location.pathname, r: document.referrer || '', s: q.get('s') || '' }), { credentials: 'omit' })
    .then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && j.ok) keep(j.code, j.token, j.days, j.promo); }).catch(function () {});
})();
