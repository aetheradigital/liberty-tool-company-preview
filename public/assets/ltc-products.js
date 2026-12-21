/* Products from the LTC Admin (Products page): names, retail prices, text, photos and what's shown.
   Each page ships with its own copy of the product list and keeps it if this can't load. ltcProducts(fn) calls fn
   with the last list this browser saw (right away) and again when a newer one arrives (within a minute of an edit). */
(function () {
  var KEY = 'ltc-live-products-v1', fns = [], list = null, h = location.hostname;
  // The release build pre-renders pages in headless Chrome; live data is filled in by visitors' browsers only.
  var off = navigator.webdriver || !window.fetch;
  var API = window.LTC_PORTAL_API || (/(^|\.)libertytoolcompany\.com$/.test(h) ? 'https://partner.libertytoolcompany.com' : 'https://ltc-portal-test.onrender.com');
  function good(l) { return Array.isArray(l) && l.length > 0 && l.every(function (p) { return p && p.id && p.name && p.price > 0; }); }
  function run(fn) { try { fn(list); } catch (e) { if (window.console) console.error('ltc-products', e); } }
  window.ltcProducts = function (fn) { fns.push(fn); if (list) run(fn); };
  if (off) return;
  try { var c = JSON.parse(localStorage.getItem(KEY) || 'null'); if (c && Date.now() - c.at < 864e5 && good(c.list)) list = c.list; } catch (e) {}
  fetch(API + '/api/public/products', { credentials: 'omit' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    var l = j && j.products;
    if (!good(l)) return;
    try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), list: l })); } catch (e) {}
    if (JSON.stringify(l) === JSON.stringify(list)) return;
    list = l; fns.forEach(run);
  }).catch(function () {});
  window.ltcMoney = function (n) { n = Math.round(n * 100) / 100; return '$' + n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); };

  // Landing pages: product cards ([data-buy] inside .prod), the kit comparison table and any [data-ltc-price="<product id>"].
  var KIT = { four: ['lowboy', 'c2', 'c4', 'c6'], triple: ['lowboy', 'c4', 'c6'], cove: ['c4', 'c6'], ddd: ['lowboy', 'c4'] };
  window.ltcKitSave = function (by, id) { var k = KIT[id]; if (!k || !by[id] || !k.every(function (x) { return by[x]; })) return null; var sum = k.reduce(function (a, x) { return a + by[x].price; }, 0); return { sum: Math.round(sum * 100) / 100, save: Math.round((sum - by[id].price) * 100) / 100 }; };
  function cards() {
    window.ltcProducts(function (l) {
      var by = {}, handle = {}, set = function (el, v) { if (el) el.textContent = v; };
      l.forEach(function (p) { by[p.id] = p; if (p.handle) handle[p.handle] = p; });
      document.querySelectorAll('[data-buy]').forEach(function (b) {
        var hs = b.getAttribute('data-buy'); if (hs.indexOf(',') >= 0 || hs.indexOf(':') >= 0) return;
        var p = handle[hs], card = b.closest('.prod');
        if (!p) { if (card) card.hidden = true; else b.hidden = true; return; }
        b.hidden = false; b.setAttribute('data-value', p.price);
        if (!card) return;
        card.hidden = false; set(card.querySelector('.price'), ltcMoney(p.price));
        var im = card.querySelector('img'), ph = p.photos[0], k = ltcKitSave(by, p.id), sv = card.querySelector('.save');
        if (im && ph && !ph.own) im.src = ph.url;
        if (sv && k) { sv.textContent = 'Save ' + ltcMoney(k.save) + ' vs. separately'; sv.hidden = !(k.save > 0); }
      });
      document.querySelectorAll('[data-ltc-price]').forEach(function (el) { var p = by[el.getAttribute('data-ltc-price')]; if (p) el.textContent = ltcMoney(p.price); });
      document.querySelectorAll('tr[data-ltc-kit]').forEach(function (tr) {
        var id = tr.getAttribute('data-ltc-kit'), k = ltcKitSave(by, id), td = tr.children, n = td.length;
        tr.hidden = !by[id]; if (!k) return;
        set(td[n - 3], ltcMoney(k.sum)); set(td[n - 2], ltcMoney(by[id].price)); set(td[n - 1], k.save > 0 ? ltcMoney(k.save) : '—');
      });
    });
  }
  if (document.currentScript && document.currentScript.hasAttribute('data-cards')) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', cards); else cards(); }
})();
