/* הפיננסים של הבית — dashboard over the household finance database (Google Sheet) */
(function () {
  'use strict';

  var CONFIG = {
    CLIENT_ID: '1021566392525-2seuf88ot0m2f6hi3kq1svj1c40ph54m.apps.googleusercontent.com',
    SCOPE: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    DEFAULT_SHEET: '1KaTnwpoeT3yOl36eUT1Z6fA9MZUsx0yG_u_Pll2boto',
    TABS: ['יתרות', 'תזרים', 'סיכומים', 'בהמתנה', 'מקורות', 'עדכונים']
  };

  var state = { token: null, tokenClient: null, data: null, sheetId: null };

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
  function money(n, decimals) {
    if (n == null || isNaN(n)) return '—';
    var d = decimals == null ? (Math.abs(n) >= 1000 ? 0 : 2) : decimals;
    return '₪' + new Intl.NumberFormat('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: d }).format(n);
  }
  function pct(n) { return new Intl.NumberFormat('he-IL', { maximumFractionDigits: 1 }).format(n) + '%'; }
  function sum(arr, f) { return arr.reduce(function (a, x) { var v = f(x); return a + (v == null ? 0 : v); }, 0); }
  function certaintyTag(v) {
    var t = String(v || '').trim();
    if (t === 'מאומת') return '<span class="tag t-ok">מאומת</span>';
    if (t === 'אומדן') return '<span class="tag t-est">אומדן</span>';
    if (t === 'חישוב שלי') return '<span class="tag t-calc">חישוב</span>';
    if (t === 'לא ידוע' || t === '') return '<span class="tag t-unk">לא ידוע</span>';
    return '<span class="tag t-unk">' + esc(t) + '</span>';
  }
  function monthName(m) {
    var names = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
    var parts = String(m || '').split('-');
    if (parts.length < 2) return m || '';
    var i = parseInt(parts[1], 10) - 1;
    return (names[i] || parts[1]) + ' ' + parts[0];
  }
  function shortMonth(m) {
    var names = ['ינו', 'פבר', 'מרץ', 'אפר', 'מאי', 'יונ', 'יול', 'אוג', 'ספט', 'אוק', 'נוב', 'דצמ'];
    var parts = String(m || '').split('-');
    if (parts.length < 2) return m || '';
    var i = parseInt(parts[1], 10) - 1;
    return (names[i] || parts[1]) + ' ' + String(parts[0]).slice(2);
  }
  function dateHe(d) {
    if (!d) return '';
    var p = String(d).split('-');
    if (p.length === 3) return p[2] + '.' + p[1] + '.' + p[0];
    return String(d);
  }

  // ---------- auth ----------
  function gisReady() { return typeof google !== 'undefined' && google.accounts && google.accounts.oauth2; }

  function initTokenClient() {
    if (!gisReady()) return false;
    state.tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.CLIENT_ID,
      scope: CONFIG.SCOPE,
      callback: function (resp) {
        if (resp && resp.access_token) {
          state.token = resp.access_token;
          sessionStorage.setItem('ffh_token', resp.access_token);
          showApp();
          loadAll();
        } else {
          gateError('הכניסה לא הושלמה. נסו שוב.');
        }
      },
      error_callback: function (err) {
        gateError('הכניסה לא הושלמה (' + esc((err && err.type) || 'שגיאה') + '). נסו שוב.');
      }
    });
    return true;
  }

  function gateError(msg) {
    var el = $('gateErr');
    el.innerHTML = esc(msg);
    el.classList.remove('hidden');
    var b = $('signin');
    b.disabled = false;
    b.textContent = 'כניסה עם Google';
  }

  function signIn() {
    var b = $('signin');
    b.disabled = true;
    b.textContent = 'מתחבר…';
    if (!initTokenClient()) { gateError('שער הכניסה של גוגל עוד לא נטען. נסו שוב בעוד רגע.'); return; }
    try { state.tokenClient.requestAccessToken({ prompt: '' }); }
    catch (e) { gateError('שער הכניסה של גוגל לא נפתח. נסו שוב.'); }
  }

  function signOut() {
    if (state.token && gisReady()) { try { google.accounts.oauth2.revoke(state.token, function () {}); } catch (e) {} }
    state.token = null;
    state.data = null;
    sessionStorage.removeItem('ffh_token');
    $('app').classList.add('hidden');
    $('gate').classList.remove('hidden');
  }

  function showApp() {
    $('gate').classList.add('hidden');
    $('app').classList.remove('hidden');
  }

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
      if (r.status === 401) { throw { code: 401 }; }
      if (!r.ok) { return r.text().then(function (t) { throw { code: r.status, body: t }; }); }
      return r.json();
    });
  }

  function loadAll() {
    $('loading').classList.remove('hidden');
    $('content').classList.add('hidden');
    var ranges = CONFIG.TABS.map(function (t) { return "ranges=" + encodeURIComponent("'" + t + "'!A1:Z400"); }).join('&');
    var url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(sheetId()) +
      '/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&' + ranges;
    apiGet(url).then(function (res) {
      var byTab = {};
      (res.valueRanges || []).forEach(function (vr, i) { byTab[CONFIG.TABS[i]] = parseTab(vr.values || []); });
      state.data = byTab;
      render();
      $('loading').classList.add('hidden');
      $('content').classList.remove('hidden');
      $('content').classList.add('fade');
    }).catch(function (err) {
      $('loading').classList.add('hidden');
      if (err && err.code === 401) { sessionStorage.removeItem('ffh_token'); state.token = null; $('app').classList.add('hidden'); $('gate').classList.remove('hidden'); gateError('פג תוקף החיבור לגוגל. נסו להיכנס שוב.'); return; }
      $('content').classList.remove('hidden');
      $('content').innerHTML = '<div class="card"><div class="callout">לא הצלחתי לקרוא את המאגר. ' +
        'אם הגיליון עדיין לא משותף עם החשבון הזה, שתפו אותו איתו ונסו שוב. (' + esc((err && (err.code || err.message)) || 'שגיאה') + ')</div></div>';
    });
  }

  function parseTab(values) {
    if (!values.length) return [];
    var headers = values[0].map(function (h) { return String(h || '').trim(); });
    var out = [];
    for (var i = 1; i < values.length; i++) {
      var row = values[i];
      if (!row || !row.length) continue;
      var o = {};
      var any = false;
      for (var j = 0; j < headers.length; j++) {
        var v = row[j];
        if (v === undefined || v === null || v === '') { o[headers[j]] = ''; continue; }
        o[headers[j]] = v;
        any = true;
      }
      if (any) out.push(o);
    }
    return out;
  }

  // ---------- metrics ----------
  function metrics() {
    var d = state.data || {};
    var bal = d['יתרות'] || [], flow = d['תזרים'] || [], sums = d['סיכומים'] || [],
        pend = d['בהמתנה'] || [], src = d['מקורות'] || [], upd = d['עדכונים'] || [];

    var liabilities = bal.filter(function (r) { return String(r['סוג']).indexOf('התחייבות') === 0; });
    var assets = bal.filter(function (r) { return String(r['סוג']).indexOf('נכס') === 0; });

    function amount(r) { return num(r['סכום']); }
    function cat(r) { return String(r['קטגוריה'] || '').trim(); }

    var mortgage = sum(liabilities.filter(function (r) { return cat(r).indexOf('משכנתא') === 0; }), amount);
    var loans = sum(liabilities.filter(function (r) { return cat(r).indexOf('הלוואה') === 0; }), amount);
    var construction = sum(liabilities.filter(function (r) { return cat(r).indexOf('נדל') === 0; }), amount);
    var financialDebt = mortgage + loans;

    var cash = sum(assets.filter(function (r) { return cat(r) === 'עו"ש' || cat(r) === 'עו״ש'; }), amount);
    var deposits = sum(assets.filter(function (r) { return cat(r) === 'פיקדונות'; }), amount);
    var houseCost = sum(assets.filter(function (r) { return cat(r) === 'נדל"ן' && String(r['סעיף']).indexOf('עלות') > -1; }), amount);
    var houseEst = sum(assets.filter(function (r) { return cat(r) === 'נדל"ן' && String(r['סעיף']).indexOf('שווי') > -1; }), amount);
    var houseValue = houseEst || houseCost;

    var liquid = cash + deposits;
    var netWorth = houseValue + liquid - financialDebt - construction;

    // monthly income: latest known amount per source category
    var incomeByCat = {};
    var incRows = flow.filter(function (r) { return String(r['סוג']) === 'הכנסה'; });
    var catMonths = {};
    incRows.forEach(function (r) {
      var v = num(r['סכום']);
      if (v == null || v === 0) return;
      var c = cat(r) || 'אחר';
      var m = String(r['חודש'] || '');
      catMonths[c] = catMonths[c] || {};
      catMonths[c][m] = (catMonths[c][m] || 0) + v;
    });
    Object.keys(catMonths).forEach(function (c) {
      var months = Object.keys(catMonths[c]).sort();
      var m = months[months.length - 1];
      var row = null;
      for (var i = 0; i < incRows.length; i++) {
        if ((cat(incRows[i]) || 'אחר') === c && String(incRows[i]['חודש']) === m) { row = incRows[i]; break; }
      }
      incomeByCat[c] = { month: m, value: catMonths[c][m], row: row || {} };
    });
    var incomeTotal = 0;
    Object.keys(incomeByCat).forEach(function (k) { incomeTotal += incomeByCat[k].value; });

    // monthly expenses: latest month that has at least 2 expense rows
    var expByMonth = {};
    flow.filter(function (r) { return String(r['סוג']) === 'הוצאה'; }).forEach(function (r) {
      var m = String(r['חודש'] || ''); if (!m) return;
      (expByMonth[m] = expByMonth[m] || []).push(r);
    });
    var expMonth = Object.keys(expByMonth).filter(function (m) { return expByMonth[m].length >= 2; }).sort().pop();
    var expRows = expMonth ? expByMonth[expMonth] : [];
    var expTotal = sum(expRows, amount);
    var expByCat = {};
    expRows.forEach(function (r) { var c = cat(r) || 'אחר'; expByCat[c] = (expByCat[c] || 0) + (amount(r) || 0); });

    var pendingTotal = sum(pend, function (r) { return num(r['סכום']); });

    var unknown = [];
    [bal, flow, sums, pend].forEach(function (tab) {
      tab.forEach(function (r) {
        var c = String(r['ודאות'] || '').trim();
        var hasAmt = num(r['סכום']) != null;
        if (c === 'לא ידוע' || !hasAmt) {
          unknown.push({
            name: r['סעיף'] || r['מה'] || r['נושא'] || '—',
            note: r['הערה'] || r['מקור'] || '',
            cat: r['קטגוריה'] || r['נושא'] || ''
          });
        }
      });
    });

    var dates = [];
    [bal, flow].forEach(function (tab) {
      tab.forEach(function (r) { var v = r['תאריך'] || r['חודש']; if (v) dates.push(String(v)); });
    });
    var lastDate = dates.sort().pop() || '';

    return {
      bal: bal, flow: flow, sums: sums, pend: pend, src: src, upd: upd,
      liabilities: liabilities, assets: assets,
      mortgage: mortgage, loans: loans, construction: construction, financialDebt: financialDebt,
      cash: cash, deposits: deposits, liquid: liquid, houseCost: houseCost, houseEst: houseEst, houseValue: houseValue,
      netWorth: netWorth, incomeByCat: incomeByCat, incomeTotal: incomeTotal,
      expMonth: expMonth, expRows: expRows, expTotal: expTotal, expByCat: expByCat,
      pendingTotal: pendingTotal, unknown: unknown, lastDate: lastDate
    };
  }

  // ---------- render ----------
  function render() {
    var m = metrics();
    renderChip(m);
    renderKpis(m);
    renderBizChart(m);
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
    var txt = 'עודכן: ' + (last && last['תאריך'] ? dateHe(last['תאריך']) : dateHe(m.lastDate));
    $('updatedChip').textContent = txt;
    $('updatedChip').title = last ? (last['מה עודכן'] || '') : '';
  }

  function kpiHtml(opts) {
    return '<div class="kpi" ' + (opts.target ? 'data-target="' + opts.target + '"' : '') + '>' +
      '<div class="top"><span class="lbl">' + esc(opts.label) + '</span>' +
      '<span class="ring ' + opts.ring + '">' + opts.icon + '</span></div>' +
      '<div class="val">' + opts.value + '</div>' +
      '<div class="sub">' + opts.sub + '</div></div>';
  }

  function renderKpis(m) {
    var flowNet = m.incomeTotal - m.expTotal;
    var html = '';
    html += kpiHtml({
      label: 'שווי נטו', ring: 'r-green', icon: '📈',
      value: money(m.netWorth),
      sub: 'נכסים פחות חובות והתחייבויות' + (m.houseEst ? ' · כולל אומדן שווי הבית' : '') ,
      target: 'sec-assets'
    });
    html += kpiHtml({
      label: 'חוב פיננסי', ring: 'r-red', icon: '🏦',
      value: money(m.financialDebt),
      sub: 'משכנתאות ' + money(m.mortgage) + ' + הלוואה ' + money(m.loans),
      target: 'sec-debt'
    });
    html += kpiHtml({
      label: 'נזילות', ring: 'r-blue', icon: '💧',
      value: money(m.liquid),
      sub: 'עו״ש ' + money(m.cash) + ' + פיקדונות ' + money(m.deposits),
      target: 'sec-assets'
    });
    html += kpiHtml({
      label: 'תזרים חודשי', ring: flowNet >= 0 ? 'r-green' : 'r-red', icon: flowNet >= 0 ? '➕' : '➖',
      value: (flowNet >= 0 ? '+' : '−') + money(Math.abs(flowNet)),
      sub: 'הכנסות ' + money(m.incomeTotal) + ' מול הוצאות ' + money(m.expTotal) + ' (הערכה)',
      target: 'sec-flow'
    });
    html += kpiHtml({
      label: 'כספים בהמתנה', ring: 'r-amber', icon: '⏳',
      value: money(m.pendingTotal),
      sub: m.pend.length + ' סעיפים שמחכים לתשלום או לאישור',
      target: 'sec-pending'
    });
    $('kpis').innerHTML = html;
    Array.prototype.forEach.call(document.querySelectorAll('.kpi'), function (el) {
      el.addEventListener('click', function () {
        var t = document.getElementById(el.getAttribute('data-target'));
        if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function renderBizChart(m) {
    var rows = m.flow.filter(function (r) {
      return String(r['סוג']) === 'הכנסה' && String(r['קטגוריה']).indexOf('עסק') > -1 && num(r['סכום']) != null && num(r['סכום']) > 0;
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
    var html = months.map(function (k) {
      var v = byMonth[k].v;
      var h = Math.max(2, Math.round((v / max) * 100));
      return '<div class="bar ' + (byMonth[k].collected ? '' : 'biz') + '" title="' + esc(monthName(k) + ': ' + money(v)) + '">' +
        '<span class="v">' + esc(new Intl.NumberFormat('he-IL', { notation: 'compact', maximumFractionDigits: 1 }).format(v)) + '</span>' +
        '<div class="b" data-h="' + h + '"></div>' +
        '<span class="m">' + esc(shortMonth(k)) + '</span></div>';
    }).join('');
    $('bizChart').innerHTML = html;
    setTimeout(function () {
      Array.prototype.forEach.call(document.querySelectorAll('#bizChart .b'), function (b) {
        b.style.height = b.getAttribute('data-h') + '%';
      });
    }, 60);
    var total = sum(months.map(function (k) { return byMonth[k].v; }), function (x) { return x; });
    $('bizMeta').textContent = months.length + ' חודשים · סה״כ ' + money(total) + ' (לפני מע״מ והוצאות)';
  }

  function rowCells(r, cols) {
    return cols.map(function (c) { return '<td>' + c(r) + '</td>'; }).join('');
  }

  function renderDebt(m) {
    var rows = m.liabilities.slice();
    var head = '<thead><tr><th>מה</th><th>יתרה</th><th>ודאות</th></tr></thead>';
    var body = rows.map(function (r) {
      var d = r['תאריך'] ? 'לפי ' + dateHe(r['תאריך']) : '';
      var note = r['הערה'] ? ' · ' + r['הערה'] : '';
      return '<tr><td><b>' + esc(r['סעיף']) + '</b><span class="src">' + esc(r['קטגוריה']) + ' · ' + esc(r['מקור']) +
        (d ? ' · ' + esc(d) : '') + esc(note) + '</span></td>' +
        '<td class="num">' + money(num(r['סכום'])) + '</td><td>' + certaintyTag(r['ודאות']) + '</td></tr>';
    }).join('');
    $('debtTable').innerHTML = head + '<tbody>' + body + '</tbody>';
    $('debtMeta').textContent = 'חוב פיננסי ' + money(m.financialDebt) + ' · התחייבות בנייה ' + money(m.construction);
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
    var netCost = m.houseCost + m.liquid - m.financialDebt - m.construction;
    $('assetMeta').textContent = 'נזילות ' + money(m.liquid) + ' · נטו לפי עלות הבית (בלי אומדן שווי): ' + money(netCost);
  }

  function renderFlow(m) {
    var html = '';
    Object.keys(m.incomeByCat).sort(function (a, b) { return m.incomeByCat[b].value - m.incomeByCat[a].value; }).forEach(function (k) {
      var x = m.incomeByCat[k];
      if (x.value === 0) return;
      html += '<div class="item"><div><div class="n">' + esc(k) + '</div><div class="d">הכנסה אחרונה ידועה · ' +
        esc(monthName(x.month)) + ' · ' + esc(x.row['מקור'] || '') + '</div></div>' +
        '<div class="amt" style="color:var(--green)">+' + money(x.value) + '</div></div>';
    });
    Object.keys(m.expByCat).sort(function (a, b) { return m.expByCat[b] - m.expByCat[a]; }).forEach(function (k) {
      html += '<div class="item"><div><div class="n">' + esc(k) + '</div><div class="d">הוצאה · ' + esc(monthName(m.expMonth)) + '</div></div>' +
        '<div class="amt" style="color:var(--red)">−' + money(m.expByCat[k]) + '</div></div>';
    });
    var net = m.incomeTotal - m.expTotal;
    html += '<div class="item" style="background:' + (net >= 0 ? 'var(--green-bg)' : 'var(--red-bg)') + '">' +
      '<div><div class="n">נטו מוערך</div><div class="d">הכנסות מוערכות פחות ההוצאות הידועות</div></div>' +
      '<div class="amt" style="color:' + (net >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (net >= 0 ? '+' : '−') + money(Math.abs(net)) + '</div></div>';
    html += '<div class="callout info">ההכנסות הן המקור האחרון הידוע לכל סעיף (חלק מהן מאומדן), וההוצאות הן החודש האחרון המדווח. ' +
      'זהו אומדן תזרים, לא דוח בנק.</div>';
    $('flowList').innerHTML = html;
  }

  function renderPending(m) {
    if (!m.pend.length) { $('pendList').innerHTML = '<div class="empty">אין סעיפים פתוחים</div>'; $('pendMeta').textContent = ''; return; }
    $('pendList').innerHTML = m.pend.map(function (r) {
      var v = num(r['סכום']);
      return '<div class="item"><div><div class="n">' + esc(r['מה']) + '</div><div class="d">' +
        esc(r['סטטוס'] || '') + (r['מועד'] ? ' · ' + esc(dateHe(r['מועד'])) : '') + '</div></div>' +
        '<div class="amt" style="color:var(--amber)">' + (v == null ? '—' : money(v)) + '</div></div>';
    }).join('');
    $('pendMeta').textContent = 'סה״כ ' + money(m.pendingTotal);
  }

  function renderUnknown(m) {
    if (!m.unknown.length) { $('unknownList').innerHTML = '<div class="empty">אין פערים פתוחים</div>'; return; }
    var seen = {};
    var html = m.unknown.filter(function (u) {
      var k = u.name + '|' + u.note;
      if (seen[k]) return false; seen[k] = true; return true;
    }).map(function (u) {
      return '<div class="item"><div><div class="n">' + esc(u.name) + '</div>' +
        (u.note ? '<div class="d">' + esc(u.note) + '</div>' : '') + '</div>' +
        '<div class="amt" style="color:var(--muted)">' + esc(u.cat) + '</div></div>';
    }).join('');
    $('unknownList').innerHTML = html;
  }

  function renderSums(m) {
    if (!m.sums.length) { $('sumTable').innerHTML = '<div class="empty">אין נתונים</div>'; return; }
    var head = '<thead><tr><th>תקופה</th><th>נושא</th><th>סעיף</th><th>סכום</th><th>ודאות</th></tr></thead>';
    var body = m.sums.map(function (r) {
      return '<tr><td style="white-space:nowrap;color:var(--muted);font-size:12px">' + esc(r['תקופה']) + '</td>' +
        '<td>' + esc(r['נושא']) + '</td><td>' + esc(r['סעיף']) + '</td>' +
        '<td class="num">' + money(num(r['סכום'])) + '</td><td>' + certaintyTag(r['ודאות']) + '</td></tr>';
    }).join('');
    $('sumTable').innerHTML = head + '<tbody>' + body + '</tbody>';
  }

  function renderSources(m) {
    if (!m.src.length) { $('srcList').innerHTML = '<div class="empty">אין מקורות רשומים</div>'; return; }
    $('srcList').innerHTML = m.src.map(function (r) {
      var link = String(r['קישור'] || '').trim();
      var safe = /^https:\/\//i.test(link);
      return '<div class="srcitem"><b>' + esc(r['מסמך']) + '</b>' +
        '<div style="color:var(--muted);font-size:11.5px;margin-top:4px">' + esc(r['סוג'] || '') +
        (r['תאריך'] ? ' · ' + esc(dateHe(r['תאריך'])) : '') + '</div>' +
        (r['מה תומך'] ? '<div style="margin-top:6px;font-size:12.5px">' + esc(r['מה תומך']) + '</div>' : '') +
        (safe ? '<div style="margin-top:7px"><a href="' + esc(link) + '" target="_blank" rel="noopener">פתיחת המסמך</a></div>' : '') +
        '</div>';
    }).join('');
  }

  // ---------- boot ----------
  function boot() {
    $('signin').addEventListener('click', signIn);
    $('refresh').addEventListener('click', function () { if (state.token) loadAll(); });
    $('signout').addEventListener('click', signOut);

    var saved = sessionStorage.getItem('ffh_token');
    if (saved) {
      state.token = saved;
      showApp();
      loadAll();
    } else {
      $('gate').classList.remove('hidden');
    }
    var tries = 0;
    var t = setInterval(function () {
      tries++;
      if (gisReady() || tries > 40) clearInterval(t);
    }, 250);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
