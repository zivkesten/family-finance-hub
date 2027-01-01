/* הפיננסים של הבית — dashboard over the household finance database (Google Sheet) */
(function () {
  'use strict';

  var CONFIG = {
    CLIENT_ID: '1021566392525-2seuf88ot0m2f6hi3kq1svj1c40ph54m.apps.googleusercontent.com',
    SCOPE: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    DEFAULT_SHEET: '1KaTnwpoeT3yOl36eUT1Z6fA9MZUsx0yG_u_Pll2boto',
    TABS: ['יתרות', 'תזרים', 'סיכומים', 'בהמתנה', 'מקורות', 'עדכונים', 'בפועל']
  };

  var state = { token: null, tokenClient: null, data: null, sheetId: null, metrics: null };
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- helpers ----------
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v === 'string') {
      var t = v.replace(/[₪,\s]/g, '');
      if (t && /^-?\d+(\.\d+)?$/.test(t)) return parseFloat(t);
    }
    return null;
  }
  function fmtNum(n, decimals) {
    var d = decimals == null ? (Math.abs(n) >= 1000 ? 0 : 2) : decimals;
    return new Intl.NumberFormat('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: d }).format(n);
  }
  function money(n, decimals) { return n == null || isNaN(n) ? '—' : '₪' + fmtNum(n, decimals); }
  function pctText(n) { return new Intl.NumberFormat('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n) + '%'; }
  function sum(arr, f) { return arr.reduce(function (a, x) { var v = f(x); return a + (v == null ? 0 : v); }, 0); }
  function icon(id, cls) { return '<svg class="' + (cls || '') + '"><use href="#' + id + '"/></svg>'; }
  function certaintyTag(v) {
    var t = String(v || '').trim();
    if (t === 'מאומת') return '<span class="tag t-ok">מאומת</span>';
    if (t === 'אומדן') return '<span class="tag t-est">אומדן</span>';
    if (t === 'חישוב שלי') return '<span class="tag t-calc">חישוב</span>';
    if (t === 'דיווח') return '<span class="tag t-rep">דיווח</span>';
    return '<span class="tag t-unk">לא ידוע</span>';
  }
  var MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  var MONTHS_S = ['ינו', 'פבר', 'מרץ', 'אפר', 'מאי', 'יונ', 'יול', 'אוג', 'ספט', 'אוק', 'נוב', 'דצמ'];
  function monthName(m) {
    var p = String(m || '').split('-'); if (p.length < 2) return m || '';
    var i = parseInt(p[1], 10) - 1;
    return (MONTHS[i] || p[1]) + ' ' + p[0];
  }
  function shortMonth(m) {
    var p = String(m || '').split('-'); if (p.length < 2) return m || '';
    var i = parseInt(p[1], 10) - 1;
    return (MONTHS_S[i] || p[1]) + ' ' + String(p[0]).slice(2);
  }
  function dateHe(d) {
    if (!d) return '';
    var p = String(d).split('-');
    return p.length === 3 ? p[2] + '.' + p[1] + '.' + p[0] : String(d);
  }

  // count-up for the hero number
  function countUp(el, target, suffixNote) {
    if (!isFinite(target)) { el.textContent = money(target); return; }
    if (reduceMotion) { el.textContent = money(target); return; }
    var start = performance.now(), dur = 850, done = false;
    function finish() { if (!done) { done = true; el.textContent = money(target); } }
    function step(now) {
      if (done) return;
      var t = Math.min(1, (now - start) / dur);
      var eased = 1 - Math.pow(1 - t, 3);
      el.textContent = money(target * eased);
      if (t < 1) requestAnimationFrame(step); else finish();
    }
    requestAnimationFrame(step);
    setTimeout(finish, dur + 350);
  }

  // ---------- auth ----------
  function gisReady() { return typeof google !== 'undefined' && google.accounts && google.accounts.oauth2; }
  function initTokenClient() {
    if (!gisReady()) return false;
    if (state.tokenClient) return true;
    state.tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.CLIENT_ID,
      scope: CONFIG.SCOPE,
      callback: function (resp) {
        if (state.watchdog) { clearTimeout(state.watchdog); state.watchdog = null; }
        if (resp && resp.access_token) {
          state.token = resp.access_token;
          try { sessionStorage.setItem('ffh_token', resp.access_token); } catch (e) {}
          cleanHash();
          showApp(); loadAll();
        } else {
          cleanHash();
          $('gate').classList.remove('hidden');
          resetSignin();
          gateError('ההתחברות לא הושלמה. נסו שוב, ובחרו את החשבון המשפחתי michelleziv@gmail.com.');
        }
      },
      error_callback: function (err) {
        if (state.watchdog) { clearTimeout(state.watchdog); state.watchdog = null; }
        cleanHash();
        $('gate').classList.remove('hidden');
        resetSignin();
        var t = (err && err.type) || '';
        if (t === 'popup_failed_to_open') {
          gateError('הדפדפן חסם את מעבר ההתחברות. נסו שוב, ואם זה חוזר — פתחו את הקישור בכרום או בספארי.');
        } else {
          gateError('ההתחברות לא הושלמה. בחרו את החשבון המשפחתי michelleziv@gmail.com ולא חשבון עבודה, ואפשר לנסות שוב.');
        }
      }
    });
    return true;
  }

  function resetSignin() {
    var b = $('signin');
    if (!b) return;
    b.disabled = false;
    b.textContent = 'כניסה עם Google';
  }

  function cleanHash() {
    try {
      if (location.hash && /access_token|error|state=/.test(location.hash)) {
        history.replaceState(null, '', location.pathname + location.search);
      }
    } catch (e) {}
  }
  function gateError(msg) {
    var el = $('gateErr');
    el.innerHTML = esc(msg);
    el.classList.remove('hidden');
    var b = $('signin'); b.disabled = false; b.textContent = 'כניסה עם Google';
  }
  function signIn() {
    var b = $('signin'); b.disabled = true; b.textContent = 'מתחבר…';
    $('gateErr').classList.add('hidden');
    state.attempts = (state.attempts || 0) + 1;
    if (!initTokenClient()) {
      resetSignin();
      gateError('שער הכניסה של גוגל עוד לא נטען. נסו שוב בעוד רגע.');
      return;
    }
    try {
      state.tokenClient.requestAccessToken({ prompt: 'select_account' });
    } catch (e) {
      resetSignin();
      gateError('שער הכניסה של גוגל לא נפתח. נסו שוב.');
      return;
    }
    if (state.watchdog) clearTimeout(state.watchdog);
    state.watchdog = setTimeout(function () {
      if (state.token) return;
      resetSignin();
      var extra = state.attempts >= 2
        ? ' בכרום לנייד: תפריט ⋮ ← הגדרות אתרים ← חלונות קופצים ← אפשר לאתר הזה.'
        : '';
      gateError('חלון ההתחברות של גוגל לא נפתח — ייתכן שהדפדפן חסם אותו. נסו שוב ולחצו "אפשר" אם נשאלתם.' + extra);
    }, 12000);
  }
  function signOut() {
    if (state.token && gisReady()) { try { google.accounts.oauth2.revoke(state.token, function () {}); } catch (e) {} }
    state.token = null; state.data = null;
    sessionStorage.removeItem('ffh_token');
    $('app').classList.add('hidden'); $('gate').classList.remove('hidden');
  }
  function showApp() { $('gate').classList.add('hidden'); $('app').classList.remove('hidden'); }

  // ---------- data ----------
  function sheetId() {
    if (state.sheetId) return state.sheetId;
    var q = new URLSearchParams(location.search).get('sheet');
    var ls = null;
    try { ls = localStorage.getItem('ffh_sheet'); } catch (e) {}
    var raw = q || ls || CONFIG.DEFAULT_SHEET;
    var m = String(raw).match(/\/d\/([a-zA-Z0-9-_]+)/);
    state.sheetId = m ? m[1] : String(raw).trim();
    return state.sheetId;
  }
  function apiGet(url) {
    return fetch(url, { headers: { Authorization: 'Bearer ' + state.token } }).then(function (r) {
      if (r.status === 401) throw { code: 401 };
      if (!r.ok) return r.text().then(function (t) { throw { code: r.status, body: t }; });
      return r.json();
    });
  }
  function loadAll() {
    $('loading').classList.remove('hidden');
    $('content').classList.add('hidden');
    $('refresh').classList.add('spin');
    var ranges = CONFIG.TABS.map(function (t) { return 'ranges=' + encodeURIComponent("'" + t + "'!A1:Z400"); }).join('&');
    var url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(sheetId()) +
      '/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&' + ranges;
    apiGet(url).then(function (res) {
      var byTab = {};
      (res.valueRanges || []).forEach(function (vr, i) { byTab[CONFIG.TABS[i]] = parseTab(vr.values || []); });
      state.data = byTab;
      render();
      $('loading').classList.add('hidden');
      $('content').classList.remove('hidden');
      $('refresh').classList.remove('spin');
      observeReveals();
    }).catch(function (err) {
      $('loading').classList.add('hidden');
      $('refresh').classList.remove('spin');
      if (err && err.code === 401) {
        sessionStorage.removeItem('ffh_token'); state.token = null;
        $('app').classList.add('hidden'); $('gate').classList.remove('hidden');
        gateError('פג תוקף החיבור לגוגל. נסו להיכנס שוב.'); return;
      }
      $('content').classList.remove('hidden');
      $('content').innerHTML = '<div class="glass card" style="margin-top:30px"><div class="callout">' +
        icon('i-alert') + '<span>לא הצלחתי לקרוא את המאגר. אם הגיליון עדיין לא משותף עם החשבון הזה, שתפו אותו איתו ונסו שוב. (' +
        esc((err && (err.code || err.message)) || 'שגיאה') + ')</span></div></div>';
    });
  }
  function parseTab(values) {
    if (!values.length) return [];
    var headers = values[0].map(function (h) { return String(h || '').trim(); });
    var out = [];
    for (var i = 1; i < values.length; i++) {
      var row = values[i];
      if (!row || !row.length) continue;
      var o = {}, any = false;
      for (var j = 0; j < headers.length; j++) {
        var v = row[j];
        if (v === undefined || v === null || v === '') { o[headers[j]] = ''; continue; }
        o[headers[j]] = v; any = true;
      }
      if (any) out.push(o);
    }
    return out;
  }

  // ---------- metrics ----------
  function metrics() {
    var d = state.data || {};
    var bal = d['יתרות'] || [], flow = d['תזרים'] || [], sums = d['סיכומים'] || [],
        pend = d['בהמתנה'] || [], src = d['מקורות'] || [], upd = d['עדכונים'] || [],
        actual = d['בפועל'] || [];
    function amount(r) { return num(r['סכום']); }
    function cat(r) { return String(r['קטגוריה'] || '').trim(); }

    var liabilities = bal.filter(function (r) { return String(r['סוג']).indexOf('התחייבות') === 0; });
    var assets = bal.filter(function (r) { return String(r['סוג']).indexOf('נכס') === 0; });

    var mortgage = sum(liabilities.filter(function (r) { return cat(r).indexOf('משכנתא') === 0; }), amount);
    var loans = sum(liabilities.filter(function (r) { return cat(r).indexOf('הלוואה') === 0; }), amount);
    var construction = sum(liabilities.filter(function (r) { return cat(r).indexOf('נדל') === 0; }), amount);
    var financialDebt = mortgage + loans;

    var cash = sum(assets.filter(function (r) { return cat(r) === 'עו"ש' || cat(r) === 'עו״ש'; }), amount);
    var deposits = sum(assets.filter(function (r) { return cat(r) === 'פיקדונות'; }), amount);
    var houseCost = sum(assets.filter(function (r) { return cat(r) === 'נדל"ן' && String(r['סעיף']).indexOf('עלות') > -1; }), amount);
    var houseEst = sum(assets.filter(function (r) { return cat(r) === 'נדל"ן' && String(r['סעיף']).indexOf('שווי') > -1; }), amount);
    var houseValue = houseEst || houseCost;
    var pensionRows = assets.filter(function (r) {
      var c = cat(r); return c === 'פנסיה' || c.indexOf('השתלמות') > -1;
    });
    var pensionCount = pensionRows.length;
    var pension = sum(pensionRows, amount);
    var liquid = cash + deposits;
    var savings = liquid + pension;
    var totalAssets = houseValue + savings;
    var totalDebt = financialDebt + construction;
    var netWorth = totalAssets - totalDebt;
    var netCost = houseCost + savings - totalDebt;

    var incomeByCat = {}, incRows = flow.filter(function (r) { return String(r['סוג']) === 'הכנסה'; }), catMonths = {};
    incRows.forEach(function (r) {
      var v = num(r['סכום']); if (v == null || v === 0) return;
      var c = cat(r) || 'אחר', m = String(r['חודש'] || '');
      catMonths[c] = catMonths[c] || {};
      catMonths[c][m] = (catMonths[c][m] || 0) + v;
    });
    Object.keys(catMonths).forEach(function (c) {
      var months = Object.keys(catMonths[c]).sort(), m = months[months.length - 1], row = null;
      for (var i = 0; i < incRows.length; i++) {
        if ((cat(incRows[i]) || 'אחר') === c && String(incRows[i]['חודש']) === m) { row = incRows[i]; break; }
      }
      incomeByCat[c] = { month: m, value: catMonths[c][m], row: row || {} };
    });
    var incomeTotal = 0;
    Object.keys(incomeByCat).forEach(function (k) { incomeTotal += incomeByCat[k].value; });

    var expByMonth = {};
    flow.filter(function (r) { return String(r['סוג']) === 'הוצאה'; }).forEach(function (r) {
      var m = String(r['חודש'] || ''); if (!m) return;
      (expByMonth[m] = expByMonth[m] || []).push(r);
    });
    var expMonth = Object.keys(expByMonth).filter(function (m) { return expByMonth[m].length >= 2; }).sort().pop();
    var expRows = expMonth ? expByMonth[expMonth] : [];
    var expTotal = sum(expRows, amount), expByCat = {};
    expRows.forEach(function (r) { var c = cat(r) || 'אחר'; expByCat[c] = (expByCat[c] || 0) + (amount(r) || 0); });

    var pendingTotal = sum(pend, function (r) { return num(r['סכום']); });

    var unknown = [];
    [bal, flow, sums, pend].forEach(function (tab) {
      tab.forEach(function (r) {
        var c = String(r['ודאות'] || '').trim(), hasAmt = num(r['סכום']) != null;
        if (c === 'לא ידוע' || !hasAmt) {
          unknown.push({ name: r['סעיף'] || r['מה'] || r['נושא'] || '—', note: r['הערה'] || r['מקור'] || '', cat: r['קטגוריה'] || r['נושא'] || '' });
        }
      });
    });

    var dates = [];
    [bal, flow].forEach(function (tab) { tab.forEach(function (r) { var v = r['תאריך'] || r['חודש']; if (v) dates.push(String(v)); }); });
    var lastDate = dates.sort().pop() || '';

    return {
      bal: bal, flow: flow, sums: sums, pend: pend, src: src, upd: upd,
      liabilities: liabilities, assets: assets,
      mortgage: mortgage, loans: loans, construction: construction, financialDebt: financialDebt,
      cash: cash, deposits: deposits, liquid: liquid, pension: pension, savings: savings, pensionCount: pensionCount,
      houseCost: houseCost, houseEst: houseEst, houseValue: houseValue,
      totalAssets: totalAssets, totalDebt: totalDebt,
      netWorth: netWorth, netCost: netCost, incomeByCat: incomeByCat, incomeTotal: incomeTotal,
      expMonth: expMonth, expRows: expRows, expTotal: expTotal, expByCat: expByCat,
      pendingTotal: pendingTotal, unknown: unknown, lastDate: lastDate, actual: actual
    };
  }

  // ---------- render ----------
  function render() {
    var m = metrics();
    state.metrics = m;
    renderChip(m);
    renderHero(m);
    renderBizChart(m);
    renderActual(m);
    renderDebt(m);
    renderAssets(m);
    renderFlow(m);
    renderPending(m);
    renderUnknown(m);
    renderSums(m);
    renderSources(m);
  }

  function renderChip(m) {
    var last = m.upd.length ? m.upd[m.upd.length - 1] : null;
    var d = last && last['תאריך'] ? last['תאריך'] : m.lastDate;
    var el = $('updatedChip');
    el.textContent = 'עודכן ' + dateHe(d);
    el.title = last ? (last['מה עודכן'] || '') : '';
    el.className = 'tag t-ok';
  }

  function mini(k, v, d, tone, ic) {
    return '<div class="mini"><div class="k">' + icon(ic) + esc(k) + '</div>' +
      '<div class="v ' + (tone || '') + '">' + v + '</div><div class="d">' + d + '</div></div>';
  }

  function renderHero(m) {
    var net = m.incomeTotal - m.expTotal;
    countUp($('heroNet'), m.netWorth);
    $('heroNetSub').textContent = 'נכסים פחות חובות והתחייבויות' +
      (m.houseEst ? ' · הבית לפי אומדן שווי' : ' · הבית לפי עלות') +
      ' · לפי עלות הבית: ' + money(m.netCost);
    $('miniStats').innerHTML =
      mini('שווי נכסים', money(m.totalAssets), 'בית ' + money(m.houseValue) + ' · נזיל ופנסיה ' + money(m.savings), 'pos', 'i-home') +
      mini('חובות והתחייבויות', money(m.totalDebt), 'משכנתאות ' + money(m.mortgage) + ' · הלוואה ' + money(m.loans) + ' · לשלם על הבית ' + money(m.construction), 'neg', 'i-bank') +
      mini('נזילות', money(m.liquid), 'עו״ש ' + money(m.cash) + ' · פיקדונות ' + money(m.deposits), '', 'i-drop') +
      mini('פנסיה והשתלמות', money(m.pension), 'קרנות פנסיה וקרנות השתלמות', '', 'i-lock') +
      mini('תזרים חודשי', (net >= 0 ? '+' : '−') + money(Math.abs(net)), 'מול הוצאות ' + money(m.expTotal) + ' (הערכה)', net >= 0 ? 'pos' : 'neg', 'i-flow') +
      mini('בהמתנה', m.pendingTotal ? money(m.pendingTotal) : '—', m.pend.length === 1 ? 'סעיף פתוח אחד' : m.pend.length + ' סעיפים פתוחים', 'amber', 'i-hour');
  }

  function renderBizChart(m) {
    var rows = m.flow.filter(function (r) {
      return String(r['סוג']) === 'הכנסה' && String(r['קטגוריה']).indexOf('עסק') > -1 && num(r['סכום']) > 0 && String(r['סעיף']).indexOf('נטו') < 0;
    });
    var byMonth = {};
    rows.forEach(function (r) {
      var k = String(r['חודש']);
      byMonth[k] = byMonth[k] || { v: 0, collected: false };
      byMonth[k].v += num(r['סכום']);
      if (String(r['סעיף']).indexOf('תקבולים') > -1) byMonth[k].collected = true;
    });
    var months = Object.keys(byMonth).sort();
    var max = Math.max.apply(null, months.map(function (k) { return byMonth[k].v; }).concat([1]));
    $('bizChart').innerHTML = months.map(function (k) {
      var v = byMonth[k].v, h = Math.max(2, Math.round((v / max) * 100));
      return '<div class="bar' + (byMonth[k].collected ? ' alt' : '') + '" title="' + esc(monthName(k) + ': ' + money(v)) + '">' +
        '<span class="v">' + esc(new Intl.NumberFormat('he-IL', { notation: 'compact', maximumFractionDigits: 1 }).format(v)) + '</span>' +
        '<div class="col" data-h="' + h + '"></div><span class="m">' + esc(shortMonth(k)) + '</span></div>';
    }).join('');
    requestAnimationFrame(function () {
      Array.prototype.forEach.call(document.querySelectorAll('#bizChart .col'), function (c) {
        c.style.height = c.getAttribute('data-h') + '%';
      });
    });
    var total = months.reduce(function (a, k) { return a + byMonth[k].v; }, 0);
    $('bizMeta').textContent = months.length + ' חודשים · ' + money(total) + ' לפני מע״מ והוצאות';
  }

  function renderActual(m) {
    var rows = (m.actual || []).filter(function (r) { return r['\u05d7\u05d5\u05d3\u05e9']; });
    var box = $('actualChart');
    if (!box) return;
    if (!rows.length) { box.innerHTML = ''; $('actualMeta').textContent = '\u05d0\u05d9\u05df \u05e0\u05ea\u05d5\u05e0\u05d9 \u05d7\u05e9\u05d1\u05d5\u05df'; return; }
    rows.sort(function (a, b) { return String(a['\u05d7\u05d5\u05d3\u05e9']) < String(b['\u05d7\u05d5\u05d3\u05e9']) ? -1 : 1; });
    var KEY = '\u05d4\u05d5\u05e6\u05d0\u05d5\u05ea \u05e9\u05d5\u05d8\u05e4\u05d5\u05ea (\u05dc\u05dc\u05d0 \u05ea\u05e0\u05d5\u05e2\u05d5\u05ea \u05d4\u05d5\u05df)';
    var FLAG = '\u05d7\u05d5\u05d3\u05e9 \u05e2\u05dd \u05ea\u05e0\u05d5\u05e2\u05d4 \u05d7\u05e8\u05d9\u05d2\u05d4';
    var pts = rows.slice(-18).map(function (r) {
      var v = num(r[KEY]);
      if (v == null) { var d = num(r['\u05e1\u05d4"\u05db \u05d7\u05d5\u05d1\u05d4']) || 0; var dep = num(r['\u05e4\u05d9\u05e7\u05d3\u05d5\u05e0\u05d5\u05ea \u05e0\u05d8\u05d5']) || 0; v = Math.max(0, d + Math.min(0, dep)); }
      return { m: String(r['\u05d7\u05d5\u05d3\u05e9']), v: v, odd: String(r[FLAG] || '').trim() !== '' };
    });
    var budget = m.expTotal || 0;
    var sortedVals = pts.map(function (p) { return p.v; }).slice().sort(function (a, b) { return a - b; });
    var p85 = sortedVals.length ? sortedVals[Math.min(sortedVals.length - 1, Math.floor(sortedVals.length * 0.85))] : 0;
    var max = Math.max.apply(null, [p85, budget, 1]);
    var compact = function (v) { return new Intl.NumberFormat('he-IL', { notation: 'compact', maximumFractionDigits: 1 }).format(v); };
    box.innerHTML = pts.map(function (p) {
      var h = Math.min(100, Math.max(2, Math.round((p.v / max) * 100)));
      var capped = p.v > max;
      return '<div class="bar' + (p.odd ? ' alt' : '') + '" title="' + esc(monthName(p.m) + ': ' + money(p.v) + (p.odd ? ' (\u05d4\u05d7\u05d5\u05d3\u05e9 \u05db\u05dc\u05dc \u05ea\u05e0\u05d5\u05e2\u05ea \u05d4\u05d5\u05df \u05e9\u05dc\u05d0 \u05e0\u05db\u05dc\u05dc\u05d4 \u05d1\u05d7\u05d9\u05e9\u05d5\u05d1)' : '')) + '">' +
        '<span class="v">' + esc(compact(p.v)) + (capped ? ' \u25b2' : '') + '</span>' +
        '<div class="col" data-h="' + h + '"></div><span class="m">' + esc(shortMonth(p.m)) + '</span></div>';
    }).join('');
    requestAnimationFrame(function () {
      Array.prototype.forEach.call(document.querySelectorAll('#actualChart .col'), function (c) {
        c.style.height = c.getAttribute('data-h') + '%';
      });
    });
    var last12 = pts.slice(-12).map(function (p) { return p.v; }).sort(function (a, b) { return a - b; });
    var med = last12.length ? (last12.length % 2 ? last12[(last12.length - 1) / 2] : (last12[last12.length / 2 - 1] + last12[last12.length / 2]) / 2) : 0;
    var diff = budget - med;
    $('actualMeta').textContent = '\u05d7\u05e6\u05d9\u05d5\u05df ' + Math.min(12, last12.length) + ' \u05d7\u05d5\u05d3\u05e9\u05d9\u05dd ' + money(med) +
      ' \u05de\u05d5\u05dc \u05ea\u05e7\u05e6\u05d9\u05d1 ' + money(budget) + ' \u00b7 ' +
      (diff > 0 ? '\u05d4\u05ea\u05e7\u05e6\u05d9\u05d1 \u05d2\u05d1\u05d5\u05d4 \u05d1-' : '\u05d4\u05d1\u05d9\u05e6\u05d5\u05e2 \u05d2\u05d1\u05d5\u05d4 \u05d1-') + money(Math.abs(diff));
  }

  function renderDebt(m) {
    var total = m.financialDebt + m.construction || 1;
    var p1 = (m.mortgage / total) * 100, p2 = (m.loans / total) * 100, p3 = (m.construction / total) * 100;
    $('debtStack').innerHTML = '<span class="s1" style="width:' + p1 + '%"></span><span class="s2" style="width:' + p2 + '%"></span><span class="s3" style="width:' + p3 + '%"></span>';
    $('debtLegend').innerHTML =
      '<span><i style="background:#3B82F6"></i>משכנתאות ' + money(m.mortgage) + '</span>' +
      '<span><i style="background:#22D3EE"></i>הלוואה ' + money(m.loans) + '</span>' +
      '<span><i style="background:#F59E0B"></i>בנייה שנותרה ' + money(m.construction) + '</span>';

    var head = '<thead><tr><th>מה</th><th>יתרה</th><th>ודאות</th></tr></thead>';
    var body = m.liabilities.map(function (r) {
      var d = r['תאריך'] ? dateHe(r['תאריך']) : '';
      return '<tr><td><b>' + esc(r['סעיף']) + '</b><span class="src">' + esc(r['קטגוריה']) + ' · ' + esc(r['מקור']) +
        (d ? ' · ' + esc(d) : '') + (r['הערה'] ? ' · ' + esc(r['הערה']) : '') + '</span></td>' +
        '<td class="num">' + money(num(r['סכום'])) + '</td><td>' + certaintyTag(r['ודאות']) + '</td></tr>';
    }).join('');
    $('debtTable').innerHTML = head + '<tbody>' + body + '</tbody>';
    $('debtMeta').textContent = 'חוב פיננסי ' + money(m.financialDebt) + ' · התחייבות בנייה ' + money(m.construction);

    // notes: December actual charge, January estimate, framework, rates
    var notes = [];
    var dec = m.expRows.filter(function (r) { return String(r['קטגוריה']).indexOf('משכנתא') > -1; });
    var decSum = sum(dec, function (r) { return num(r['סכום']); });
    if (decSum) notes.push({ n: 'חיוב המשכנתא בפועל', d: monthName(m.expMonth) + ' · שני התיקים יחד', v: money(decSum), tone: '' });
    m.sums.filter(function (r) { return String(r['נושא']).indexOf('ריביות') === 0; }).forEach(function (r) {
      notes.push({ n: r['סעיף'], d: 'ריבית · ' + (r['מקור'] || '') + (r['הערה'] ? ' · ' + r['הערה'] : ''), v: pctText(num(r['סכום'])), tone: 'amber' });
    });
    m.sums.filter(function (r) { return String(r['סעיף']).indexOf('לא מנוצל') > -1; }).forEach(function (r) {
      notes.push({ n: r['סעיף'], d: 'מסגרת 2026 · לא אישור זכות', v: money(num(r['סכום'])), tone: 'pos' });
    });
    $('debtNotes').innerHTML = notes.map(function (x) {
      return '<div class="item"><div><div class="n">' + esc(x.n) + '</div><div class="d">' + esc(x.d) + '</div></div>' +
        '<div class="amt ' + (x.tone || '') + '">' + x.v + '</div></div>';
    }).join('') || '<div class="empty">אין נתוני ריבית</div>';
  }

  function renderAssets(m) {
    var head = '<thead><tr><th>מה</th><th>שווי</th><th>ודאות</th></tr></thead>';
    var body = m.assets.map(function (r) {
      var v = num(r['סכום']);
      return '<tr><td><b>' + esc(r['סעיף']) + '</b><span class="src">' + esc(r['קטגוריה']) +
        (r['מקור'] ? ' · ' + esc(r['מקור']) : '') + (r['תאריך'] ? ' · ' + dateHe(r['תאריך']) : '') + '</span></td>' +
        '<td class="num">' + (v == null ? '—' : money(v)) + '</td><td>' + certaintyTag(r['ודאות']) + '</td></tr>';
    }).join('');
    $('assetTable').innerHTML = head + '<tbody>' + body + '</tbody>';
    $('assetMeta').textContent = 'נזילות ' + money(m.liquid) + ' · פנסיה והשתלמות ' + money(m.pension) +
      ' · נטו לפי עלות הבית ' + money(m.netCost);

    var t = m.liquid || 1;
    var pc = Math.round((m.cash / t) * 100), pd = 100 - pc;
    var circ = 100;
    $('donutCash').setAttribute('stroke-dasharray', (pc * circ / 100) + ' ' + circ);
    $('donutDep').setAttribute('stroke-dasharray', (pd * circ / 100) + ' ' + circ);
    $('donutDep').setAttribute('stroke-dashoffset', (-pc * circ / 100));
    var dt = $('donutTotal');
    if (dt) dt.textContent = '₪' + new Intl.NumberFormat('he-IL', { notation: 'compact', maximumFractionDigits: 0 }).format(m.liquid);
    $('liqList').innerHTML =
      '<div class="item"><div><div class="n">עו״ש</div><div class="d">' + pc + '% מהנזילות</div></div><div class="amt">' + money(m.cash) + '</div></div>' +
      '<div class="item"><div><div class="n">פיקדונות</div><div class="d">' + pd + '% מהנזילות · חלקם משתחרר בסוף דצמבר</div></div><div class="amt">' + money(m.deposits) + '</div></div>';

    var tot = m.totalAssets || 1;
    function pctOf(v) { return Math.round((v / tot) * 100); }
    var mix = $('mixList');
    if (mix) mix.innerHTML =
      '<div class="item"><div><div class="n">בית נמירובר 6</div><div class="d">' + (m.houseEst ? 'לפי אומדן שווי' : 'לפי עלות שהושלמה') + ' · ' + pctOf(m.houseValue) + '% מהנכסים</div></div><div class="amt">' + money(m.houseValue) + '</div></div>' +
      '<div class="item"><div><div class="n">פנסיה והשתלמות</div><div class="d">' + pctOf(m.pension) + '% מהנכסים · ' + m.pensionCount + ' מוצרים</div></div><div class="amt">' + money(m.pension) + '</div></div>' +
      '<div class="item"><div><div class="n">נזילות</div><div class="d">' + pctOf(m.liquid) + '% מהנכסים</div></div><div class="amt">' + money(m.liquid) + '</div></div>';
  }

  function renderFlow(m) {
    var html = '';
    Object.keys(m.incomeByCat).sort(function (a, b) { return m.incomeByCat[b].value - m.incomeByCat[a].value; }).forEach(function (k) {
      var x = m.incomeByCat[k];
      if (!x.value) return;
      html += '<div class="item"><div><div class="n">' + esc(k) + '</div><div class="d">הכנסה אחרונה ידועה · ' +
        esc(monthName(x.month)) + (x.row['מקור'] ? ' · ' + esc(x.row['מקור']) : '') + '</div></div>' +
        '<div class="amt pos">+' + money(x.value) + '</div></div>';
    });
    Object.keys(m.expByCat).sort(function (a, b) { return m.expByCat[b] - m.expByCat[a]; }).forEach(function (k) {
      html += '<div class="item"><div><div class="n">' + esc(k) + '</div><div class="d">הוצאה · ' + esc(monthName(m.expMonth)) + '</div></div>' +
        '<div class="amt neg">−' + money(m.expByCat[k]) + '</div></div>';
    });
    var net = m.incomeTotal - m.expTotal;
    html += '<div class="item" style="background:' + (net >= 0 ? 'rgba(16,185,129,.10)' : 'rgba(239,68,68,.10)') + '">' +
      '<div><div class="n">נטו מוערך</div><div class="d">הכנסות מוערכות פחות ההוצאות הידועות</div></div>' +
      '<div class="amt ' + (net >= 0 ? 'pos' : 'neg') + '">' + (net >= 0 ? '+' : '−') + money(Math.abs(net)) + '</div></div>';
    html += '<div class="callout">' + icon('i-alert') + '<span>ההכנסות הן המקור האחרון הידוע לכל סעיף (חלקן אומדן), וההוצאות הן החודש האחרון המדווח. זהו אומדן תזרים, לא דוח בנק.</span></div>';
    $('flowList').innerHTML = html;
  }

  function renderPending(m) {
    if (!m.pend.length) { $('pendList').innerHTML = '<div class="empty">אין סעיפים פתוחים</div>'; $('pendMeta').textContent = ''; return; }
    $('pendList').innerHTML = m.pend.map(function (r) {
      var v = num(r['סכום']);
      return '<div class="item"><div><div class="n">' + esc(r['מה']) + '</div><div class="d">' +
        esc(r['סטטוס'] || '') + (r['מועד'] ? ' · ' + esc(dateHe(r['מועד'])) : '') + '</div></div>' +
        '<div class="amt amber">' + (v == null ? '—' : money(v)) + '</div></div>';
    }).join('');
    $('pendMeta').textContent = m.pendingTotal ? 'סה״כ ' + money(m.pendingTotal) : m.pend.length + ' סעיפים בלי סכום ידוע';
  }

  function renderUnknown(m) {
    if (!m.unknown.length) { $('unknownList').innerHTML = '<div class="empty">אין פערים פתוחים</div>'; return; }
    var seen = {};
    $('unknownList').innerHTML = m.unknown.filter(function (u) {
      var k = u.name + '|' + u.note; if (seen[k]) return false; seen[k] = true; return true;
    }).map(function (u) {
      return '<div class="item"><div><div class="n">' + esc(u.name) + '</div>' +
        (u.note ? '<div class="d">' + esc(u.note) + '</div>' : '') + '</div>' +
        '<div class="cat">' + esc(u.cat) + '</div></div>';
    }).join('');
  }

  function renderSums(m) {
    if (!m.sums.length) { $('sumTable').innerHTML = '<div class="empty">אין נתונים</div>'; return; }
    var head = '<thead><tr><th>תקופה</th><th>נושא</th><th>סעיף</th><th>סכום</th><th>ודאות</th></tr></thead>';
    var body = m.sums.map(function (r) {
      var isRate = String(r['נושא']).indexOf('ריביות') === 0;
      var val = num(r['סכום']);
      return '<tr><td style="white-space:nowrap;color:var(--muted-2);font-size:11.5px">' + esc(r['תקופה']) + '</td>' +
        '<td>' + esc(r['נושא']) + '</td><td>' + esc(r['סעיף']) + '</td>' +
        '<td class="num">' + (val == null ? '—' : (isRate ? pctText(val) : money(val))) + '</td><td>' + certaintyTag(r['ודאות']) + '</td></tr>';
    }).join('');
    $('sumTable').innerHTML = head + '<tbody>' + body + '</tbody>';
  }

  function renderSources(m) {
    if (!m.src.length) { $('srcList').innerHTML = '<div class="empty">אין מקורות רשומים</div>'; return; }
    $('srcList').innerHTML = m.src.map(function (r) {
      var link = String(r['קישור'] || '').trim(), safe = /^https:\/\//i.test(link);
      return '<div class="srcitem"><b>' + esc(r['מסמך']) + '</b>' +
        '<div class="sm">' + esc(r['סוג'] || '') + (r['תאריך'] ? ' · ' + esc(dateHe(r['תאריך'])) : '') + '</div>' +
        (r['מה תומך'] ? '<div class="why">' + esc(r['מה תומך']) + '</div>' : '') +
        (safe ? '<a href="' + esc(link) + '" target="_blank" rel="noopener">פתיחת המסמך' + icon('i-ext') + '</a>' : '') +
        '</div>';
    }).join('');
  }

  // ---------- scroll reveal + nav spy ----------
  function observeReveals() {
    if (reduceMotion || !('IntersectionObserver' in window)) return;
    var secs = document.querySelectorAll('#content section');
    Array.prototype.forEach.call(secs, function (s) { s.classList.add('reveal'); });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
    Array.prototype.forEach.call(secs, function (s) { io.observe(s); });
    setTimeout(function () {
      Array.prototype.forEach.call(secs, function (s) { s.classList.add('in'); });
    }, 1600);
  }
  function navSpy() {
    var links = Array.prototype.slice.call(document.querySelectorAll('#nav a'));
    var map = links.map(function (a) { return { a: a, el: document.querySelector(a.getAttribute('href')) }; });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        map.forEach(function (x) { x.a.classList.toggle('on', x.el === e.target); });
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    map.forEach(function (x) { if (x.el) io.observe(x.el); });
  }

  // ---------- boot ----------
  function boot() {
    $('signin').addEventListener('click', signIn);
    $('refresh').addEventListener('click', function () { if (state.token) loadAll(); });
    $('signout').addEventListener('click', signOut);
    var saved = null;
    try { saved = sessionStorage.getItem('ffh_token'); } catch (e) {}
    if (saved) { state.token = saved; showApp(); loadAll(); navSpy(); return; }
    $('gate').classList.remove('hidden');
    // a returning redirect carries the token in the hash; the token client picks it up
    var returning = /access_token|error=/.test(location.hash || '');
    var tries = 0;
    var t = setInterval(function () {
      tries++;
      if (gisReady()) { initTokenClient(); clearInterval(t); }
      else if (tries > 60) clearInterval(t);
    }, 200);
    if (returning) {
      var b = $('signin');
      if (b) { b.disabled = true; b.textContent = 'מסיים התחברות…'; }
      setTimeout(function () { if (!state.token) { resetSignin(); cleanHash(); } }, 12000);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
