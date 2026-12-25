/* أدوات مفتوحة — search engine (client side, no server, no tracking) */
(function () {
  'use strict';

  var PAGE = 20;
  var state = { q: '', cat: 'all', sort: 'stars', all: [], hits: [], shown: 0, details: null, detailsReady: false, df: new Map(), total: 1 };
  var el = {
    form: document.getElementById('search-form'),
    input: document.getElementById('q'),
    clear: document.getElementById('clear'),
    box: document.querySelector('.search-box'),
    chips: document.getElementById('chips'),
    list: document.getElementById('list'),
    count: document.getElementById('count'),
    sortStars: document.getElementById('sort-stars'),
    sortRecent: document.getElementById('sort-recent'),
    sentinel: document.getElementById('sentinel'),
    gen: document.getElementById('gen')
  };

  var AR_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
  var AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
  var STOP = ('من في على عن الى او و مع عايز عاوز اريد محتاج عايزه لاقي ابحث اداة ادوات حاجه حاجة ازاي كيف هل لي ان انا عشان علشان كمان برضه ' +
    'the a an of for to and or with my me i want need tool tools app apps best top free open source').split(' ');

  function normalize(s) {
    return String(s || '').toLowerCase()
      .replace(/[٠-٩]/g, function (d) { return AR_DIGITS[d] || d; })
      .replace(AR_DIACRITICS, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }
  var STOP_SET = new Set(STOP.map(normalize));

  var lexIndex = new Map(); // term -> group array
  function buildLex(groups) {
    (groups || []).forEach(function (group) {
      group.forEach(function (t) { lexIndex.set(normalize(t), group.map(normalize)); });
    });
  }
  var lexTerms = [];
  function lexReady() { lexTerms = Array.from(lexIndex.keys()).filter(function (t) { return t.length >= 3; }); }

  function idf(v) {
    var d = state.df.get(v) || 0;
    return 1 + Math.log(1 + state.total / (1 + d));
  }

  function buildDf() {
    var df = new Map();
    state.all.forEach(function (t) {
      var seen = new Set(t._kwTokens.concat(t._nameTokens));
      seen.forEach(function (tok) { df.set(tok, (df.get(tok) || 0) + 1); });
    });
    state.df = df;
    state.total = Math.max(1, state.all.length);
  }

  function variants(token) {
    var out = new Set([token]);
    if (token.length > 4 && token.indexOf('ال') === 0) out.add(token.slice(2));
    if (lexIndex.has(token)) {
      lexIndex.get(token).forEach(function (v) { out.add(v); });
    } else if (token.length >= 4) {
      var n = 0;
      for (var i = 0; i < lexTerms.length && n < 3; i++) {
        var t = lexTerms[i];
        if (t.indexOf(token) === 0 || (token.length >= 5 && token.indexOf(t) === 0)) {
          lexIndex.get(t).forEach(function (v) { out.add(v); });
          n++;
        }
      }
    }
    return Array.from(out).filter(function (v) { return v.indexOf(' ') === -1; });
  }

  function fmtStars(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(1).replace('.0', '') + 'M';
    if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.0', '') + 'k';
    return String(n);
  }
  var dateFmt = null;
  try { dateFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) { dateFmt = null; }
  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso + 'T00:00:00Z');
    if (isNaN(d.getTime())) return iso;
    return dateFmt ? dateFmt.format(d) : iso;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------- scoring ----------
  function prepare(tool) {
    var full = tool.f;
    var slash = full.indexOf('/');
    var owner = slash > 0 ? full.slice(0, slash) : '';
    var name = slash > 0 ? full.slice(slash + 1) : full;
    var nameTokens = normalize(name.replace(/[-_.]/g, ' ')).split(' ').filter(Boolean);
    tool._owner = owner;
    tool._name = name;
    tool._nameNorm = normalize(name);
    tool._nameTokens = nameTokens;
    tool._kwTokens = tool.k ? tool.k.split(' ') : [];
    tool._kwSet = new Set(tool._kwTokens);
    tool._descNorm = '';
    tool._descSet = new Set();
    tool._descArr = [];
    return tool;
  }

  function search(raw) {
    var q = normalize(raw);
    var tokens = q.split(' ').filter(function (t) { return t.length > 0 && !STOP_SET.has(t); });
    var base = state.all.filter(function (t) { return state.cat === 'all' || t.x.indexOf(state.cat) !== -1; });

    if (!tokens.length) {
      var res = base.slice();
      return { tokens: [], list: res };
    }

    var groups = tokens.map(function (t) { return { token: t, vars: variants(t) }; });
    var need = Math.max(1, Math.ceil(groups.length * 0.5));
    var out = [];

    for (var i = 0; i < base.length; i++) {
      var t = base[i];
      var score = 0, matched = 0;
      for (var g = 0; g < groups.length; g++) {
        var vars = groups[g].vars, hit = 0, w = 1;
        for (var v = 0; v < vars.length; v++) {
          var val = vars[v];
          if (val.length < 2) continue;
          if (t._nameNorm === val) { hit = Math.max(hit, 18); }
          else if (t._nameTokens.indexOf(val) !== -1) { hit = Math.max(hit, 14); }
          else if (val.length >= 3 && t._nameNorm.indexOf(val) === 0) { hit = Math.max(hit, 10); }
          else if (t._kwSet.has(val)) { hit = Math.max(hit, 7); }
          else if (t._descSet.has(val)) { hit = Math.max(hit, 5); }
          else if (val.length >= 4 && t._nameTokens.some(function (nt) { return nt.indexOf(val) === 0; })) { hit = Math.max(hit, 8); }
          else if (val.length >= 4 && t._kwTokens.some(function (kt) { return kt.indexOf(val) === 0; })) { hit = Math.max(hit, 4); }
          else if (val.length >= 4 && t._descArr.some(function (dt) { return dt.indexOf(val) === 0; })) { hit = Math.max(hit, 3); }
        }
        for (var ww = 0; ww < vars.length; ww++) { if (vars[ww].length >= 2) { var cand = idf(vars[ww]); if (cand > w) w = cand; } }
        if (hit) { matched++; score += hit * w / 3; }
      }
      if (matched < need) continue;
      if (q.length > 5 && (t._nameNorm.indexOf(q) !== -1 || (t._descNorm && t._descNorm.indexOf(q) !== -1))) score += 22;
      score += Math.min(6, Math.log10(Math.max(10, t.s)) * 1.6);
      out.push({ t: t, score: score });
    }

    out.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return b.t.s - a.t.s;
    });
    return { tokens: tokens, list: out.map(function (o) { return o.t; }) };
  }

  // ---------- rendering ----------
  function catOf(tool) { return state.cats[tool.c] || ['', '', '']; }

  function cardHTML(t) {
    var d = state.details ? state.details[t.f] : null;
    var cat = catOf(t);
    var desc = d ? (d.ar || d.d || '') : '';
    var isAr = !!(d && d.ar);
    var updated = d ? d.u : '';
    var lang = d && d.l ? d.l : '';
    var descHTML = desc
      ? '<p class="card-desc' + (isAr ? '' : ' ltr') + '">' + esc(desc) + '</p>'
      : (state.detailsReady ? '' : '<p class="card-desc skeleton-line" aria-hidden="true">&nbsp;</p>');
    return '<article class="card">' +
      '<div class="card-top">' +
        '<a class="card-name" href="https://github.com/' + esc(t.f) + '" target="_blank" rel="noopener">' + esc(t._name) + '</a>' +
        '<span class="card-owner">' + esc(t._owner) + '</span>' +
        '<span class="card-stars" title="نجوم GitHub">★ ' + fmtStars(t.s) + '</span>' +
      '</div>' +
      descHTML +
      '<div class="card-meta">' +
        '<span class="tag">' + esc(cat[2] + ' ' + cat[1]) + '</span>' +
        (updated ? '<span>آخر تحديث: ' + esc(fmtDate(updated)) + '</span>' : '') +
        (lang ? '<span class="tag plain">' + esc(lang) + '</span>' : '') +
        '<span class="card-actions">' +
          '<button class="btn" type="button" data-more="' + esc(t.f) + '">تفاصيل</button>' +
          '<a class="btn primary" href="https://github.com/' + esc(t.f) + '" target="_blank" rel="noopener">GitHub ↗</a>' +
        '</span>' +
      '</div>' +
    '</article>';
  }

  function render(reset) {
    if (reset) { el.list.innerHTML = ''; state.shown = 0; }
    var total = state.hits.length;
    if (!total) {
      el.count.innerHTML = 'مفيش نتايج مطابقة';
      el.list.innerHTML = '<div class="empty"><strong>ملقيناش أداة بالكلمات دي</strong>' +
        'جرّب كلمة أبسط (مثال: «فيديو» أو «فاتورة») أو شيل فلتر القسم. المطابقة بالكلمات المفتاحية، مش ذكاء اصطناعي، فالصياغة الغريبة ممكن تفوّت.</div>';
      return;
    }
    el.count.innerHTML = '<b>' + total + '</b> أداة' + (state.q ? ' مطابقة لـ «' + esc(state.q) + '»' : '') +
      (state.cat !== 'all' ? ' في ' + esc(catOf({ c: state.cat })[1]) : '');
    var next = state.hits.slice(state.shown, state.shown + PAGE);
    var html = next.map(cardHTML).join('');
    el.list.insertAdjacentHTML('beforeend', html);
    state.shown += next.length;
  }

  function byUpdated(a, b) {
    var da = state.details && state.details[a.f] ? state.details[a.f].u : '';
    var db = state.details && state.details[b.f] ? state.details[b.f].u : '';
    if (da === db) return b.s - a.s;
    return db.localeCompare(da);
  }

  function run() {
    var res = search(state.q);
    state.hits = state.sort === 'recent' ? res.list.slice().sort(byUpdated) : res.list;
    render(true);
  }

  function updateURL() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.cat !== 'all') p.set('c', state.cat);
    if (state.sort !== 'stars') p.set('s', state.sort);
    var qs = p.toString();
    try { history.replaceState(null, '', qs ? '?' + qs : location.pathname); } catch (e) {}
  }

  // ---------- detail dialog ----------
  function openDetail(fullName) {
    var t = state.all.find(function (x) { return x.f === fullName; });
    if (!t) return;
    var d = state.details ? state.details[t.f] : null;
    var cat = catOf(t);
    var dlg = document.getElementById('dlg');
    var desc = d ? (d.ar || d.d || '') : '';
    var body = '<div class="dlg-body">' +
      '<div class="dlg-head"><h2>' + esc(t._name) + '</h2>' +
        '<button class="dlg-close" type="button" aria-label="إغلاق" data-close>&times;</button></div>' +
      '<p class="card-owner">' + esc(t._owner) + ' / ' + esc(cat[1]) + '</p>' +
      (desc ? '<p class="dlg-desc' + (d && d.ar ? '' : ' ltr') + '">' + esc(desc) + '</p>' : '') +
      (d && d.ar && d.d ? '<p class="dlg-desc ltr">' + esc(d.d) + '</p>' : '') +
      '<dl class="kv">' +
        '<dt>النجوم</dt><dd>★ ' + Number(t.s).toLocaleString('en-US') + '</dd>' +
        (d && d.u ? '<dt>آخر تحديث</dt><dd>' + esc(fmtDate(d.u)) + '</dd>' : '') +
        (d && d.l ? '<dt>اللغة</dt><dd>' + esc(d.l) + '</dd>' : '') +
        (d && d.t ? '<dt>كلمات مفتاحية</dt><dd dir="ltr" style="text-align:right">' + esc(d.t.split(' ').slice(0, 8).join(', ')) + '</dd>' : '') +
        '<dt>الرابط</dt><dd dir="ltr" style="text-align:right">github.com/' + esc(t.f) + '</dd>' +
      '</dl>' +
      '<div class="dlg-actions">' +
        '<a class="btn primary" href="https://github.com/' + esc(t.f) + '" target="_blank" rel="noopener">افتح على GitHub ↗</a>' +
        '<button class="btn" type="button" data-close>تمام</button>' +
      '</div></div>';
    dlg.innerHTML = body;
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
  }

  // ---------- wiring ----------
  function setCat(cat) {
    state.cat = cat;
    Array.prototype.forEach.call(el.chips.querySelectorAll('.chip'), function (b) {
      b.setAttribute('aria-pressed', b.dataset.cat === cat ? 'true' : 'false');
    });
    run();
    updateURL();
  }

  var timer = null;
  function onType() {
    clearTimeout(timer);
    var v = el.input.value;
    el.box.classList.toggle('has-value', v.length > 0);
    timer = setTimeout(function () {
      state.q = v.trim();
      run();
      updateURL();
    }, 110);
  }

  function bind() {
    el.form.addEventListener('submit', function (e) { e.preventDefault(); state.q = el.input.value.trim(); run(); updateURL(); });
    el.input.addEventListener('input', onType);
    el.clear.addEventListener('click', function () {
      el.input.value = ''; el.box.classList.remove('has-value'); state.q = ''; run(); updateURL(); el.input.focus();
    });
    el.chips.addEventListener('click', function (e) {
      var b = e.target.closest('.chip');
      if (b) setCat(b.dataset.cat);
    });
    el.sortStars.addEventListener('click', function () {
      state.sort = 'stars'; el.sortStars.setAttribute('aria-pressed', 'true'); el.sortRecent.setAttribute('aria-pressed', 'false'); run(); updateURL();
    });
    el.sortRecent.addEventListener('click', function () {
      state.sort = 'recent'; el.sortRecent.setAttribute('aria-pressed', 'true'); el.sortStars.setAttribute('aria-pressed', 'false'); run(); updateURL();
    });
    el.list.addEventListener('click', function (e) {
      var b = e.target.closest('[data-more]');
      if (b) { openDetail(b.dataset.more); return; }
      var a = e.target.closest('a');
      if (a && a.target === '_blank') return;
    });
    document.getElementById('dlg').addEventListener('click', function (e) {
      if (e.target.closest('[data-close]') || e.target.tagName === 'DIALOG') this.close && this.close();
    });
    var io = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting && state.shown < state.hits.length) render(false);
    }, { rootMargin: '600px' });
    io.observe(el.sentinel);
  }

  function renderChips() {
    var html = '<button class="chip" type="button" data-cat="all" aria-pressed="true">الكل</button>';
    state.cats.forEach(function (c) {
      html += '<button class="chip" type="button" data-cat="' + esc(c[0]) + '" aria-pressed="false">' + esc(c[2] + ' ' + c[1]) + '</button>';
    });
    el.chips.innerHTML = html;
  }

  function init() {
    fetch('data/search.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (data) {
      state.cats = data.cats;
      state.all = data.t.map(prepare);
      buildDf();
      buildLex(data.lex);
      lexReady();
      if (el.gen) el.gen.textContent = fmtDate(data.gen);
      renderChips();
      var p = new URLSearchParams(location.search);
      var q = p.get('q') || '';
      var c = p.get('c') || 'all';
      var s = p.get('s') || 'stars';
      el.input.value = q;
      el.box.classList.toggle('has-value', q.length > 0);
      state.q = q.trim();
      state.sort = s === 'recent' ? 'recent' : 'stars';
      el.sortStars.setAttribute('aria-pressed', state.sort === 'stars' ? 'true' : 'false');
      el.sortRecent.setAttribute('aria-pressed', state.sort === 'recent' ? 'true' : 'false');
      bind();
      run();
      if (c !== 'all') setCat(c);
      // details (descriptions) load after the first paint
      fetch('data/details.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (dd) {
        state.details = dd.d;
        state.detailsReady = true;
        state.all.forEach(function (t) {
          var d = dd.d[t.f];
          if (d) {
            t._descNorm = normalize((d.ar || '') + ' ' + (d.d || ''));
            t._descArr = t._descNorm.split(' ').filter(Boolean);
            t._descSet = new Set(t._descArr);
          }
        });
        run();
      }).catch(function () { state.detailsReady = true; });
    }).catch(function () {
      el.list.innerHTML = '<div class="empty"><strong>مش قادرين نحمّل البيانات</strong>افتح الصفحة تاني، أو شوفها بعد شوية.</div>';
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
