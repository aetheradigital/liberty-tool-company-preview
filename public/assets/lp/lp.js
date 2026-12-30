/* Campaign landing pages — shared script.
   - Keeps the ad's UTM / click IDs for the visit and passes them to checkout and bookings.
   - "Buy" buttons go straight to Shopify checkout (cart permalink) for the item or bundle.
   - Booking blocks show real Cal.com times through the LTC API and book them.
   - Sends dataLayer events for Google Tag Manager: lp_buy_click, lp_booking_complete. */
(function () {
  var API = window.LTC_API_BASE || 'https://ltc-api-z2o9.onrender.com';
  var SHOP_URL = 'https://thetapecaddy.myshopify.com';
  var TZ_SITE = 'America/Los_Angeles';
  var KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'fbclid', 'li_fat_id'];
  window.dataLayer = window.dataLayer || [];
  function push(ev, data) { var o = { event: ev }; for (var k in data) o[k] = data[k]; window.dataLayer.push(o); }

  // ---------- attribution ----------
  var utm = {};
  try { utm = JSON.parse(sessionStorage.getItem('ltc_utm') || '{}'); } catch (e) {}
  var q = new URLSearchParams(location.search), fresh = false;
  KEYS.forEach(function (k) { var v = q.get(k); if (v) { utm[k] = v.slice(0, 120); fresh = true; } });
  if (fresh || !utm.landing) utm.landing = location.pathname;
  try { sessionStorage.setItem('ltc_utm', JSON.stringify(utm)); } catch (e) {}
  var CAMPAIGN = document.body.getAttribute('data-campaign') || '';
  function utmLine() {
    var parts = [];
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (k) { if (utm[k]) parts.push(k + '=' + utm[k]); });
    if (utm.gclid) parts.push('gclid'); if (utm.fbclid) parts.push('fbclid'); if (utm.li_fat_id) parts.push('linkedin click');
    return 'Landing page: ' + (utm.landing || location.pathname) + (parts.length ? ' · ' + parts.join(' · ') : '');
  }

  // ---------- buy now -> Shopify checkout ----------
  function variants(handles) {
    var ctl = window.AbortController ? new AbortController() : null; if (ctl) setTimeout(function () { ctl.abort(); }, 12000);
    return fetch(API + '/api/shop/variants?handles=' + encodeURIComponent(handles.join(',')), ctl ? { signal: ctl.signal } : {})
      .then(function (r) { if (!r.ok) throw new Error('api'); return r.json(); })
      .then(function (j) { return (j && j.variants) || {}; });
  }
  function viaShopify(h) {
    return fetch(SHOP_URL + '/products/' + h + '.js').then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { var v = j && j.variants && (j.variants.filter(function (x) { return x.available; })[0] || j.variants[0]); return v ? { id: v.id } : null; });
  }
  function viaRef(u) { return window.ltcRef ? ltcRef.url(u) : u; } // an affiliate's code, when one sent them (ltc-ref.js)
  function checkoutUrl(lines) {
    var path = lines.map(function (l) { return l.id + ':' + l.qty; }).join(',');
    var p = new URLSearchParams();
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].forEach(function (k) { if (utm[k]) p.set('attributes[' + k + ']', utm[k]); });
    p.set('attributes[landing_page]', utm.landing || location.pathname);
    if (utm.utm_source) p.set('ref', utm.utm_source);
    return viaRef(SHOP_URL + '/cart/' + path + '?' + p.toString());
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-buy]'); if (!b) return;
    e.preventDefault(); if (b.disabled) return;
    var items = b.getAttribute('data-buy').split(',').map(function (s) { var p = s.split(':'); return { h: p[0].trim(), qty: Math.max(1, parseInt(p[1] || '1', 10)) }; });
    var label = b.innerHTML; b.disabled = true; b.textContent = 'Opening checkout…';
    push('lp_buy_click', { lp_campaign: CAMPAIGN, lp_item: b.getAttribute('data-buy'), value: Number(b.getAttribute('data-value') || 0), currency: 'USD' });
    var handles = items.map(function (i) { return i.h; });
    variants(handles).catch(function () { return {}; }).then(function (v) {
      return Promise.all(items.map(function (i) { return v[i.h] && v[i.h].id ? { id: v[i.h].id } : viaShopify(i.h).catch(function () { return null; }); }));
    }).then(function (found) {
      if (found.every(Boolean)) { location.href = checkoutUrl(found.map(function (f, n) { return { id: String(f.id).replace(/\D/g, ''), qty: items[n].qty }; })); return; }
      location.href = viaRef(SHOP_URL + '/products/' + items[0].h); // last resort: the product page
    }).catch(function () { b.disabled = false; b.innerHTML = label; alert("We couldn't open checkout. Text or call 626-339-5555 and we'll get you set up."); });
  });

  // ---------- booking ----------
  function el(tag, attrs, text) { var n = document.createElement(tag); for (var k in attrs || {}) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; }
  function dayLabel(date) { var d = new Date(date + 'T12:00:00Z'); return { dow: d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }), md: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) }; }
  function userTz() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || TZ_SITE; } catch (e) { return TZ_SITE; } }
  function timeLabel(iso) { return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: userTz() }); }
  function api(path, opts) {
    return fetch(API + path, opts).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || 'failed'); e.status = r.status; throw e; } return j; }); });
  }

  document.querySelectorAll('[data-book]').forEach(function (box) {
    var meetings = JSON.parse(box.getAttribute('data-book')); // [{key, label, topic}]
    var cur = meetings[0], days = [], dayIx = 0, slot = null, usedMeeting = '';
    var seg = box.querySelector('.seg'), daysEl = box.querySelector('.days'), slotsEl = box.querySelector('.slots'),
      status = box.querySelector('.slot-status'), form = box.querySelector('form'), msg = box.querySelector('.msg'),
      doneEl = box.querySelector('.done'), pick = box.querySelector('.picked');
    if (seg) meetings.forEach(function (m, i) {
      var b = el('button', { type: 'button', 'aria-pressed': i === 0 ? 'true' : 'false' }, m.label);
      b.addEventListener('click', function () { cur = m; seg.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); }); var c = box.querySelector('[name=company]'); if (c) c.required = !!m.company; load(); });
      seg.appendChild(b);
    });
    function renderSlots() {
      slotsEl.innerHTML = ''; slot = null; pick.textContent = 'Pick a time above.';
      var d = days[dayIx]; if (!d) return;
      d.slots.forEach(function (s) {
        var b = el('button', { type: 'button', 'aria-pressed': 'false' }, timeLabel(s));
        b.addEventListener('click', function () { slot = s; slotsEl.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); }); var l = dayLabel(d.date); pick.textContent = 'Your time: ' + l.dow + ' ' + l.md + ' at ' + timeLabel(s) + ' (your time zone).'; });
        slotsEl.appendChild(b);
      });
    }
    function renderDays() {
      daysEl.innerHTML = '';
      days.forEach(function (d, i) {
        var l = dayLabel(d.date), b = el('button', { type: 'button', 'aria-pressed': i === dayIx ? 'true' : 'false', 'aria-label': l.dow + ' ' + l.md });
        b.appendChild(el('span', {}, l.dow)); b.appendChild(el('b', {}, l.md));
        b.addEventListener('click', function () { dayIx = i; renderDays(); renderSlots(); });
        daysEl.appendChild(b);
      });
    }
    function load() {
      daysEl.innerHTML = ''; slotsEl.innerHTML = ''; status.textContent = 'Loading open times…'; slot = null;
      var want = cur.key;
      api('/api/cal/website/slots?days=14&meeting=' + encodeURIComponent(want)).then(function (j) {
        if (cur.key !== want) return;
        days = (j.days || []).filter(function (d) { return d.slots && d.slots.length; }).slice(0, 10); usedMeeting = j.meeting || want; dayIx = 0;
        status.textContent = days.length ? '' : 'No open times online right now. Text or call 626-339-5555 and we’ll set one up.';
        renderDays(); renderSlots();
      }).catch(function () { status.textContent = 'Open times didn’t load. Text or call 626-339-5555 and we’ll set one up.'; });
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault(); msg.className = 'msg'; msg.textContent = '';
      var f = form.elements, v = function (n) { var x = f.namedItem(n); return x ? String(x.value || '').trim() : ''; };
      if (!slot) { msg.className = 'msg err'; msg.textContent = 'Pick a day and time first.'; return; }
      if (!v('name') || !v('email')) { msg.className = 'msg err'; msg.textContent = 'Please add your name and email.'; return; }
      if (v('phone').replace(/\D/g, '').length < 10) { msg.className = 'msg err'; msg.textContent = 'Please add a cell number so we can call you.'; return; }
      var extra = [];
      form.querySelectorAll('[data-note]').forEach(function (x) { if (x.value) extra.push(x.getAttribute('data-note') + ': ' + x.value); });
      if (v('notes')) extra.push(v('notes'));
      extra.push(utmLine());
      var btn = form.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Booking…';
      api('/api/cal/website/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        meeting: usedMeeting || cur.key, start: slot, name: v('name'), email: v('email'), phone: v('phone'), company: v('company'),
        notes: extra.join('\n'), topic: cur.topic, timeZone: userTz(), website: v('website'), utm: utm }) })
        .then(function () {
          push('lp_booking_complete', { lp_campaign: CAMPAIGN, lp_meeting: cur.key });
          form.hidden = true; box.querySelector('.picker').hidden = true; if (seg) seg.hidden = true;
          doneEl.hidden = false; doneEl.querySelector('.when').textContent = pick.textContent.replace('Your time: ', '');
        })
        .catch(function (err) {
          btn.disabled = false; btn.textContent = 'Book It';
          var taken = err.status === 409 || /not available|already|taken|busy/i.test(err.message || '');
          msg.className = 'msg err';
          msg.textContent = taken ? 'That time was just taken. Pick another time.' : 'We couldn’t book that online. Text or call 626-339-5555 and we’ll set it up.';
          if (taken) load();
        });
    });
    load();
  });

  // ---------- ambassador earnings illustration ----------
  var rng = document.getElementById('amb-range');
  // $350 and $750 model buttons set the slider.
  Array.prototype.forEach.call(document.querySelectorAll('.amb-tier'), function (b) {
    b.addEventListener('click', function () {
      if (!rng) return;
      rng.value = b.getAttribute('data-caddies');
      rng.dispatchEvent(new Event('input', { bubbles: true }));
      Array.prototype.forEach.call(document.querySelectorAll('.amb-tier'), function (x) { x.classList.toggle('on', x === b); });
    });
  });
  if (rng) {
    var out = document.getElementById('amb-out'), cnt = document.getElementById('amb-count');
    var upd = function () { var n = Number(rng.value); cnt.textContent = n; out.textContent = '$' + (n * 10).toLocaleString('en-US'); };
    rng.addEventListener('input', upd); upd();
  }
})();
