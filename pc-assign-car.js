/**
 * PC 管理画面 — アサイン画面の「車・複数担当・送り順・リネン区切り」部分（A＋C2 の一部）
 *
 * window.PcAssignCar に 4 つのメソッドを持たせる：
 *   load(date)                 … getTaskLink でその日の crew/route/vehicles を読み、内部状態に入れる
 *   renderRow(el, item, ctx)   … 1 物件ぶんの行（複数担当・車・送り順・リネン区切り）を el に描く
 *   onStaffChange(uid, newStaff) … その物件の LEAD（代表の担当）を入れ替え、route にも反映する
 *   save(date)                 … saveTaskLink でその日ぶんを総入れ替えで保存する
 *
 * API（docs/tasks/assign-parallel.md の約束どおり）：
 *   getTaskLink  ← { date } → { date, crew:[…], route:[…], vehicles:[…] }
 *     crew:  [{uid, propertyName, cleaner, role, cleanerOrder}]        （複数担当は同じ uid で複数行）
 *     route: [{vehicleId, slot, stopSeq, cleaner, uid, propertyName,
 *              isLinenCutoff, manualOverride, auto}]                    （送り順。保存済みが無ければ auto:true）
 *     vehicles: [{vehicleId, slot, driver, passengers:[…]}]            （VehicleAssignments の当日分）
 *   saveTaskLink ← { date, crew:[…], route:[…] } → { ok:true, saved:{crew:N, route:M} }
 *     当日分を総入れ替え。LEAD が Assignments の担当と一致しないとバックエンドが拒否する。
 *
 * バックエンド（タブ5）は未完成。route が無い日はこの画面が送り順を仮生成（auto:true）して表示する。
 * callApi はホスト（pc-admin.html）が渡す。テスト・ホストは PcAssignCar._setApi(fn) で差し込める。
 * pc-assign.js には触らない（別ファイル・別タブ）。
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

  /**
   * 送り順が保存されていない日のための仮生成（auto:true）。
   * 車の passengers（清掃員名）に紐づく crew の物件を、cleanerOrder → 物件名の順に並べて
   * 車ごとに stopSeq を 1..n で振る。リネン区切りはなし（false）。
   */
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

  /**
   * crew（清掃員ごと）と route（送り順）を、1 物件 1 行の表示モデルにまとめる。
   * cleaners は cleanerOrder 順。lead は role=LEAD の人。車・送り順・リネン区切りは route から引く。
   */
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
      // その物件の送り順（最初に当たる停車）を代表として表示に使う
      if (!row.vehicleId || r.stopSeq < row.stopSeq || row.stopSeq === 0) {
        row.vehicleId = r.vehicleId; row.slot = r.slot; row.stopSeq = r.stopSeq; row.auto = r.auto;
      }
      if (r.isLinenCutoff) row.isLinenCutoff = true;
    });
    return order.map(function(uid) { return byUid[uid]; });
  }

  /**
   * LEAD（代表の担当）を入れ替える。crew の LEAD 行（無ければ先頭）を newStaff にし、
   * route のその物件・その清掃員の停車も新しい担当に直して manualOverride:true・auto:false にする。
   * 元の配列は変更しない（新しい配列を返す）。
   */
  function applyStaffChange_(crew, route, uid, newStaff) {
    newStaff = str_(newStaff);
    var leadIdx = -1, firstIdx = -1, oldStaff = '';
    (crew || []).forEach(function(c, i) {
      if (c.uid !== uid) return;
      if (firstIdx === -1) firstIdx = i;
      if (leadIdx === -1 && isLead_(c.role)) leadIdx = i;
    });
    var target = leadIdx !== -1 ? leadIdx : firstIdx;
    var newCrew = (crew || []).map(function(c, i) {
      if (i !== target) return { uid: c.uid, propertyName: c.propertyName, cleaner: c.cleaner, role: c.role, cleanerOrder: c.cleanerOrder };
      oldStaff = c.cleaner;
      return { uid: c.uid, propertyName: c.propertyName, cleaner: newStaff, role: c.role || 'LEAD', cleanerOrder: c.cleanerOrder };
    });
    var newRoute = (route || []).map(function(r) {
      var nr = { vehicleId: r.vehicleId, slot: r.slot, stopSeq: r.stopSeq, cleaner: r.cleaner,
                 uid: r.uid, propertyName: r.propertyName, isLinenCutoff: r.isLinenCutoff,
                 manualOverride: r.manualOverride, auto: r.auto };
      if (r.uid === uid && (r.cleaner === oldStaff || r.cleaner === '')) {
        nr.cleaner = newStaff; nr.manualOverride = true; nr.auto = false;
      }
      return nr;
    });
    return { crew: newCrew, route: newRoute };
  }

  /** route を車（vehicleId+slot）ごとに分け、stopSeq 順に並べて返す。リネン区切りの位置も返す。 */
  function groupRouteByVehicle_(route) {
    var groups = {};
    var order = [];
    (route || []).forEach(function(r) {
      var key = r.vehicleId + '' + r.slot;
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

  /** saveTaskLink に送る body を作る（crew/route を正規化して総入れ替え）。 */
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

  /** 車のラベル（例：「1号車 午前 / 運転:山田」）。vehicles から slot/driver を引く。 */
  function vehicleLabel_(vehicleId, slot, vehicles) {
    var v = (vehicles || []).filter(function(x) { return x.vehicleId === vehicleId && (!slot || x.slot === slot); })[0];
    if (!vehicleId) return '（車 未割当）';
    var driver = v && v.driver ? ' / 運転:' + v.driver : '';
    return vehicleId + (slot ? ' ' + slot : '') + driver;
  }

  /** 1 物件ぶんの行の HTML を作る（純粋。renderRow が el にこれを入れる）。 */
  function rowHtml_(row, ctx) {
    ctx = ctx || {};
    var cleaners = ctx.cleaners || [];
    var vehicles = ctx.vehicles || [];
    var lead = row.lead || '';

    var h = '<div class="ac-row' + (row.isLinenCutoff ? ' ac-row--linen' : '') + '" data-uid="' + esc_(row.uid) + '">';
    h += '<div class="ac-prop">' + esc_(row.propertyName) + '</div>';

    // 車・送り順
    h += '<div class="ac-car">';
    h += '<span class="ac-chip">' + esc_(vehicleLabel_(row.vehicleId, row.slot, vehicles)) + '</span>';
    if (row.stopSeq) h += '<span class="ac-seq">送り順 ' + esc_(row.stopSeq) + '</span>';
    if (row.auto) h += '<span class="ac-auto">自動</span>';
    if (row.isLinenCutoff) h += '<span class="ac-linen">リネン区切り</span>';
    h += '</div>';

    // 複数担当（LEAD ＋ サブ）
    h += '<div class="ac-crew">';
    (row.cleaners || []).forEach(function(c) {
      var cls = isLead_(c.role) ? 'ac-member ac-member--lead' : 'ac-member';
      h += '<span class="' + cls + '">' + esc_(c.cleaner || '（未定）') +
           (isLead_(c.role) ? '<span class="ac-badge">代表</span>' : '') + '</span>';
    });
    h += '</div>';

    // 代表（LEAD）の担当を変える select
    var opts = '<option value="">（未定）</option>';
    var inList = false;
    cleaners.forEach(function(name) {
      opts += '<option value="' + esc_(name) + '"' + (name === lead ? ' selected' : '') + '>' + esc_(name) + '</option>';
      if (name === lead) inList = true;
    });
    if (lead && !inList) opts += '<option value="' + esc_(lead) + '" selected>' + esc_(lead) + '</option>';
    h += '<div class="ac-change"><label>代表 <select class="ac-staff" data-uid="' + esc_(row.uid) + '">' + opts + '</select></label></div>';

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

  // ── 公開メソッド（4つ）───────────────────────────────────────────────────────

  function load(date) {
    return callApi_({ action: 'getTaskLink', date: str_(date) }).then(function(resp) {
      var data = normalizeTaskLink_(resp);
      S.date = data.date || str_(date);
      S.crew = data.crew;
      S.vehicles = data.vehicles;
      // 送り順が保存されていなければ、画面側で仮生成（auto:true）
      S.route = data.route.length ? data.route : autoRoute_(data.crew, data.vehicles);
      recomputeRows_();
      return { date: S.date, crew: S.crew, route: S.route, vehicles: S.vehicles, rows: S.rows };
    });
  }

  function renderRow(el, item, ctx) {
    if (!el) return;
    ctx = ctx || {};
    if (ctx.vehicles == null) ctx.vehicles = S.vehicles;
    el.innerHTML = rowHtml_(item, ctx);
    var sel = el.querySelector ? el.querySelector('select.ac-staff') : null;
    if (sel) {
      sel.addEventListener('change', function() {
        onStaffChange(item.uid, sel.value);
        var updated = getRow_(item.uid) || item;
        renderRow(el, updated, ctx);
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

  function save(date) {
    var payload = buildSavePayload_(date != null ? date : S.date, S.crew, S.route);
    return callApi_(payload);
  }

  var PcAssignCar = {
    // 公開メソッド
    load:          load,
    renderRow:     renderRow,
    onStaffChange: onStaffChange,
    save:          save,
    // ホスト／テスト用
    _setApi:       setApi_,
    _getState:     function() { return S; },
    // 純粋関数（テスト用）
    _normalizeTaskLink: normalizeTaskLink_,
    _autoRoute:         autoRoute_,
    _buildRows:         buildRows_,
    _applyStaffChange:  applyStaffChange_,
    _groupRouteByVehicle: groupRouteByVehicle_,
    _buildSavePayload:  buildSavePayload_,
    _rowHtml:           rowHtml_,
    _vehicleLabel:      vehicleLabel_
  };

  if (typeof module !== 'undefined') { module.exports = PcAssignCar; }
  global.PcAssignCar = PcAssignCar;

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
