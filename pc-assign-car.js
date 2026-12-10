/**
 * PC 管理画面 — アサイン画面の「車・順番・複数担当」部分（右端の固定列に入るコンパクト部品）
 *
 * window.PcAssignCar に 4 つのメソッドを持たせる：
 *   load(date)                 … getTaskLink でその日の crew/route/vehicles を読み内部状態へ
 *   renderRow(el, item, ctx)   … 1 物件ぶんの「車・順番」セルを el に描く（コンパクト）
 *   onStaffChange(uid, newStaff) … その物件の LEAD（代表）を入れ替え route にも反映
 *   save(date)                 … saveTaskLink でその日ぶんを総入れ替えで保存
 *
 * 表示（feat/assign-compact-ui）：右端の固定列は狭いので 1 行にまとめる。
 *   [車 select] [代表 select] [＋担当追加ボタン] （順N / +人数 / 🧺 は小さな印）
 *   物件名はここには出さない（左の固定列にあるため）。詳しい入力（担当追加・送り順・
 *   リネン区切り）は ＋ボタンで開く小さなポップアップで行う。
 *   代表(担当)を変えたら ctx.onLeadChange(uid, propertyName, staff) でホスト(pc-assign)の
 *   担当割りにも反映する（saveAssignments は pc-assign 側が従来どおり送る）。
 *
 * API（docs/tasks/assign-parallel.md の約束どおり。形は変えない）：
 *   getTaskLink  ← { date } → { date, crew:[…], route:[…], vehicles:[…] }
 *   saveTaskLink ← { date, crew:[…], route:[…] } → { ok:true, saved:{crew:N, route:M} }
 */
