// Token Radar page: renders window.RADAR (written by main.ts from lib/radar.ts) with no network.
// State lives in the URL hash, so a filtered view or an open protocol can be linked and reloaded.
(function () {
  'use strict';
  var R = window.RADAR;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

  if (!R || !R.rows) { $('#sub').textContent = 'data.js is missing: run main.ts to write it.'; return; }

  // ---------- formatting ----------
  function money(n) {
    if (n == null) return '–';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(a >= 1e10 ? 1 : 2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n.toFixed(n < 10 ? 2 : 0);
  }
  function pct(n) { return n == null ? '–' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function age(d) { return d == null ? 'unknown' : d < 60 ? d + ' d' : d < 730 ? Math.round(d / 30.4) + ' mo' : (d / 365).toFixed(1) + ' y'; }
  function mult(x) { return '×' + x.toFixed(2); }
  function tone(n) { return n == null ? '' : n > 0.5 ? 'up' : n < -0.5 ? 'down' : ''; }

  // ---------- state ----------
  var S = { tab: 'radar', tier: 'all', q: '', cat: '', chain: '', tvl: 0, up: false, sort: 'rank', dir: 1, p: '' };
  function readHash() {
    var h = new URLSearchParams(location.hash.slice(1));
    S.tab = h.get('tab') || 'radar'; S.tier = h.get('tier') || 'all'; S.q = h.get('q') || '';
    S.cat = h.get('cat') || ''; S.chain = h.get('chain') || ''; S.tvl = +(h.get('tvl') || 0);
    S.up = h.get('up') === '1'; S.sort = h.get('sort') || 'rank'; S.dir = h.get('dir') === '-1' ? -1 : 1; S.p = h.get('p') || '';
  }
  function writeHash() {
    var h = new URLSearchParams();
    if (S.tab !== 'radar') h.set('tab', S.tab);
    if (S.tier !== 'all') h.set('tier', S.tier);
    ['q', 'cat', 'chain'].forEach(function (k) { if (S[k]) h.set(k, S[k]); });
    if (S.tvl) h.set('tvl', S.tvl);
    if (S.up) h.set('up', '1');
    if (S.sort !== 'rank') { h.set('sort', S.sort); h.set('dir', S.dir); }
    if (S.p) h.set('p', S.p);
    var next = h.toString();
    if (location.hash.slice(1) !== next) history.replaceState(null, '', next ? '#' + next : location.pathname);
  }

  var bySlug = {};
  R.rows.forEach(function (r) { bySlug[r.slug] = r; r.fees = r.plan_cost.fees_usd; });
  var maxValue = R.rows[0].implied_value_usd;

  // ---------- header and headline figures ----------
  function kpis() {
    var watch = R.rows.filter(function (r) { return r.watchlist; });
    var sum = function (a, k) { return a.reduce(function (s, r) { return s + r[k]; }, 0); };
    var best = R.rows.filter(function (r) { return !r.derivative; }).slice().sort(function (a, b) { return b.drop_per_1k_usd - a.drop_per_1k_usd; })[0];
    $('#sub').textContent = R.rows.length + ' protocols with no token recorded, priced against ' + R.live.length + ' that trade · DefiLlama, ' + R.as_of;
    $('#kpis').innerHTML = [
      ['Watchlist covered', watch.length + ' / ' + R.watchlist, 'every protocol over ' + money(R.floor_usd) + ' with no token'],
      ['Implied value, watchlist', money(sum(watch, 'implied_value_usd')), 'on ' + money(sum(watch, 'tvl_usd')) + ' of TVL'],
      ['Early radar', (R.rows.length - watch.length) + ' more', 'below the floor or products of traded tokens'],
      ['Market multiple', mult(R.global_multiple), 'median market cap / TVL of traded tokens'],
      ['Best drop per $1K', money(best.drop_per_1k_usd), best.name + ', ' + R.params.hold_days + '-day hold']
    ].map(function (k) { return '<div class="kpi"><span>' + k[0] + '</span><b>' + esc(k[1]) + '</b><small>' + esc(k[2]) + '</small></div>'; }).join('');
  }

  // ---------- filters ----------
  function options() {
    var cats = {}, chains = {};
    R.rows.forEach(function (r) { cats[r.category || 'Uncategorised'] = (cats[r.category || 'Uncategorised'] || 0) + 1; r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; }); });
    var opt = function (label, map) {
      return '<option value="">' + label + '</option>' + Object.keys(map).sort(function (a, b) { return map[b] - map[a] || a.localeCompare(b); })
        .map(function (k) { return '<option value="' + esc(k) + '">' + esc(k) + ' (' + map[k] + ')</option>'; }).join('');
    };
    $('#cat').innerHTML = opt('All categories', cats);
    $('#chain').innerHTML = opt('All chains', chains);
  }

  function visible() {
    var q = S.q.toLowerCase();
    return R.rows.filter(function (r) {
      if (S.tier === 'watch' && !r.watchlist) return false;
      if (S.tier === 'early' && (r.watchlist || r.derivative)) return false;
      if (S.tier === 'product' && !r.derivative) return false;
      if (S.cat && (r.category || 'Uncategorised') !== S.cat) return false;
      if (S.chain && r.chains.indexOf(S.chain) < 0) return false;
      if (r.tvl_usd < S.tvl) return false;
      if (S.up && !(r.change_7d > 0)) return false;
      return !q || r.name.toLowerCase().indexOf(q) >= 0 || r.slug.indexOf(q) >= 0;
    }).sort(function (a, b) {
      var x = a[S.sort], y = b[S.sort];
      if (S.sort === 'name') return S.dir * x.localeCompare(y);
      if (x == null) return 1; if (y == null) return -1;
      return S.dir * (x - y) || a.rank - b.rank;
    });
  }

  // ---------- the board ----------
  var COLS = [
    ['rank', '#', 1], ['name', 'Protocol', 1], ['implied_value_usd', 'Implied value', -1], ['implied_to_tvl', '× TVL', -1],
    ['tvl_usd', 'TVL', -1], ['change_7d', '7 d', -1], ['age_days', 'No token for', -1], ['drop_per_1k_usd', 'Drop / $1K', -1], ['fees', 'Plan fees', 1]
  ];
  function head() {
    $('#board thead').innerHTML = '<tr>' + COLS.map(function (c) {
      var on = S.sort === c[0], num = ['rank', 'name', 'implied_value_usd'].indexOf(c[0]) < 0;
      return '<th scope="col" data-k="' + c[0] + '" data-d="' + c[2] + '" aria-sort="' + (on ? (S.dir > 0 ? 'ascending' : 'descending') : 'none') + '" class="' + (on ? 'on ' : '') + (num ? 'r' : '') + '">' + c[1] + (on ? (S.dir > 0 ? ' ▲' : ' ▼') : '') + '</th>';
    }).join('') + '</tr>';
  }
  function badge(r) {
    if (r.watchlist) return '<i class="tag w">watchlist</i>';
    if (r.derivative) return '<i class="tag p" title="' + esc(r.derivative) + '">product</i>';
    return '<i class="tag e">early</i>';
  }
  function board() {
    var rows = visible();
    head();
    $('#count').textContent = rows.length + ' of ' + R.rows.length + ' protocols · ranked by implied value · click a row for its value breakdown and farm plan';
    $('#board tbody').innerHTML = rows.length ? rows.map(function (r) {
      var w = Math.max(2, Math.round(100 * Math.sqrt(r.implied_value_usd / maxValue)));
      return '<tr data-s="' + esc(r.slug) + '" tabindex="0" class="' + (S.p === r.slug ? 'sel' : '') + '">' +
        '<td class="rk">' + r.rank + '</td>' +
        '<td class="nm"><b>' + esc(r.name) + '</b>' + badge(r) + '<small>' + esc(r.category || 'Uncategorised') + '</small></td>' +
        '<td class="iv"><span class="bar" style="width:' + w + '%"></span><b>' + money(r.implied_value_usd) + '</b></td>' +
        '<td class="num">' + mult(r.implied_to_tvl) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num ' + tone(r.change_7d) + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + age(r.age_days) + '</td>' +
        '<td class="num drop">' + money(r.drop_per_1k_usd) + '</td>' +
        '<td class="num fee">' + money(r.plan_cost.fees_usd) + '<small>' + esc(r.farm_chain) + '</small></td></tr>';
    }).join('') : '<tr><td colspan="9" class="empty">No protocol matches these filters. <button type="button" class="ghost" data-reset>Reset filters</button></td></tr>';
  }

  // ---------- detail view ----------
  function peers(r) {
    return R.live.filter(function (l) { return (l.category || '') === (r.category || ''); })
      .sort(function (a, b) { return Math.abs(Math.log(a.tvl_usd / r.tvl_usd)) - Math.abs(Math.log(b.tvl_usd / r.tvl_usd)); }).slice(0, 4);
  }
  function detail() {
    var el = $('#detail'), r = bySlug[S.p];
    if (!r) { el.hidden = true; document.body.classList.remove('open'); return; }
    var m = r.model, P = R.params, v = r.tvl_usd;
    var steps = [
      ['TVL', 'DefiLlama, ' + R.as_of, v],
      [mult(m.category_multiple) + ' category multiple', m.comps ? 'median of ' + m.comps + ' traded ' + esc(r.category) + ' tokens, shrunk to the market ' + mult(R.global_multiple) : 'no traded comps: market multiple', v *= m.category_multiple],
      [mult(m.momentum) + ' momentum', 'TVL ' + pct(r.change_7d) + ' this week', v *= m.momentum],
      [mult(m.runway) + ' runway', age(r.age_days) + ' tracked with no token', v *= m.runway],
      [mult(m.structure) + ' structure', r.derivative ? esc(r.derivative) + ': value tends to accrue to the parent token' : 'stands alone', v *= m.structure],
      [mult(m.reach) + ' reach', r.chains.length + ' chain' + (r.chains.length > 1 ? 's' : ''), v *= m.reach]
    ];
    var top = Math.max.apply(null, steps.map(function (s) { return s[2]; }));
    var pr = peers(r);
    el.innerHTML =
      '<button type="button" class="close" aria-label="Close detail">×</button>' +
      '<p class="eyebrow">#' + r.rank + ' of ' + R.rows.length + ' · ' + esc(r.category || 'Uncategorised') + ' ' + badge(r) + '</p>' +
      '<h2 id="d-name">' + esc(r.name) + '</h2>' +
      '<div class="hero"><div><span>Implied value</span><b>' + money(r.implied_value_usd) + '</b></div><div><span>TVL</span><b>' + money(r.tvl_usd) + '</b></div><div><span>Drop per $1K, ' + P.hold_days + ' d</span><b class="drop">' + money(r.drop_per_1k_usd) + '</b></div></div>' +
      '<h3>How the value is built</h3><ol class="fall">' + steps.map(function (s, i) {
        return '<li class="' + (i ? '' : 'base') + '"><div><b>' + s[0] + '</b><small>' + s[1] + '</small></div><span class="bar" style="width:' + Math.max(2, Math.round(100 * s[2] / top)) + '%"></span><em>' + money(s[2]) + '</em></li>';
      }).join('') + '</ol>' +
      '<p class="note">Drop per $1K assumes ' + Math.round(P.drop_share * 100) + '% of the implied value goes to users over a ' + P.season_days + '-day season, shared by TVL: $1,000 / ' + money(r.tvl_usd) + ' × ' + money(r.implied_value_usd) + ' × ' + P.drop_share + ' × ' + P.hold_days + '/' + P.season_days + '.</p>' +
      '<h3>Farm plan on ' + esc(r.farm_chain) + '</h3>' +
      '<p class="sum"><span><b>' + money(P.deposit_usd) + '</b> capital</span><span><b>' + money(r.plan_cost.fees_usd) + '</b> fees in all</span><span><b>' + r.plan_cost.setup_min + ' min</b> to set up</span><span><b>' + r.plan_cost.weekly_min + ' min</b> a week</span><span><b>' + r.plan_cost.days + ' days</b> held</span></p>' +
      '<table class="plan"><thead><tr><th>#</th><th>Step</th><th>Cost</th><th>Time</th></tr></thead><tbody>' +
      r.plan.map(function (s, i) { return '<tr><td>' + (i + 1) + '</td><td>' + esc(s.do) + '</td><td>' + esc(s.cost) + '</td><td>' + esc(s.time) + '</td></tr>'; }).join('') + '</tbody></table>' +
      '<h3>Traded peers</h3>' + (pr.length ? '<table class="peers"><tbody>' + pr.map(function (l) {
        return '<tr><td>' + esc(l.name) + (l.symbol ? ' <small>' + esc(l.symbol) + '</small>' : '') + '</td><td>' + money(l.tvl_usd) + ' TVL</td><td>' + money(l.mcap_usd) + ' cap</td><td>' + mult(l.ratio) + '</td></tr>';
      }).join('') + '</tbody></table>' : '<p class="note">No token in this category trades in the snapshot, so the market multiple applies.</p>') +
      '<p class="chains">' + r.chains.map(function (c) { return '<i>' + esc(c) + '</i>'; }).join('') + '</p>' +
      '<p class="note">Tracked since ' + (r.listed_at || 'an unknown date') + ' · slug ' + esc(r.slug) + '</p>';
    el.hidden = false;
    document.body.classList.add('open');
  }

  // ---------- traded comps and model ----------
  function comps() {
    $('#comps').innerHTML = '<h2>The multiples come from tokens that trade</h2><p class="lead">Each category\'s multiple is the median market cap / TVL of its traded tokens in this snapshot, blended in log space with the market median ' + mult(R.global_multiple) + ' at a weight of ' + R.params.prior_n + ' comparables, so a category with one traded token leans on the market.</p>' +
      '<div class="two"><table class="grid"><thead><tr><th>Category</th><th>Traded</th><th>Median</th><th>Multiple used</th></tr></thead><tbody>' +
      R.comps.map(function (c) { return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.comps + '</td><td class="num">' + mult(c.median_ratio) + '</td><td class="num"><b>' + mult(c.multiple) + '</b></td></tr>'; }).join('') +
      '</tbody></table><table class="grid"><thead><tr><th>Traded token</th><th>Category</th><th>Market cap</th><th>TVL</th><th>Cap / TVL</th></tr></thead><tbody>' +
      R.live.slice(0, 40).map(function (l) { return '<tr><td>' + esc(l.name) + ' <small>' + esc(l.symbol || '') + '</small></td><td>' + esc(l.category || '–') + '</td><td class="num">' + money(l.mcap_usd) + '</td><td class="num">' + money(l.tvl_usd) + '</td><td class="num">' + mult(l.ratio) + '</td></tr>'; }).join('') +
      '</tbody></table></div>';
  }
  function model() {
    var P = R.params;
    $('#model').innerHTML = '<h2>Model ' + esc(R.model) + '</h2><p class="formula">implied = TVL × category multiple × momentum × runway × structure × reach</p><dl class="defs">' +
      '<dt>Category multiple</dt><dd>Median market cap / TVL of traded tokens in the category, blended with the market median ' + mult(R.global_multiple) + ' (weight ' + P.prior_n + '), kept within ' + mult(P.multiple_min) + ' to ' + mult(P.multiple_max) + '.</dd>' +
      '<dt>Momentum</dt><dd>1 + ' + P.momentum_weight + ' × tanh(7-day TVL change / ' + P.momentum_scale + '%): from ×0.40 for an exodus to ×1.60 for a rush.</dd>' +
      '<dt>Runway</dt><dd>Time tracked with no token: ×' + P.runway_start + ' at listing rising to ×' + P.runway_peak + ' at ' + P.runway_peak_days + ' days, easing to ×' + P.runway_stale + ' past ' + P.runway_stale_days + ' days; ×' + P.runway_unknown + ' when the listing day is unknown.</dd>' +
      '<dt>Structure</dt><dd>×' + P.derivative_discount + ' for a product of a token that already trades: bridges, liquid staking, versioned pools, wrapped or staked assets, exchange products. Watchlist protocols stand alone.</dd>' +
      '<dt>Reach</dt><dd>+' + Math.round(P.reach_step * 100) + '% per extra chain, up to ' + P.reach_max_extra + '.</dd>' +
      '<dt>Drop per $1K</dt><dd>$' + P.deposit_usd + ' / TVL × implied × ' + P.drop_share + ' community share × ' + P.hold_days + ' / ' + P.season_days + ' days of the season.</dd>' +
      '<dt>Not in the model</dt><dd>Any list of names. Exchanges (CEX) are left out: their custody cannot be farmed. ' + R.token_no_cap + ' protocols carry a token with no market cap and are neither priced nor ranked.</dd></dl>' +
      '<p class="note">Source: ' + esc(R.source) + '. ' + R.protocols + ' protocols over $5M of TVL.</p>';
  }

  // ---------- wiring ----------
  function syncControls() {
    $('#q').value = S.q; $('#cat').value = S.cat; $('#chain').value = S.chain; $('#tvl').value = String(S.tvl); $('#up').checked = S.up;
    document.querySelectorAll('[data-tier]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.tier === S.tier)); });
    document.querySelectorAll('[data-tab]').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)); });
    ['radar', 'comps', 'model'].forEach(function (t) { $('#' + t).hidden = t !== S.tab; });
  }
  function render() { writeHash(); syncControls(); board(); detail(); }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-tier],[data-tab],th[data-k],tr[data-s],.close,[data-reset],#reset');
    if (!t) return;
    if (t.dataset.tier) S.tier = t.dataset.tier;
    else if (t.dataset.tab) { S.tab = t.dataset.tab; S.p = ''; }
    else if (t.dataset.k) { if (S.sort === t.dataset.k) S.dir = -S.dir; else { S.sort = t.dataset.k; S.dir = +t.dataset.d; } }
    else if (t.dataset.s) S.p = S.p === t.dataset.s ? '' : t.dataset.s;
    else if (t.classList.contains('close')) S.p = '';
    else { S.tier = 'all'; S.q = S.cat = S.chain = ''; S.tvl = 0; S.up = false; S.sort = 'rank'; S.dir = 1; }
    render();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && S.p) { S.p = ''; render(); }
    if (e.key === 'Enter' && e.target.dataset && e.target.dataset.s) { S.p = e.target.dataset.s; render(); }
  });
  $('#filters').addEventListener('input', function () {
    S.q = $('#q').value.trim(); S.cat = $('#cat').value; S.chain = $('#chain').value; S.tvl = +$('#tvl').value; S.up = $('#up').checked;
    render();
  });
  window.addEventListener('hashchange', function () { readHash(); render(); });

  readHash(); kpis(); options(); comps(); model(); render();
})();