(function(global) {
  'use strict';

  // ── 値の正規化（DOM に触らない純粋関数）─────────────────────────────────────

  function str_(v) { return String(v == null ? '' : v); }

  function num_(v, def) {
    if (typeof v === 'number' && isFinite(v)) return v;
    var s = String(v == null ? '' : v).trim();
    if (s === '') return (def == null ? 0 : def);
    var n = Number(s);
    return isFinite(n) ? n : (def == null ? 0 : def);
  }

  function bool_(v) {
    if (typeof v === 'boolean') return v;
    var s = String(v == null ? '' : v).trim().toLowerCase();
    if (s === '' || s === 'false' || s === '0' || s === 'no' || s === 'off') return false;
    return true;
  }

  function isLead_(role) {
    var s = str_(role).trim().toUpperCase();
    return s === 'LEAD' || s === 'リード' || s === '代表';
  }

  // ── getTaskLink レスポンス → 内部で扱いやすい形 ───────────────────────────────

  function normalizeTaskLink_(resp) {
    resp = resp || {};
    var crew = (resp.crew || []).map(function(c) {
      c = c || {};
      return {
        uid:          str_(c.uid),
        propertyName: str_(c.propertyName),
        cleaner:      str_(c.cleaner),
        role:         str_(c.role) || 'SUB',
        cleanerOrder: num_(c.cleanerOrder, 0)
      };
    });
    var route = (resp.route || []).map(function(r) {
      r = r || {};
      return {
        vehicleId:     str_(r.vehicleId),
        slot:          str_(r.slot),
        stopSeq:       num_(r.stopSeq, 0),
        cleaner:       str_(r.cleaner),
        uid:           str_(r.uid),
        propertyName:  str_(r.propertyName),
        isLinenCutoff: bool_(r.isLinenCutoff),
        manualOverride: bool_(r.manualOverride),
        auto:          bool_(r.auto)
      };
    });
    var vehicles = (resp.vehicles || []).map(function(v) {
      v = v || {};
      return {
        vehicleId:  str_(v.vehicleId),
        slot:       str_(v.slot),
        driver:     str_(v.driver),
        passengers: (v.passengers || []).map(str_)
      };
    });
    return { date: str_(resp.date), crew: crew, route: route, vehicles: vehicles };
  }

  /** 送り順が保存されていない日のための仮生成（auto:true）。 */
  function autoRoute_(crew, vehicles) {
    var byCleaner = {};
    (crew || []).forEach(function(c) {
      if (!c.cleaner) return;
      (byCleaner[c.cleaner] = byCleaner[c.cleaner] || []).push(c);
    });
    var route = [];
    (vehicles || []).forEach(function(v) {
      var stops = [];
      (v.passengers || []).forEach(function(name) {
        (byCleaner[name] || []).forEach(function(c) {
          stops.push({ cleaner: name, uid: c.uid, propertyName: c.propertyName, cleanerOrder: c.cleanerOrder });
        });
      });
      stops.sort(function(a, b) {
        if (a.cleanerOrder !== b.cleanerOrder) return a.cleanerOrder - b.cleanerOrder;
        return a.propertyName < b.propertyName ? -1 : (a.propertyName > b.propertyName ? 1 : 0);
      });
      stops.forEach(function(s, i) {
        route.push({
          vehicleId: v.vehicleId, slot: v.slot, stopSeq: i + 1,
          cleaner: s.cleaner, uid: s.uid, propertyName: s.propertyName,
          isLinenCutoff: false, manualOverride: false, auto: true
        });
      });
    });
    return route;
  }

  /** crew と route を 1 物件 1 行の表示モデルにまとめる。 */
  function buildRows_(crew, route) {
    var byUid = {};
    var order = [];
    (crew || []).forEach(function(c) {
      if (!byUid[c.uid]) {
        byUid[c.uid] = { uid: c.uid, propertyName: c.propertyName, cleaners: [],
                         lead: '', vehicleId: '', slot: '', stopSeq: 0, isLinenCutoff: false, auto: false };
        order.push(c.uid);
      }
      byUid[c.uid].cleaners.push({ cleaner: c.cleaner, role: c.role, cleanerOrder: c.cleanerOrder });
    });
    Object.keys(byUid).forEach(function(uid) {
      byUid[uid].cleaners.sort(function(a, b) { return a.cleanerOrder - b.cleanerOrder; });
      var lead = byUid[uid].cleaners.filter(function(c) { return isLead_(c.role); })[0];
      byUid[uid].lead = lead ? lead.cleaner : (byUid[uid].cleaners[0] ? byUid[uid].cleaners[0].cleaner : '');
    });
    (route || []).forEach(function(r) {
      var row = byUid[r.uid];
      if (!row) return;
      if (!row.vehicleId || r.stopSeq < row.stopSeq || row.stopSeq === 0) {
        row.vehicleId = r.vehicleId; row.slot = r.slot; row.stopSeq = r.stopSeq; row.auto = r.auto;
      }
      if (r.isLinenCutoff) row.isLinenCutoff = true;
    });
    return order.map(function(uid) { return byUid[uid]; });
  }

  /** LEAD（代表）を入れ替える。route のその物件・清掃員の停車も追従させる（manualOverride:true）。 */
  function applyStaffChange_(crew, route, uid, newStaff) {
    newStaff = str_(newStaff);
    var leadIdx = -1, firstIdx = -1, oldStaff = '';
    (crew || []).forEach(function(c, i) {
      if (c.uid !== uid) return;
      if (firstIdx === -1) firstIdx = i;
      if (leadIdx === -1 && isLead_(c.role)) leadIdx = i;
    });
    var target = leadIdx !== -1 ? leadIdx : firstIdx;
    var newCrew;
    if (target === -1) {
      // その物件の crew 行がまだ無い（1人だけの通常タスク）→ LEAD 行を1つ作る
      newCrew = (crew || []).map(cloneCrew_);
      if (newStaff) newCrew.push({ uid: uid, propertyName: '', cleaner: newStaff, role: 'LEAD', cleanerOrder: 1 });
    } else {
      newCrew = (crew || []).map(function(c, i) {
        if (i !== target) return cloneCrew_(c);
        oldStaff = c.cleaner;
        return { uid: c.uid, propertyName: c.propertyName, cleaner: newStaff, role: c.role || 'LEAD', cleanerOrder: c.cleanerOrder };
      });
    }
    var newRoute = (route || []).map(function(r) {
      var nr = cloneRoute_(r);
      if (r.uid === uid && (r.cleaner === oldStaff || r.cleaner === '')) {
        nr.cleaner = newStaff; nr.manualOverride = true; nr.auto = false;
      }
      return nr;
    });
    return { crew: newCrew, route: newRoute };
  }

  function cloneCrew_(c) {
    return { uid: c.uid, propertyName: c.propertyName, cleaner: c.cleaner, role: c.role, cleanerOrder: c.cleanerOrder };
  }
  function cloneRoute_(r) {
    return { vehicleId: r.vehicleId, slot: r.slot, stopSeq: r.stopSeq, cleaner: r.cleaner, uid: r.uid,
             propertyName: r.propertyName, isLinenCutoff: r.isLinenCutoff, manualOverride: r.manualOverride, auto: r.auto };
  }

  /** 担当を1人追加（SUPPORT）。既にいれば何もしない。新しい crew を返す。 */
  function applyAddSupport_(crew, uid, propertyName, cleaner) {
    cleaner = str_(cleaner);
    if (!cleaner) return (crew || []).map(cloneCrew_);
    var maxOrder = 0, exists = false;
    (crew || []).forEach(function(c) {
      if (c.uid !== uid) return;
      if (c.cleanerOrder > maxOrder) maxOrder = c.cleanerOrder;
      if (c.cleaner === cleaner) exists = true;
    });
    var out = (crew || []).map(cloneCrew_);
    if (!exists) out.push({ uid: str_(uid), propertyName: str_(propertyName), cleaner: cleaner, role: 'SUPPORT', cleanerOrder: maxOrder + 1 });
    return out;
  }

  /** 担当を1人外す（LEAD は外さない）。新しい crew を返す。 */
  function applyRemoveSupport_(crew, uid, cleaner) {
    cleaner = str_(cleaner);
    return (crew || []).filter(function(c) {
      return !(c.uid === uid && c.cleaner === cleaner && !isLead_(c.role));
    }).map(cloneCrew_);
  }

  /** リネン区切りを切り替える（その物件の代表の停車に付ける）。新しい route を返す。 */
  function applyLinen_(route, uid, lead, on) {
    var done = false;
    return (route || []).map(function(r) {
      var nr = cloneRoute_(r);
      if (!done && r.uid === uid && (!lead || r.cleaner === lead)) { nr.isLinenCutoff = !!on; nr.manualOverride = true; done = true; }
      else if (r.uid === uid) { nr.isLinenCutoff = false; }
      return nr;
    });
  }

  /** route を車（vehicleId+slot）ごとに分け、stopSeq 順に並べて返す。 */
  function groupRouteByVehicle_(route) {
    var groups = {};
    var order = [];
    (route || []).forEach(function(r) {
      var key = r.vehicleId + '' + r.slot;
      if (!groups[key]) { groups[key] = { vehicleId: r.vehicleId, slot: r.slot, stops: [] }; order.push(key); }
      groups[key].stops.push(r);
    });
    return order.map(function(key) {
      var g = groups[key];
      g.stops.sort(function(a, b) { return a.stopSeq - b.stopSeq; });
      g.linenCutoffAfter = -1;
      g.stops.forEach(function(s, i) { if (s.isLinenCutoff) g.linenCutoffAfter = i; });
      return g;
    });
  }

  /** saveTaskLink に送る body を作る。 */
  function buildSavePayload_(date, crew, route) {
    var outCrew = (crew || []).map(function(c) {
      return { uid: str_(c.uid), propertyName: str_(c.propertyName), cleaner: str_(c.cleaner),
               role: str_(c.role) || 'SUB', cleanerOrder: num_(c.cleanerOrder, 0) };
    });
    var outRoute = (route || []).map(function(r) {
      return { vehicleId: str_(r.vehicleId), slot: str_(r.slot), stopSeq: num_(r.stopSeq, 0),
               cleaner: str_(r.cleaner), uid: str_(r.uid), propertyName: str_(r.propertyName),
               isLinenCutoff: bool_(r.isLinenCutoff), manualOverride: bool_(r.manualOverride), auto: bool_(r.auto) };
    });
    return { action: 'saveTaskLink', date: str_(date), crew: outCrew, route: outRoute };
  }

  function esc_(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /** 車のラベル（例：「1号車 AM/運転:山田」）。 */
  function vehicleLabel_(vehicleId, slot, vehicles) {
    if (!vehicleId) return '車';
    var v = (vehicles || []).filter(function(x) { return x.vehicleId === vehicleId && (!slot || x.slot === slot); })[0];
    var driver = v && v.driver ? '/' + v.driver : '';
    return vehicleId + (slot ? ' ' + slot : '') + driver;
  }

  var VEH_SEP = '';

  /** 車 select の選択肢。value は vehicleIdslot。 */
  function vehicleOptions_(vehicles, curId, curSlot) {
    var opts = '<option value="">車</option>';
    var seen = {};
    (vehicles || []).forEach(function(v) {
      if (!v.vehicleId) return;
      var val = v.vehicleId + VEH_SEP + (v.slot || '');
      if (seen[val]) return; seen[val] = true;
      var sel = (v.vehicleId === curId && (v.slot || '') === (curSlot || '')) ? ' selected' : '';
      opts += '<option value="' + esc_(val) + '"' + sel + '>' + esc_(vehicleLabel_(v.vehicleId, v.slot, vehicles)) + '</option>';
    });
    return opts;
  }

  /**
   * 1 物件ぶんの「車・順番」セルの HTML（コンパクト・1行）。
   * row: buildRows_ の1件（＋ ctx.lead で代表を上書きできる）。物件名は出さない。
   */
  function rowHtml_(row, ctx) {
    ctx = ctx || {};
    var cleaners = ctx.cleaners || [];
    var vehicles = ctx.vehicles || [];
    var lead = (ctx.lead != null && ctx.lead !== '') ? ctx.lead : (row.lead || '');
    var supports = (row.cleaners || []).filter(function(c) { return !isLead_(c.role) && c.cleaner && c.cleaner !== lead; });

    var h = '<div class="ac-row' + (row.isLinenCutoff ? ' ac-row--linen' : '') + '" data-uid="' + esc_(row.uid) + '">';

    // 車 select（選ぶと運転手名も vehicleLabel_ で見える）
    h += '<select class="ac-veh" data-uid="' + esc_(row.uid) + '" title="' +
         esc_(vehicleLabel_(row.vehicleId, row.slot, vehicles)) + '">' +
         vehicleOptions_(vehicles, row.vehicleId, row.slot) + '</select>';

    // ＋ボタン（代表・担当追加・送り順・リネンはこの中で編集）
    h += '<button type="button" class="ac-add" data-uid="' + esc_(row.uid) + '" title="代表・担当追加・送り順・リネン">＋</button>';

    // 小さな印：送り順・追加人数・リネン
    if (row.stopSeq) h += '<span class="ac-seq" title="送り順 ' + esc_(row.stopSeq) + (row.auto ? '（自動）' : '') + '">順' + esc_(row.stopSeq) + '</span>';
    if (supports.length) h += '<span class="ac-more" title="' + esc_(supports.map(function(c){return c.cleaner;}).join('、')) + '">+' + supports.length + '</span>';
    if (row.isLinenCutoff) h += '<span class="ac-linen" title="リネン区切り">🧺</span>';

    h += '</div>';
    return h;
  }

  // ── 内部状態・API 差し込み ────────────────────────────────────────────────────

  var S = { date: '', crew: [], route: [], vehicles: [], rows: [] };
  var apiFn = null;

  function setApi_(fn) { apiFn = fn; }

  function callApi_(body) {
    var fn = apiFn || (typeof window !== 'undefined' ? window.callApi : null);
    if (typeof fn !== 'function') return Promise.reject(new Error('callApi が設定されていません'));
    return fn(body);
  }

  function recomputeRows_() { S.rows = buildRows_(S.crew, S.route); }

  function getRow_(uid) {
    return S.rows.filter(function(r) { return r.uid === uid; })[0] || null;
  }

  // uid の行を得る（無ければ item から最小の行を作る＝1人だけの通常タスク）
  function rowForItem_(item) {
    var r = getRow_(str_(item.uid));
    if (r) return r;
    return { uid: str_(item.uid), propertyName: str_(item.propertyName), cleaners: [], lead: str_(item.staff || ''),
             vehicleId: '', slot: '', stopSeq: 0, isLinenCutoff: false, auto: false };
  }

  // ── 公開メソッド（4つ）───────────────────────────────────────────────────────

  function load(date) {
    return callApi_({ action: 'getTaskLink', date: str_(date) }).then(function(resp) {
      var data = normalizeTaskLink_(resp);
      S.date = data.date || str_(date);
      S.crew = data.crew;
      S.vehicles = data.vehicles;
      S.route = data.route.length ? data.route : autoRoute_(data.crew, data.vehicles);
      recomputeRows_();
      return { date: S.date, crew: S.crew, route: S.route, vehicles: S.vehicles, rows: S.rows };
    });
  }

  function renderRow(el, item, ctx) {
    if (!el) return;
    ctx = ctx || {};
    item = item || {};
    if (ctx.vehicles == null) ctx.vehicles = S.vehicles;
    var row = rowForItem_(item);
    // 代表は pc-assign の現在の担当（item.staff）を優先
    var rctx = { cleaners: ctx.cleaners || [], vehicles: ctx.vehicles, lead: (item.staff != null ? item.staff : row.lead) };
    el.innerHTML = rowHtml_(row, rctx);
    if (!el.querySelector) return;

    var veh = el.querySelector('select.ac-veh');
    if (veh) {
      veh.addEventListener('change', function() {
        var parts = str_(veh.value).split(VEH_SEP);
        applyVehicle_(item.uid, parts[0] || '', parts[1] || '', item.propertyName, item.staff);
        renderRow(el, item, ctx);
      });
    }

    var add = el.querySelector('button.ac-add');
    if (add) {
      add.addEventListener('click', function(ev) {
        openPopup_(add, item, ctx, function() { renderRow(el, item, ctx); });
        if (ev && ev.stopPropagation) ev.stopPropagation();
      });
    }
  }

  function onStaffChange(uid, newStaff) {
    var res = applyStaffChange_(S.crew, S.route, str_(uid), newStaff);
    S.crew = res.crew;
    S.route = res.route;
    recomputeRows_();
    return getRow_(str_(uid));
  }

  // 車を変える（その物件の route に反映。行が無ければ最小の停車を作る）
  function applyVehicle_(uid, vehicleId, slot, propertyName, lead) {
    uid = str_(uid);
    var touched = false;
    S.route = (S.route || []).map(function(r) {
      if (r.uid !== uid) return cloneRoute_(r);
      touched = true;
      var nr = cloneRoute_(r); nr.vehicleId = vehicleId; nr.slot = slot; nr.manualOverride = true; nr.auto = false;
      return nr;
    });
    if (!touched && vehicleId) {
      S.route.push({ vehicleId: vehicleId, slot: slot, stopSeq: 0, cleaner: str_(lead), uid: uid,
                     propertyName: str_(propertyName), isLinenCutoff: false, manualOverride: true, auto: false });
    }
    recomputeRows_();
  }

  function save(date) {
    var payload = buildSavePayload_(date != null ? date : S.date, S.crew, S.route);
    return callApi_(payload);
  }

  // ── ＋ボタンのポップアップ（担当追加・送り順・リネン区切り）─────────────────────

  var _popup = null;
  function closePopup_() {
    if (_popup && _popup.parentNode) _popup.parentNode.removeChild(_popup);
    _popup = null;
    if (typeof document !== 'undefined') document.removeEventListener('click', onDocClick_, true);
  }
  function onDocClick_(e) {
    if (_popup && !_popup.contains(e.target)) closePopup_();
  }

  function openPopup_(anchor, item, ctx, after) {
    if (typeof document === 'undefined') return;
    closePopup_();
    var uid = str_(item.uid);
    var row = rowForItem_(item);
    var lead = (item.staff != null && item.staff !== '') ? item.staff : row.lead;
    var cleaners = ctx.cleaners || [];

    var box = document.createElement('div');
    box.className = 'ac-pop';
    var h = '<div class="ac-pop-hd">代表・担当・送り順・リネン</div>';

    // 代表（担当）の変更 select — 行から移動してここに置く
    var leadOpts = '<option value="">（未定）</option>';
    var leadInList = false;
    cleaners.forEach(function(name) {
      leadOpts += '<option value="' + esc_(name) + '"' + (name === lead ? ' selected' : '') + '>' + esc_(name) + '</option>';
      if (name === lead) leadInList = true;
    });
    if (lead && !leadInList) leadOpts += '<option value="' + esc_(lead) + '" selected>' + esc_(lead) + '</option>';
    h += '<div class="ac-pop-row"><label>代表 <select class="ac-pop-lead">' + leadOpts + '</select></label></div>';

    // 現在の担当（代表＋追加）
    h += '<div class="ac-pop-sec">担当</div><div class="ac-pop-crew">';
    h += '<span class="ac-member ac-member--lead">' + esc_(lead || '（未定）') + '<span class="ac-badge">代表</span></span>';
    (row.cleaners || []).forEach(function(c) {
      if (isLead_(c.role) || c.cleaner === lead || !c.cleaner) return;
      h += '<span class="ac-member">' + esc_(c.cleaner) +
           '<button type="button" class="ac-rm" data-cleaner="' + esc_(c.cleaner) + '" title="外す">×</button></span>';
    });
    h += '</div>';

    // 担当追加
    var addOpts = '<option value="">＋担当を追加</option>';
    cleaners.forEach(function(name) {
      if (name === lead) return;
      addOpts += '<option value="' + esc_(name) + '">' + esc_(name) + '</option>';
    });
    h += '<div class="ac-pop-row"><select class="ac-pop-add">' + addOpts + '</select></div>';

    // 送り順・リネン
    h += '<div class="ac-pop-row"><label>送り順 <input type="number" class="ac-pop-seq" min="0" value="' +
         esc_(row.stopSeq || 0) + '"></label>' +
         '<label class="ac-pop-linen"><input type="checkbox" class="ac-pop-linencb"' +
         (row.isLinenCutoff ? ' checked' : '') + '> 🧺リネン区切り</label></div>';

    h += '<div class="ac-pop-row ac-pop-foot"><button type="button" class="ac-pop-close">閉じる</button></div>';
    box.innerHTML = h;
    document.body.appendChild(box);
    _popup = box;

    // 位置（アンカーの下）
    try {
      var r = anchor.getBoundingClientRect();
      box.style.position = 'fixed';
      box.style.top = Math.min(r.bottom + 4, (window.innerHeight || 900) - 210) + 'px';
      box.style.left = Math.min(r.left, (window.innerWidth || 1440) - 240) + 'px';
    } catch (e) {}

    function refresh() { recomputeRows_(); if (typeof after === 'function') after(); }

    var addSel = box.querySelector('.ac-pop-add');
    if (addSel) addSel.addEventListener('change', function() {
      if (!addSel.value) return;
      S.crew = applyAddSupport_(S.crew, uid, item.propertyName, addSel.value);
      refresh(); openPopup_(anchor, item, ctx, after);
    });
    var rms = box.querySelectorAll('.ac-rm');
    for (var i = 0; i < rms.length; i++) {
      rms[i].addEventListener('click', function() {
        S.crew = applyRemoveSupport_(S.crew, uid, this.getAttribute('data-cleaner'));
        refresh(); openPopup_(anchor, item, ctx, after);
      });
    }
    var seq = box.querySelector('.ac-pop-seq');
    if (seq) seq.addEventListener('change', function() {
      var n = num_(seq.value, 0), done = false;
      S.route = (S.route || []).map(function(rr) {
        var nr = cloneRoute_(rr);
        if (!done && rr.uid === uid && (!lead || rr.cleaner === lead)) { nr.stopSeq = n; nr.manualOverride = true; nr.auto = false; done = true; }
        return nr;
      });
      if (!done && n) S.route.push({ vehicleId: '', slot: '', stopSeq: n, cleaner: str_(lead), uid: uid,
                                     propertyName: str_(item.propertyName), isLinenCutoff: false, manualOverride: true, auto: false });
      refresh();
    });
    var linencb = box.querySelector('.ac-pop-linencb');
    if (linencb) linencb.addEventListener('change', function() {
      S.route = applyLinen_(S.route, uid, lead, linencb.checked);
      refresh();
    });
    var leadSel = box.querySelector('.ac-pop-lead');
    if (leadSel) leadSel.addEventListener('change', function() {
      onStaffChange(uid, leadSel.value);
      if (typeof ctx.onLeadChange === 'function') ctx.onLeadChange(uid, str_(item.propertyName), leadSel.value);
      closePopup_();   // 代表を変えたら閉じる（ホストが再描画する）
    });
    var closeBtn = box.querySelector('.ac-pop-close');
    if (closeBtn) closeBtn.addEventListener('click', function() { closePopup_(); });

    setTimeout(function() { document.addEventListener('click', onDocClick_, true); }, 0);
  }

  // ── 車ごとのドライバー・バー（読み取り専用。編集はオペレーターで行う）──────────────
  // 画面方針（2026-12-10 決定）：車×ドライバー×乗せる人の書き込み口はオペレーター②に一本化。
  // この画面では「その日の割り当て」を表示するだけにし、saveVehicleSlot は呼ばない。

  /** getVehicleBoard の assignments から vehicleId → 現在の運転手 を引く。 */
  function vehDriverMap_(assignments) {
    var map = {};
    (assignments || []).forEach(function(a) {
      var vid = str_(a.vehicleId);
      if (!vid) return;
      if (!(vid in map) || (!map[vid] && a.driver)) map[vid] = str_(a.driver);
    });
    return map;
  }

  /** getVehicleBoard の assignments から vehicleId → 乗せる人（重複なし）を引く。 */
  function vehPassengersMap_(assignments) {
    var map = {};
    (assignments || []).forEach(function(a) {
      var vid = str_(a.vehicleId);
      if (!vid) return;
      if (!map[vid]) map[vid] = [];
      (a.passengers || []).forEach(function(p) {
        p = str_(p);
        if (p && map[vid].indexOf(p) < 0) map[vid].push(p);
      });
    });
    return map;
  }

  /**
   * 車ごとのドライバー・バーの HTML（純粋・読み取り専用）。
   * vehicles＝名簿、drivers＝vehicleId→運転手、passengers＝vehicleId→乗せる人[]。
   * 横に「オペレーターで決める →」のリンクを置く（operatorHref 既定 operator.html）。
   */
  function driverBarHtml_(vehicles, drivers, passengers, operatorHref) {
    drivers = drivers || {};
    passengers = passengers || {};
    var link = '<a class="ac-dbar-link" href="' + esc_(operatorHref || 'operator.html') +
               '">オペレーターで決める →</a>';
    if (!vehicles || !vehicles.length) {
      return '<div class="ac-dbar"><span class="ac-dbar-ttl">車ごとのドライバー</span>' +
             '<span class="ac-dbar-empty">未設定</span>' + link + '</div>';
    }
    var h = '<div class="ac-dbar"><span class="ac-dbar-ttl">車ごとのドライバー</span>';
    vehicles.forEach(function(v) {
      var vid = str_(v.vehicleId);
      var name = esc_(str_(v.name) || vid);
      var drv = str_(drivers[vid] || '');
      var pax = passengers[vid] || [];
      var drvHtml = drv
        ? '<span class="ac-dbar-drv">' + esc_(drv) + '</span>'
        : '<span class="ac-dbar-drv ac-dbar-unset">未設定</span>';
      var paxHtml = pax.length
        ? '<span class="ac-dbar-pax">乗せる人: ' + esc_(pax.join('、')) + '</span>'
        : '';
      h += '<span class="ac-dbar-item"><span class="ac-dbar-car" title="' + name + '">' +
           name + '</span>' + drvHtml + paxHtml + '</span>';
    });
    h += link + '</div>';
    return h;
  }

  var S_VEH = { date: '', vehicles: [], assignments: [], drivers: {} };

  function loadVehicles(date) {
    return callApi_({ action: 'getVehicleBoard', date: str_(date) }).then(function(resp) {
      resp = resp || {};
      S_VEH.date = str_(date);
      S_VEH.vehicles = (resp.vehicles || []).map(function(v) {
        return { vehicleId: str_(v.vehicleId), name: str_(v.name), type: str_(v.type), sortOrder: num_(v.sortOrder, 999) };
      });
      S_VEH.assignments = (resp.assignments || []).slice();
      S_VEH.drivers = vehDriverMap_(S_VEH.assignments);
      // 車列の表示にも運転手を反映できるよう、S.vehicles をドライバー付きで更新
      S.vehicles = buildCarVehicles_(S_VEH);
      recomputeRows_();
      return { vehicles: S_VEH.vehicles, drivers: S_VEH.drivers };
    }).catch(function() { return { vehicles: [], drivers: {} }; });
  }

  // 車 select 用に vehicles[{vehicleId,slot,driver}] を作る（assignments 優先、無ければ名簿）
  function buildCarVehicles_(sv) {
    var out = [], seen = {};
    (sv.assignments || []).forEach(function(a) {
      var key = str_(a.vehicleId) + '' + str_(a.slot);
      if (seen[key] || !a.vehicleId) return; seen[key] = true;
      out.push({ vehicleId: str_(a.vehicleId), slot: str_(a.slot), driver: str_(a.driver), passengers: a.passengers || [] });
    });
    (sv.vehicles || []).forEach(function(v) {
      if (seen[str_(v.vehicleId) + '']) return;
      out.push({ vehicleId: str_(v.vehicleId), slot: '', driver: str_(sv.drivers[str_(v.vehicleId)] || ''), passengers: [] });
    });
    return out;
  }

  // 読み取り専用のバーを描く。編集はオペレーター②で行うため、ここでは入力も保存もしない。
  function renderDriverBar(el, ctx) {
    if (!el) return;
    ctx = ctx || {};
    var passengers = vehPassengersMap_(S_VEH.assignments);
    el.innerHTML = driverBarHtml_(S_VEH.vehicles, S_VEH.drivers, passengers, ctx.operatorHref);
  }

  /**
   * 車のドライバーを保存する（既存 API saveVehicleSlot）。
   * その車の既存 VehicleAssignments 行があればフィールドを保って driver だけ更新、
   * 無ければ slot=ALL で新規作成する。Main.js は変更しない。
   */
  function setDriver(vehicleId, driver, date) {
    vehicleId = str_(vehicleId); driver = str_(driver); date = str_(date || S_VEH.date);
    var rows = (S_VEH.assignments || []).filter(function(a) { return str_(a.vehicleId) === vehicleId; });
    var calls;
    if (rows.length) {
      calls = rows.map(function(a) {
        return callApi_({
          action: 'saveVehicleSlot', date: date, vehicleId: vehicleId, slot: str_(a.slot) || 'ALL',
          driver: driver, driverType: str_(a.driverType) || (driver ? 'STAFF' : ''),
          passengers: a.passengers || [], carshareLabel: str_(a.carshareLabel),
          areaCode: str_(a.areaCode), location: str_(a.location) || 'GARAGE',
          nextMoveAt: str_(a.nextMoveAt), notes: str_(a.notes), knownRowId: str_(a.rowId)
        });
      });
    } else {
      calls = [callApi_({
        action: 'saveVehicleSlot', date: date, vehicleId: vehicleId, slot: 'ALL',
        driver: driver, driverType: driver ? 'STAFF' : '', passengers: [],
        carshareLabel: '', areaCode: '', location: 'GARAGE', nextMoveAt: '', notes: '', knownRowId: ''
      })];
    }
    return Promise.all(calls).then(function() {
      // ローカル状態も更新（再取得せず軽く反映）
      S_VEH.drivers[vehicleId] = driver;
      (S_VEH.assignments || []).forEach(function(a) { if (str_(a.vehicleId) === vehicleId) a.driver = driver; });
      S.vehicles = buildCarVehicles_(S_VEH);
      recomputeRows_();
      return true;
    }).catch(function() { return false; });
  }

  var PcAssignCar = {
    load:          load,
    loadVehicles:  loadVehicles,
    renderRow:     renderRow,
    renderDriverBar: renderDriverBar,
    onStaffChange: onStaffChange,
    setDriver:     setDriver,
    save:          save,
    _setApi:       setApi_,
    _getState:     function() { return S; },
    _getVehState:  function() { return S_VEH; },
    _normalizeTaskLink: normalizeTaskLink_,
    _autoRoute:         autoRoute_,
    _buildRows:         buildRows_,
    _applyStaffChange:  applyStaffChange_,
    _applyAddSupport:   applyAddSupport_,
    _applyRemoveSupport: applyRemoveSupport_,
    _applyLinen:        applyLinen_,
    _groupRouteByVehicle: groupRouteByVehicle_,
    _buildSavePayload:  buildSavePayload_,
    _rowHtml:           rowHtml_,
    _vehicleLabel:      vehicleLabel_,
    _vehicleOptions:    vehicleOptions_,
    _vehDriverMap:      vehDriverMap_,
    _driverBarHtml:     driverBarHtml_
  };

  if (typeof module !== 'undefined') { module.exports = PcAssignCar; }
  global.PcAssignCar = PcAssignCar;

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
