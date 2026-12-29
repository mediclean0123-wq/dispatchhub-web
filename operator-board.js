// operator-board.js — オペレーター②（ドライバー・移動）の共通モジュール。
//
// 段階3（docs/plans/2026-12-11-board-driver-section.md §6#8・§10）：
//   operator.html の②（ドライバー・移動）から「描画・下書き状態・API 呼び出し」を切り出して
//   このモジュールに持たせる。オペレーター画面と管理ボード（board.html）の両方が読み込んで使う
//   （別実装を作らない）。状態は operator.html のグローバル S に頼らず、このモジュール内の S に持つ。
//
// 使い方（ブラウザ）：
//   OperatorBoard.init({ mount, getIdToken, apiBase, onAfterSave })
//     - mount      : ②を描くルート要素（#timeline などの子要素を内側に持つ前提）
//     - getIdToken : idToken を返す関数（board は board の idToken、operator は operator の idToken）
//     - apiBase    : GAS の API URL（?api=1 を付けて POST する）
//     - onAfterSave: 反映（保存）後に呼ぶ任意の関数。operator は自分の load() を渡し、画面全体を読み直す。
//   board 用：OperatorBoard.load(date) で自分でボードを読み込んで描画する。
//   operator 用：既に取得済みのボードを OperatorBoard.setBoard({real,candidates,geo,viewDate}) で渡す（二重取得しない）。
//
// 使い方（Node テスト）：require('./operator-board.js')。__test.setApi() で fetch を差し替え、
//   __test.getState()/__test.* で内部を直接検証する（描画は軽量 DOM スタブで HTML 文字列を確かめる）。
//
// ②のロジック本体（描画・下書き・シート・保存）は operator.html から「そのまま」移設している
// （見た目も動きも変えない）。保存は従来どおり saveOperatorBatch（新しい LINE 通知は作らない）。

'use strict';

(function (root) {

  // ── 定数（operator.html の②と文字列まで一致させる）────────────────────
  var STOP_STATUS = [
    { id: '',       label: '未指示',   cls: 'plan'    },
    { id: '指示済み', label: '指示済み', cls: 'cand'    },
    { id: '移動中',   label: '移動中',   cls: 'running' },
    { id: '到着',     label: '到着',     cls: 'late'    },
    { id: '完了',     label: '完了',     cls: 'done'    }
  ];
  var MOVEMENT_KINDS = ['移動', '倉庫に戻る', '近くで待機', 'リネン積込', 'リネン搬入',
                        '物を渡す', '買い物', 'ゴミ回収', 'コインランドリー', 'ガソリン',
                        'チェック', '鍵コード受け渡し', 'リネン回収', '駐車対応', '業務終了'];
  var NO_PROP_KINDS = ['駐車対応'];
  var LINEN_DONE = '搬入済み';
  var LINEN_ORDERED = '指示済み';
  var WAREHOUSE_RETURN_REASONS = ['ごみがいっぱい', 'リネンを取りにいく', '備品を取りにいく', '清掃員を下ろしにいく', 'その他'];

  // ── DOM ヘルパ（Node テストでは document が無いので null を返す）────────
  function $(id) { return (typeof document !== 'undefined' && document) ? document.getElementById(id) : null; }

  // ── 依存注入 ───────────────────────────────────────────────────────────
  // onDraftChange は任意。下書き（移動・運転者・同乗の清掃員・車の追加外し）が変わるたびに呼ぶ。
  // board は「未反映」印の更新に使う。operator は渡さない（挙動不変）。
  var deps = { mount: null, getIdToken: null, apiBase: '', onAfterSave: null, onDraftChange: null };

  // ── モジュール内の状態（operator.html のグローバル S とは別物）──────────
  function freshState_() {
    return {
      idToken:      null,
      today:        null,
      viewDate:     null,
      real:         null,     // getOperatorBoard の生データ
      candidates:   null,     // getOperatorCandidates（処理済み）
      geo:          null,
      model:        null,     // boardFromReal_ で組んだ描画用モデル
      boardFetchedAt: null,
      editDriver:   null,
      draft:        null,
      baseline:     null,
      poolCleaner:  '__all__',
      carry:        {},
      moveOrigin:   {},
      undoKey:      null,
      undoTimer:    null,
      saving:       false,
      _savingOrder: false,
      draftDrivers: {},
      driverBaseline: {},
      carryBaseline:  {},
      draftNotes:     {},   // { [vehicleId]: text } 車ごとの指示メモの下書き（反映で保存）
      notesBaseline:  {},   // { [vehicleId]: text } 保存済みの指示メモ
      driverWarnings: [],
      vehicleOps:   [],
      openCars:     {},         // { [vehicleId]: true } 開いている車（折りたたみ。60秒更新でも保つ）
      serverBuild:  '',
      lane:         'vehicles'  // モジュールは②（車レーン）専用。draft-bar の表示判定に使う。
    };
  }
  var S = freshState_();

  var VEHICLE_NOTES_MAX = 500;   // 車ごとの指示メモの上限文字数（GAS 側 VEHICLE_NOTES_MAX_ と合わせる）

  // ── API 層（idToken を毎回付けて POST。Mock は使わない＝常に本番経路）──
  //   差し替えは __test.setApi()（Node テスト）。board/operator は deps で idToken・apiBase を渡す。
  var OperatorApi = {
    _call: function (body) {
      var payload = {}; for (var k in body) if (Object.prototype.hasOwnProperty.call(body, k)) payload[k] = body[k];
      payload.idToken = deps.getIdToken ? deps.getIdToken() : null;
      return fetch(deps.apiBase + '?api=1', {
        method:  'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body:    JSON.stringify(payload)
      }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    },
    getBoard:          function (date) { return this._call({ action: 'getOperatorBoard', date: date }); },
    getCandidates:     function ()     { return this._call({ action: 'getOperatorCandidates' }).catch(function () { return { ok: false }; }); },
    getPropertyGeo:    function (date) { return this._call({ action: 'getPropertyGeo', date: date, today: 1 }).catch(function () { return { ok: false, props: [] }; }); },
    saveTaskLink:      function (date, crew, route, movements, expectedUpdatedAt) { return this._call({ action: 'saveTaskLink', date: date, crew: crew, route: route, movements: movements, expectedUpdatedAt: expectedUpdatedAt }); },
    orderLinenTask:    function (date, propertyCode, assignedDriver) { return this._call({ action: 'orderLinenTask', date: date, propertyCode: propertyCode, assignedDriver: assignedDriver }); },
    completeLinenTask: function (date, propertyCode) { return this._call({ action: 'completeLinenTask', date: date, propertyCode: propertyCode }); },
    saveTransportLeg:  function (date, legs, knownUpdatedAt) { return this._call({ action: 'saveTransportLeg', date: date, legs: legs, knownUpdatedAt: knownUpdatedAt }); },
    saveOperatorBatch: function (date, payload, tokens, updatedBy) { return this._call({ action: 'saveOperatorBatch', date: date, payload: payload, tokens: tokens, updatedBy: updatedBy }); },
    getTimelineInit:   function (date, assignments) { return this._call({ action: 'getOperatorTimelineInit', date: date, assignments: assignments }); },
    getAddCandidates:  function (date, vehicleId, assignments) { return this._call({ action: 'getOperatorAddCandidates', date: date, vehicleId: vehicleId, assignments: assignments }); },
    saveVehicleOrder:  function (order) { return this._call({ action: 'saveVehicleOrder', order: order }); }
  };

  // 反映（保存）後の読み直し。operator は onAfterSave に自分の load() を渡す（画面全体を更新）。
  // board など onAfterSave 未指定のときは、このモジュールが自分でボードを読み直す。必ず Promise を返す。
  function reloadAfterSave_(silent) {
    if (typeof deps.onAfterSave === 'function') { return Promise.resolve(deps.onAfterSave(silent)); }
    return publicLoad(S.viewDate);
  }

  // ── stage2 から引き継いだ純関数（実装不変）─────────────────────────────

  // 移動タスクのカード文（2行表示の本文：上＝出発地 → 下＝到着先、待ちは注記を付ける）。
  function legCardText_(cleaner, fromPlace, toPlace, dependsOn) {
    var base = (cleaner || '') + '：' + (fromPlace || '') + ' → ' + (toPlace || '');
    return dependsOn ? (base + '（清掃が終わりしだい出発）') : base;
  }

  var CLEANER_COLORS = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#db2777', '#0891b2', '#ca8a04', '#dc2626'];
  function cleanerColorIndex_(name) {
    name = String(name == null ? '' : name).trim();
    if (!name) return -1;
    var h = 0;
    for (var i = 0; i < name.length; i++) { h = (h * 31 + name.charCodeAt(i)) >>> 0; }
    return h % CLEANER_COLORS.length;
  }
  function cleanerColor_(name) {
    var i = cleanerColorIndex_(name);
    return i < 0 ? '' : CLEANER_COLORS[i];
  }

  function driverChoices_(driverCandidates, currentDriver) {
    var cur = String(currentDriver == null ? '' : currentDriver).trim();
    var seen = {}, out = [];
    function add(name) {
      var n = String(name == null ? '' : name).trim();
      if (!n || seen[n]) return;
      seen[n] = true; out.push({ name: n, current: n === cur });
    }
    if (cur) add(cur);
    (driverCandidates || []).forEach(add);
    return out;
  }

  function vehicleOrderIds_(timeline) {
    return (timeline || []).map(function (c) { return String(c && c.vehicleId || '').trim(); }).filter(Boolean);
  }

  function anchorAfterItem_(prev, sub) {
    if (!prev) return { type: 'head', ref: '', sub: sub || 1 };
    return { type: prev.kind, ref: prev.ref, sub: sub || 1 };
  }
  function chainAnchors_(items) {
    var prev = null;
    return (items || []).map(function (it) {
      var a = anchorAfterItem_(prev);
      prev = it;
      return { key: it.key, kind: it.kind, ref: it.ref, anchor: a };
    });
  }
  function applyRowAnchor_(row, anchor, owner, ownerField, seq) {
    var c = {}; for (var k in row) if (Object.prototype.hasOwnProperty.call(row, k)) c[k] = row[k];
    c.anchorType = anchor.type; c.anchorRef = anchor.ref; c.anchorSub = anchor.sub; c.source = 'manual';
    if (owner != null && owner !== '') c[ownerField] = owner;
    if (seq != null) c.seq = seq;
    return c;
  }
  function buildBatchPayload_(draft, baseline, real, driverChanges) {
    draft = draft || { columns: {}, items: {}, order: [] };
    real = real || {};
    var driverOfCol = {};
    (real.vehicles || []).forEach(function (v) {
      var id = String(v.vehicleId || '').trim();
      if (id && driverOfCol[id] == null) driverOfCol[id] = String(v.driver || '').trim();
    });
    (driverChanges || []).forEach(function (dc) {
      var id = String(dc && dc.vehicleId || '').trim();
      if (id && Object.prototype.hasOwnProperty.call(dc, 'driver')) driverOfCol[id] = String(dc.driver || '').trim();
    });
    var anchorByKey = {}, ownerByKey = {}, legSeqByKey = {};
    (draft.order || []).forEach(function (vid) {
      var drv = driverOfCol[vid] != null ? driverOfCol[vid] : '';
      var items = (draft.columns[vid] || []).map(function (k) { return draft.items[k]; }).filter(Boolean);
      var legN = 0;
      chainAnchors_(items).forEach(function (e) {
        anchorByKey[e.key] = e.anchor;
        ownerByKey[e.key] = (e.kind === 'leg') ? drv : (drv || vid);
        if (e.kind === 'leg') legSeqByKey[e.key] = ++legN;
      });
    });
    var baseKeys = {};
    Object.keys((baseline || {}).columns || {}).forEach(function (vid) {
      (baseline.columns[vid] || []).forEach(function (k) { baseKeys[k] = true; });
    });
    var movements = [];
    (real.movements || []).forEach(function (m) {
      var key = 'move:' + String(m.moveId == null ? '' : m.moveId).trim();
      if (anchorByKey[key]) movements.push(applyRowAnchor_(m, anchorByKey[key], ownerByKey[key], 'vehicleOrDriver', null));
      else if (baseKeys[key]) return;
      else movements.push(m);
    });
    var legs = [];
    (real.legs || []).forEach(function (l) {
      var key = 'leg:' + String(l.legId == null ? '' : l.legId).trim();
      if (anchorByKey[key]) legs.push(applyRowAnchor_(l, anchorByKey[key], ownerByKey[key], 'driver', legSeqByKey[key]));
      else if (baseKeys[key]) return;
      else legs.push(l);
    });
    Object.keys(draft.items).forEach(function (key) {
      if (key.indexOf('cand:') !== 0 || !anchorByKey[key]) return;
      var it = draft.items[key], a = anchorByKey[key];
      legs.push({ legId: '', cleaner: it.cleaner || '', fromPlace: it.fromPlace || '', toPlace: it.toPlace || '',
        driver: ownerByKey[key] || '', seq: legSeqByKey[key] || 0, status: '', memo: '',
        dependsOn: it.waiting ? 'auto' : '', source: 'manual',
        anchorType: a.type, anchorRef: a.ref, anchorSub: a.sub });
    });
    var payload = { taskLink: { crew: real.crew || [], route: real.route || [], movements: movements }, legs: legs };
    if (driverChanges && driverChanges.length) payload.driverChanges = driverChanges;
    return payload;
  }

  // ── ②本体（operator.html から移設・実装不変。S は上のモジュール内 S）────

  function kindUsesProp_(kind) { return NO_PROP_KINDS.indexOf(String(kind == null ? '' : kind).trim()) < 0; }

  function statusMeta(id) {
    id = String(id == null ? '' : id).trim();
    for (var i = 0; i < STOP_STATUS.length; i++) if (STOP_STATUS[i].id === id) return STOP_STATUS[i];
    return STOP_STATUS[0];
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toast(msg, kind) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.toggle('err', kind === 'error');
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, kind === 'error' ? 2600 : 1800);
  }

  function captureServerBuild_(res) {
    if (res && res.serverBuild) { S.serverBuild = res.serverBuild; renderServerBuild_(); }
    return res;
  }

  // ドライバーのいる車に、物件へ向かう移動（人を運ぶレッグ＝ToPlace あり）が1件も無いとき警告。
  // リネン搬入などの用事（移動タスク）だけでは消さない（レッグの有無だけで判定）。
  // 下書き（S.draft）があればそれを、無ければ権威モデル（col.items）を見る。
  function firstStopWarnings_() {
    var out = [];
    var cols = (S.model && S.model.timeline) || [];
    cols.forEach(function (col) {
      var vid = col.vehicleId;
      var drv = (effectiveDriverOf_(vid) || col.driver || '').trim();
      if (!drv) return; // ドライバーのいない車は対象外
      var hasLeg;
      if (S.draft && S.draft.columns && S.draft.columns[vid]) {
        var items = S.draft.items || {};
        hasLeg = S.draft.columns[vid].some(function (k) {
          var it = items[k];
          return it && it.kind === 'leg' && String(it.toPlace || '').trim();
        });
      } else {
        hasLeg = (col.items || []).some(function (it) {
          return it && it.kind === 'leg' && String(it.toPlace || '').trim();
        });
      }
      if (!hasLeg) {
        var nm = String(col.vehicleName || vid || '車').trim();
        out.push('🚗 ' + nm + '：最初の行き先（物件へ向かう移動）が未設定です（「＋清掃員」で乗せる人を選ぶと入ります）');
      }
    });
    return out;
  }

  function renderDriverWarnings_() {
    var el = $('driver-warn');
    if (!el) return;
    var ws = (S.driverWarnings || []).map(formatDriverWarning_).filter(Boolean);
    ws = ws.concat(firstStopWarnings_());
    if (!ws.length) { el.hidden = true; el.innerHTML = ''; return; }
    el.innerHTML = '<div class="driver-warn-title">⚠ 確認してください（自動では直しません）</div>' +
      ws.map(function (t) { return '<div class="driver-warn-row">' + esc(t) + '</div>'; }).join('');
    el.hidden = false;
  }

  function renderServerBuild_() {
    var el = $('server-build');
    if (!el) return;
    var search = (typeof window !== 'undefined' && window.location && window.location.search) || '';
    if (!isDebug_(search) || !S.serverBuild) { el.hidden = true; el.textContent = ''; return; }
    el.textContent = 'build: ' + S.serverBuild;
    el.hidden = false;
  }

  function buildDerivedCandidates_(real) {
    real = real || {};
    function uniq(arr) {
      var seen = {}, out = [];
      (arr || []).forEach(function (n) {
        n = String(n == null ? '' : n).trim();
        if (n && !seen[n]) { seen[n] = true; out.push(n); }
      });
      return out;
    }
    var drivers = uniq((real.vehicles || []).map(function (v) { return v.driver; }));
    var cleaners = uniq(
      (real.crew || []).map(function (c) { return c.cleaner; })
        .concat((real.route || []).map(function (s) { return s.cleaner; }))
    );
    return {
      driverCandidates:   drivers,
      helperCandidates:   cleaners,                       // CanCleanHelp が分からないので清掃員で代用
      operatorCandidates: uniq(drivers.concat(cleaners))  // CanOperate が分からないので暫定
    };
  }

  function candidatesFromApi_(res) {
    if (!res || res.ok !== true) return null;
    // 契約（docs/reports/2026-12-08-driver-api-contract.md §3）：
    //   { ok:true, candidates:[{name, canDrive, canCleanHelp, canOperate}] }（Active=FALSE はサーバで除外済み）
    if (Array.isArray(res.candidates)) {
      var cd = [], ch = [], co = [];
      res.candidates.forEach(function (s) {
        var n = String(s && s.name || '').trim();
        if (!n) return;
        if (s.canDrive)     cd.push(n);
        if (s.canCleanHelp) ch.push(n);
        if (s.canOperate)   co.push(n);
      });
      return { driverCandidates: cd, helperCandidates: ch, operatorCandidates: co };
    }
    if (Array.isArray(res.staff)) {
      var d = [], h = [], o = [];
      res.staff.forEach(function (s) {
        var n = String(s && s.name || '').trim();
        if (!n) return;
        if (s.canDrive)     d.push(n);
        if (s.canCleanHelp) h.push(n);
        if (s.canOperate)   o.push(n);
      });
      return { driverCandidates: d, helperCandidates: h, operatorCandidates: o };
    }
    if (Array.isArray(res.drivers) || Array.isArray(res.operators)) {
      return {
        driverCandidates:   res.drivers   || [],
        helperCandidates:   res.helpers   || [],
        operatorCandidates: res.operators || []
      };
    }
    return null;
  }

  function deriveAttention_(real) {
    real = real || {};
    var items = [];

    // 未割当の停車（担当なし）
    (real.route || []).forEach(function (s) {
      if (!String(s.cleaner || '').trim()) {
        var pn = String(s.propertyName || '').trim();
        items.push({ id: 'unassigned:' + (s.vehicleId || '') + ':' + s.stopSeq + ':' + pn,
          icon: '❓', text: '未割当：物件〔' + (pn || '—') + '〕', minutes: null });
      }
    });

    // リネン搬入が指示済みのまま（未完了）
    (real.linenTasks || []).forEach(function (t) {
      if (String(t.status || '').trim() === LINEN_ORDERED) {
        items.push({ id: 'linen:' + t.propertyCode, icon: '🧺',
          text: 'リネン搬入 指示済み：物件〔' + t.propertyCode + '〕', minutes: null });
      }
    });
    return items;
  }

  function boardFromReal_(real, candidates) {
    real = real || {};
    candidates = candidates || buildDerivedCandidates_(real);

    var loadBy = real.loadByVehicle || {};
    var vehicles = (real.vehicles || []).map(function (v) {
      var vid = String(v.vehicleId || '').trim();
      var slot = String(v.slot || '').trim();
      var stops = (real.route || [])
        .filter(function (s) { return String(s.vehicleId || '').trim() === vid && String(s.slot || '').trim() === slot; })
        .sort(function (a, b) { return (a.stopSeq || 0) - (b.stopSeq || 0); })
        .map(function (s) {
          return {
            propName:   String(s.propertyName || '').trim(),
            cleaner:    String(s.cleaner || '').trim(),
            status:     String(s.status || '').trim(),
            memo:       String(s.memo || '').trim(),
            linen:      s.isLinenCutoff === true,
            manual:     s.manualOverride === true,
            unassigned: !String(s.cleaner || '').trim(),
            _ref:       { vehicleId: vid, slot: slot, stopSeq: s.stopSeq }
          };
        });
      var load = (loadBy[vid] || loadBy[v.driver] || []).map(function (x) { return String(x.propertyCode || '').trim(); })
        .filter(function (x) { return !!x; });
      return { id: vid + '' + slot, name: vid, slot: slot, driver: String(v.driver || '').trim(),
        stops: stops, load: load };
    });

    var movements = (real.movements || []).map(function (m, i) {
      return {
        index:           i,
        vehicleOrDriver: String(m.vehicleOrDriver || '').trim(),
        kind:            String(m.kind || '').trim(),
        propCode:        String(m.propertyCode || '').trim(),
        status:          String(m.status || '').trim(),
        memo:            String(m.memo || '').trim()
      };
    });

    var ops = (candidates.operatorCandidates || []).slice();

    // 2026-12-09 追加（契約 §1）：清掃員の割り当て・候補・レッグ。既存フィールドは不変。
    var cleanerCandidates = (real.cleanerCandidates || []).map(function (c) {
      return {
        name:      String(c && c.name != null ? c.name : '').trim(),
        canReport: c && c.canReport === true,
        active:    c ? (c.active !== false) : true,      // 無指定は有効扱い
        canClean:  c ? (c.canClean !== false) : true
      };
    }).filter(function (c) { return c.name; });

    // 選べる車の一覧（Vehicles の Active=TRUE・SortOrder 順。契約 2026-12-10-operator-vehicle-pick）。
    var vehicleMaster = normalizeVehicleMaster_(real.vehicleMaster);

    return {
      date:               real.date || '',
      updatedAt:          real.updatedAt || '',
      operatorCandidates: ops,
      driverCandidates:   candidates.driverCandidates || [],
      helperCandidates:   candidates.helperCandidates || [],
      attention:          deriveAttention_(real),
      vehicles:           vehicles,
      movements:          movements,
      linenTasks:         (real.linenTasks || []).slice(),
      // 当日用（O1〜O4）
      assignments:          normalizeAssignments_(real.assignments),
      assignmentsUpdatedAt: real.assignmentsUpdatedAt || '',
      cleanerLanes:         buildCleanerLanes_(real.assignments),
      cleanerCandidates:    cleanerCandidates,
      legs:                 normalizeLegs_(real.legs),
      legLanes:             buildLegLanes_(real.legs),
      legsUpdatedAt:        real.legsUpdatedAt || '',
      // 車ごとの縦タイムライン（GAS の timeline を使う。無い古い GAS は手元で併合してフォールバック）。
      // そのうえで台帳（Active の車）を全部、最初から列に並べる（移動が無い車も空の列で出す）。
      timeline:             mergeActiveVehicles_(
                              normalizeTimeline_(
                                (real.timeline && real.timeline.length) ? real.timeline : buildVehicleTimeline_(real)),
                              vehicleMaster),
      // 選べる車の一覧（契約 2026-12-10-operator-vehicle-pick）。無い古い GAS は空。
      vehicleMaster:        vehicleMaster,
      // 清掃員の進捗（物件名→{status,startedAt,finishedAt,updatedAt}）。無ければ空（切れ目D・GAS 契約）。
      progress:             (real.progress && typeof real.progress === 'object') ? real.progress : {}
    };
  }

  function applyStopEdit_(route, ref, status, memo) {
    return (route || []).map(function (s) {
      if (String(s.vehicleId || '').trim() === String(ref.vehicleId).trim() &&
          String(s.slot || '').trim() === String(ref.slot).trim() &&
          Number(s.stopSeq) === Number(ref.stopSeq)) {
        var copy = {};
        for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) copy[k] = s[k];
        copy.status = String(status == null ? '' : status).trim();
        copy.memo = String(memo == null ? '' : memo);
        copy.manualOverride = true;   // 人が直した印
        return copy;
      }
      return s;
    });
  }

  function reorderStops_(route, ref, dir) {
    route = route || [];
    var vid = String(ref.vehicleId == null ? '' : ref.vehicleId).trim();
    var slot = String(ref.slot == null ? '' : ref.slot).trim();
    var seq = Number(ref.stopSeq);
    // 同じ vehicle+slot の停車を stopSeq 昇順で（route 内の位置を覚えながら）集める
    var group = [];
    route.forEach(function (s, i) {
      if (String(s.vehicleId || '').trim() === vid && String(s.slot || '').trim() === slot) {
        group.push({ i: i, seq: Number(s.stopSeq) || 0 });
      }
    });
    group.sort(function (a, b) { return a.seq - b.seq; });
    var pos = -1;
    for (var k = 0; k < group.length; k++) {
      if (Number(route[group[k].i].stopSeq) === seq) { pos = k; break; }
    }
    if (pos < 0) return route;
    var other = (dir === 'up') ? pos - 1 : pos + 1;
    if (other < 0 || other >= group.length) return route;   // 端：動かせない
    var iA = group[pos].i, iB = group[other].i;
    var seqA = Number(route[iA].stopSeq) || 0;
    var seqB = Number(route[iB].stopSeq) || 0;
    return route.map(function (s, i) {
      if (i !== iA && i !== iB) return s;
      var copy = {};
      for (var key in s) if (Object.prototype.hasOwnProperty.call(s, key)) copy[key] = s[key];
      copy.stopSeq = (i === iA) ? seqB : seqA;
      copy.manualOverride = true;
      return copy;
    });
  }

  function upsertMovement_(movements, mv) {
    var out = (movements || []).map(function (m) {
      var copy = {};
      for (var k in m) if (Object.prototype.hasOwnProperty.call(m, k)) copy[k] = m[k];
      return copy;
    });
    var row = {
      vehicleOrDriver: String(mv.vehicleOrDriver == null ? '' : mv.vehicleOrDriver).trim(),
      kind:            String(mv.kind == null ? '' : mv.kind).trim(),
      propertyCode:    String(mv.propCode == null ? '' : mv.propCode).trim(),
      status:          String(mv.status == null ? '' : mv.status).trim(),
      memo:            String(mv.memo == null ? '' : mv.memo)
    };
    // 物件を持たない動き（駐車対応）は、誤って物件コードが入っていても必ず空にする。
    if (!kindUsesProp_(row.kind)) row.propertyCode = '';
    if (typeof mv.index === 'number' && mv.index >= 0 && mv.index < out.length) {
      var ex = out[mv.index];
      row.orderedBy = ex.orderedBy; row.orderedAt = ex.orderedAt; row.doneAt = ex.doneAt;
      // タイムラインの位置（アンカー）・識別子・source は編集で失わないよう引き継ぐ。
      row.moveId = ex.moveId;
      row.anchorType = ex.anchorType; row.anchorRef = ex.anchorRef; row.anchorSub = ex.anchorSub;
      row.source = ex.source != null ? ex.source : 'manual';
      row.returnReason = ex.returnReason;   // 倉庫に戻るの理由は編集で失わない
      out[mv.index] = row;
    } else {
      out.push(row);
    }
    return out;
  }

  function findGeoProp_(geoList, propName, propCode) {
    if (!geoList || !geoList.length) return null;
    var name = String(propName || '').trim();
    var code = String(propCode || '').trim();
    var key = name || code;
    if (!key) return null;
    var i;
    for (i = 0; i < geoList.length; i++) if (String(geoList[i].name || '').trim() === key) return geoList[i];
    for (i = 0; i < geoList.length; i++) {
      var gn = String(geoList[i].name || '').trim();
      if (gn && (gn.indexOf(key) >= 0 || key.indexOf(gn) >= 0)) return geoList[i];
    }
    return null;
  }

  function normalizeAssignments_(assignments) {
    return (assignments || []).map(function (a) {
      return {
        propertyName: String(a && a.propertyName != null ? a.propertyName : '').trim(),
        uid:          String(a && a.uid != null ? a.uid : '').trim(),
        staff:        String(a && a.staff != null ? a.staff : '').trim(),
        order:        Number(a && a.order) || 0,
        // 表示専用：同日イン（getOperatorBoard が返す）。担当変更・並べ替えでも落とさない。
        // 保存（saveAssignments の rows）には送らない＝送信直前で外す（operator.html saveAssignmentsRows）。
        sameDayIn:    !!(a && a.sameDayIn)
      };
    }).filter(function (a) { return a.propertyName || a.uid; });
  }

  function buildCleanerLanes_(assignments) {
    var rows = normalizeAssignments_(assignments);
    var map = {}, order = [];
    rows.forEach(function (a) {
      var key = a.staff || '';
      if (!map[key]) { map[key] = []; order.push(key); }
      map[key].push(a);
    });
    order.sort(function (x, y) {                    // 未割当（''）は最後へ
      if ((x === '') !== (y === '')) return x === '' ? 1 : -1;
      return 0;
    });
    return order.map(function (key) {
      return { staff: key, items: map[key].slice().sort(function (a, b) { return a.order - b.order; }) };
    });
  }

  function normalizeLegs_(legs) {
    return (legs || []).map(function (l) {
      return {
        legId:     String(l && l.legId != null ? l.legId : '').trim(),
        cleaner:   String(l && l.cleaner != null ? l.cleaner : '').trim(),
        fromPlace: String(l && l.fromPlace != null ? l.fromPlace : '').trim(),
        toPlace:   String(l && l.toPlace != null ? l.toPlace : '').trim(),
        driver:    String(l && l.driver != null ? l.driver : '').trim(),
        seq:       Number(l && l.seq) || 0,
        status:    String(l && l.status != null ? l.status : '').trim(),
        memo:      String(l && l.memo != null ? l.memo : '').trim(),
        dependsOn: String(l && l.dependsOn != null ? l.dependsOn : '').trim(),
        source:    String(l && l.source != null ? l.source : '').trim()
      };
    });
  }

  function buildLegLanes_(legs) {
    var rows = normalizeLegs_(legs);
    var map = {}, order = [];
    rows.forEach(function (l) {
      var key = l.cleaner || '';
      if (!map[key]) { map[key] = []; order.push(key); }
      map[key].push(l);
    });
    return order.map(function (key) {
      return { cleaner: key, items: map[key].slice().sort(function (a, b) { return a.seq - b.seq; }) };
    });
  }

  function applyLegDriver_(legs, legId, driver) {
    var id = String(legId == null ? '' : legId).trim();
    return normalizeLegs_(legs).map(function (l) {
      if (l.legId !== id) return l;
      var copy = {}; for (var k in l) if (Object.prototype.hasOwnProperty.call(l, k)) copy[k] = l[k];
      copy.driver = String(driver == null ? '' : driver).trim();
      return copy;
    });
  }

  function classifyMovementKind_(kind) {
    kind = String(kind == null ? '' : kind).trim();
    if (kind === 'リネン積込') return { taskType: '搬入', preface: '倉庫でリネンを取る' };
    if (kind === 'リネン搬入') return { taskType: '搬入', preface: '' };
    if (kind === 'チェック')   return { taskType: '移動', preface: 'チェック' };
    if (kind === '近くで待機') return { taskType: '移動', preface: '待機' };
    if (kind === '倉庫に戻る') return { taskType: '移動', preface: 'ごみ下ろし' };
    if (kind === 'ゴミ回収')   return { taskType: '移動', preface: 'ごみ下ろし' };
    if (kind === '移動')       return { taskType: '移動', preface: '' };
    return { taskType: 'その他', preface: '' };   // 保留8種など（§5-6：追加の選択肢は2つのまま）
  }

  function stopCardText_(propertyName) { return '「' + (propertyName || '') + '」へ送る'; }

  function movementCardText_(kind, propCode, memo) {
    var p = '「' + (propCode || '') + '」';
    kind = String(kind == null ? '' : kind).trim();
    if (kind === 'リネン搬入') return p + 'へリネンを搬入';
    if (kind === 'リネン積込') return '倉庫でリネンを積む（' + p + 'ぶん）';
    if (kind === 'チェック')   return p + 'をチェック';
    if (kind === '近くで待機') return p + 'の近くで待機';
    if (kind === '倉庫に戻る') return '倉庫へ戻る（荷下ろし）';
    if (kind === 'ゴミ回収')   return propCode ? (p + 'でゴミ回収') : 'ゴミ回収';
    if (kind === '移動')       return propCode ? (p + 'へ移動') : '移動';
    return (memo && String(memo).trim()) ? String(memo).trim() : (kind || '動き');
  }

  function taskTypeClass_(it) {
    it = it || {};
    if (it.kind === 'leg') return 'type-move';                 // 清掃員の移動＝移動
    var mk = String(it.moveKind == null ? '' : it.moveKind).trim();
    if (mk === '倉庫に戻る') return 'type-return';
    if (it.taskType === '搬入' || mk === 'リネン搬入' || mk === 'リネン積込') return 'type-linen';
    if (it.taskType === '移動' || mk === '移動') return 'type-move';
    return '';
  }

  function shortPropName_(name) {
    var orig = String(name == null ? '' : name);
    var s = orig
      .replace(/【[^】]*】/g, '')            // 【…】
      .replace(/[(（][^)）]*[)）]/g, '')      // (…) （…）
      .replace(/Max\s*\d+/gi, '')            // Max6 など
      .replace(/\s+/g, ' ')
      .trim();
    return s || orig.trim();                 // 削りすぎて空になったら元名を返す
  }

  // ── ③ 全体予定（読み取り専用）─────────────────────────────────────────
  // 清掃員を列に並べ、各清掃員の清掃先を順番（Assignments.Order）に縦へ並べる。
  // 清掃先の間の移動（TransportLeg）を、担当ドライバーの色・出発順の番号つきで示す。
  // MovementTask（倉庫に戻る・リネン搬入）は③には出さない（②で見る）。
  // 「段（tier）の決定」は純関数 buildOverviewModel_ / assignTiers_ にして Node でテストする。

  // ドライバーの線の色。清掃員と同名でも色が被らないよう palette を半分ずらす。
  function driverColor_(name) {
    var i = cleanerColorIndex_(name);
    if (i < 0) return '';
    return CLEANER_COLORS[(i + Math.floor(CLEANER_COLORS.length / 2)) % CLEANER_COLORS.length];
  }

  // DAG の最長距離で各ノード（stop）の段を決める純関数。
  // 後退辺（循環＝清掃員順とドライバー順が矛盾）は採用せず warnings に返す（線は上向きで描く）。
  function assignTiers_(nodes, edges, idOf) {
    var adj = {};                                   // id -> [{v, e}]
    nodes.forEach(function (n) { adj[idOf(n)] = []; });
    edges.forEach(function (e) {
      var a = idOf(e.from), b = idOf(e.to);
      if (a === b || !adj[a] || !(b in adj)) return;
      adj[a].push({ v: b, e: e });
    });
    var state = {};                                 // undefined=未訪問, 1=訪問中, 2=完了
    var warnings = [], topo = [];
    function dfs(u) {
      state[u] = 1;
      adj[u].forEach(function (lnk) {
        if (state[lnk.v] === 1) { lnk.back = true; warnings.push(lnk.e); }   // 後退辺＝循環
        else if (!state[lnk.v]) dfs(lnk.v);
      });
      state[u] = 2; topo.push(u);
    }
    Object.keys(adj).forEach(function (id) { if (!state[id]) dfs(id); });
    topo.reverse();                                 // 前→後のトポロジ順
    var tier = {};
    Object.keys(adj).forEach(function (id) { tier[id] = 0; });
    topo.forEach(function (u) {
      adj[u].forEach(function (lnk) {
        if (lnk.back) return;                       // 循環辺は使わない
        if (tier[lnk.v] < tier[u] + 1) tier[lnk.v] = tier[u] + 1;
      });
    });
    return { tier: tier, warnings: warnings };
  }

  // ③ の表示モデルを作る純関数。assignments（担当つき）と legs（TransportLeg）から、
  // 列（清掃員）・段（tier）・ドライバーの区間（色・番号）・警告（上向きの辺）を返す。
  function buildOverviewModel_(assignments, legs) {
    var lanes = buildCleanerLanes_(assignments);
    var legRows = normalizeLegs_(legs);

    // 列＝担当がついた清掃員だけ（担当未定は全体予定に出さない）。
    var columns = lanes.filter(function (ln) { return ln.staff; }).map(function (ln, ci) {
      return {
        cleaner: ln.staff, colIndex: ci, color: cleanerColor_(ln.staff),
        stops: ln.items.map(function (a, si) {
          return { propertyName: a.propertyName, uid: a.uid, order: a.order,
                   seqInCleaner: si, cleaner: ln.staff, sameDayIn: a.sameDayIn, tier: si, inLeg: null };
        })
      };
    });

    var keyOf = function (cleaner, prop) { return cleaner + ' ' + prop; };
    var stopMap = {};
    columns.forEach(function (col) {
      col.stops.forEach(function (st) { if (!stopMap[keyOf(col.cleaner, st.propertyName)]) stopMap[keyOf(col.cleaner, st.propertyName)] = st; });
    });

    // leg → その清掃員の着地 stop（toPlace 一致）に対応づける。
    legRows.forEach(function (lg) {
      var st = stopMap[keyOf(lg.cleaner, lg.toPlace)];
      if (st && !st.inLeg) st.inLeg = lg;
    });

    // 段の制約を辺に。
    var nodes = [];
    columns.forEach(function (col) { col.stops.forEach(function (st) { nodes.push(st); }); });
    var idOf = function (st) { return st.cleaner + ' ' + st.propertyName; };
    var edges = [];
    // (1) 清掃員の順番：上から下へ
    columns.forEach(function (col) {
      for (var i = 0; i + 1 < col.stops.length; i++) edges.push({ from: col.stops[i], to: col.stops[i + 1], kind: 'cleaner' });
    });
    // (2) ドライバーの順番：seq 順の着地 stop を下へ。相乗り（連続して同じ from→to）は同じ番号。
    var byDriver = {};
    legRows.forEach(function (lg) { if (lg.driver) (byDriver[lg.driver] = byDriver[lg.driver] || []).push(lg); });
    var driverSegments = [];
    Object.keys(byDriver).forEach(function (drv) {
      var ls = byDriver[drv].slice().sort(function (a, b) { return a.seq - b.seq; });
      var num = 0, prevKey = null, prevStop = null;
      ls.forEach(function (lg) {
        var k = lg.fromPlace + ' ' + lg.toPlace;
        if (k !== prevKey) num++;
        prevKey = k;
        var st = stopMap[keyOf(lg.cleaner, lg.toPlace)];
        driverSegments.push({ driver: drv, color: driverColor_(drv), number: num, stop: st, leg: lg });
        if (prevStop && st && prevStop !== st) edges.push({ from: prevStop, to: st, kind: 'driver' });
        if (st) prevStop = st;
      });
    });

    var tierInfo = assignTiers_(nodes, edges, idOf);
    var maxTier = 0;
    nodes.forEach(function (st) { st.tier = tierInfo.tier[idOf(st)] || 0; if (st.tier > maxTier) maxTier = st.tier; });

    return {
      columns: columns,
      driverSegments: driverSegments.filter(function (s) { return s.stop; }),
      warnings: tierInfo.warnings,
      maxTier: maxTier
    };
  }

  // ③ を描く（読み取り専用）。mount は board.html の #overview。S.model から読む。
  function renderOverview_(mount) {
    if (!mount) return;
    var model = S.model || {};
    var ov = buildOverviewModel_(model.assignments || [], model.legs || []);
    var progress = model.progress || {};
    if (!ov.columns.length) {
      mount.innerHTML = '<div class="lane-empty">担当のついた清掃先がありません（①で担当を決めると全体予定に出ます）</div>';
      return;
    }

    // 清掃の進捗・移動の状態を小さな印に（読み取り専用）。
    function cleanMark(prop) {
      var s = (progress[prop] && progress[prop].status) || '';
      if (s === 'DONE')    return '<span class="ov-mark ov-mark-done" title="清掃完了">✓</span>';
      if (s === 'DOING' || s === 'ALMOST') return '<span class="ov-mark ov-mark-doing" title="清掃中">●</span>';
      if (s === 'ARRIVED') return '<span class="ov-mark ov-mark-arrived" title="到着">▽</span>';
      return '';
    }
    var n = ov.columns.length;
    var names = ov.columns.map(function (col) {
      return '<div class="ov-name" style="color:' + (col.color || 'inherit') + '">' + esc(col.cleaner) + '</div>';
    }).join('');

    // ドライバーの札（⑤加美 など）はセルの中（行き先の上）ではなく、清掃員の列で2つの物件を結ぶ線の
    // 真ん中に置く（描画後に drawOverviewLines_ で絶対配置）。ここではセルには物件だけを描く。
    var cells = '';
    ov.columns.forEach(function (col) {
      col.stops.forEach(function (st) {
        var okey = esc(col.cleaner + '|' + st.propertyName);
        cells += '<div class="ov-cell" style="grid-column:' + (col.colIndex + 1) + ';grid-row:' + (st.tier + 1) + '" data-ov-key="' + okey + '">' +
          '<div class="ov-stop' + (st.sameDayIn ? ' ov-stop-in' : '') + '">' +
            '<span class="ov-stop-name">' + esc(shortPropName_(st.propertyName)) + '</span>' + cleanMark(st.propertyName) +
          '</div>' +
        '</div>';
      });
    });

    var warnNote = ov.warnings.length
      ? '<div class="ov-warn">⚠ 清掃員の順番とドライバーの順番が食い違う区間があります（線が上向き）。</div>' : '';

    mount.innerHTML =
      '<div class="ov-legend">清掃員を列に並べ、清掃先の間の移動を担当ドライバーの色・出発順（①②③）で示します（読み取り専用）。ドライバー名をタップするとその人の移動だけ濃くなります。</div>' +
      warnNote +
      '<div class="ov-wrap"><div class="ov-scroll">' +
        '<div class="ov-names" style="grid-template-columns:repeat(' + n + ',var(--ov-col-w))">' + names + '</div>' +
        '<div class="ov-body">' +
          '<div class="ov-grid" style="grid-template-columns:repeat(' + n + ',var(--ov-col-w));grid-template-rows:repeat(' + (ov.maxTier + 1) + ',auto)">' + cells + '</div>' +
        '</div>' +
      '</div></div>';

    // ドライバーごとの色の線（seq 順に着地 stop をつなぐ）を SVG で重ねる。座標は描画後の実寸から。
    drawOverviewLines_(mount, ov);

    // ドライバー名タップ＝そのドライバーだけ濃く（もう一度で戻す）。
    Array.prototype.forEach.call(mount.querySelectorAll('.ov-leg[data-ov-driver]'), function (el) {
      el.addEventListener('click', function () {
        var d = el.getAttribute('data-ov-driver');
        S.overviewFocusDriver = (S.overviewFocusDriver === d) ? '' : d;
        applyOverviewFocus_(mount);
      });
    });
    applyOverviewFocus_(mount);
  }

  // 全体予定の移動の状態マーク（札の右に小さく）。
  function overviewLegMark_(status) {
    var s = status === '完了' ? '完了' : status;
    if (s === '完了') return '<span class="ov-mark ov-mark-done" title="移動完了">✓</span>';
    if (s === '移動中') return '<span class="ov-mark ov-mark-doing" title="移動中">▶</span>';
    if (s === '到着') return '<span class="ov-mark ov-mark-arrived" title="到着">▽</span>';
    return '';
  }

  function drawOverviewLines_(mount, ov) {
    // 線・札は .ov-grid（セルの offsetParent＝position:relative）に重ねる。
    // こうすると、セルの offsetTop/Left と札・線の座標系がそろう（.ov-body の padding ぶんずれない）。
    var grid = mount.querySelector('.ov-grid');
    if (!grid) return;
    var cellOf = {};
    Array.prototype.forEach.call(mount.querySelectorAll('.ov-cell'), function (c) { cellOf[c.getAttribute('data-ov-key')] = c; });
    function rectOf(st) {
      var c = cellOf[st.cleaner + '|' + st.propertyName];
      if (!c) return null;
      return { left: c.offsetLeft, top: c.offsetTop, w: c.offsetWidth, h: c.offsetHeight,
        cx: c.offsetLeft + c.offsetWidth / 2, cy: c.offsetTop + c.offsetHeight / 2 };
    }
    // 2つの枠を「枠の端から端へ」つなぐ座標。縦に離れていれば下端→上端（または上端→下端）、
    // 同じ行なら左端→右端。枠の中心どうしではなく端どうしを結ぶので、線は枠の中を通らず
    // 枠と枠の間（gap）だけに見える（さらに .ov-svg は枠の後ろに描かれる）。
    function edgePair(ra, rb) {
      if (rb.cy > ra.cy + 1) return { x1: ra.cx, y1: ra.top + ra.h, x2: rb.cx, y2: rb.top };
      if (rb.cy < ra.cy - 1) return { x1: ra.cx, y1: ra.top,        x2: rb.cx, y2: rb.top + rb.h };
      if (rb.cx >= ra.cx)    return { x1: ra.left + ra.w, y1: ra.cy, x2: rb.left,        y2: rb.cy };
      return { x1: ra.left, y1: ra.cy, x2: rb.left + rb.w, y2: rb.cy };
    }
    // 到着先の stop に対応するドライバー区間（出発順の番号・色）。
    function segFor(st) {
      for (var i = 0; i < ov.driverSegments.length; i++) if (ov.driverSegments[i].stop === st) return ov.driverSegments[i];
      return null;
    }
    function line(x1, y1, x2, y2, cls, drv, color) {
      return '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" class="' + cls + '"' +
        (drv ? ' data-ov-driver="' + esc(drv) + '"' : '') + (color ? ' stroke="' + color + '"' : '') + ' />';
    }

    var W = grid.scrollWidth || grid.offsetWidth, H = grid.scrollHeight || grid.offsetHeight;
    var segs = '';
    var labels = [];   // { x, y, drv, dc, num, status }

    function pushLabel(st, x, y) {
      var seg = segFor(st);
      var drv = (st.inLeg && st.inLeg.driver) || (seg && seg.driver) || '';
      labels.push({
        x: x, y: y, drv: drv,
        dc: drv ? driverColor_(drv) : 'var(--muted)',
        num: seg ? circledNum_(seg.number) : '',
        status: st.inLeg && st.inLeg.status
      });
    }

    // 清掃員の列で、2つの物件を結ぶ線。到着先に移動（inLeg）があれば、その区間をドライバーの色にして
    // 線の真ん中にドライバーの札を置く。移動が無い区間は薄い線のまま。
    ov.columns.forEach(function (col) {
      // 倉庫からの最初の移動＝先頭の行き先の上に短い線を引き、その真ん中に札を置く。
      var first = col.stops[0];
      if (first && first.inLeg) {
        var r = rectOf(first);
        if (r) {
          var seg0 = segFor(first);
          var dc0 = (first.inLeg.driver ? driverColor_(first.inLeg.driver) : (seg0 && seg0.color) || '#888');
          // 枠の上の余白（先頭は見出しとの間＝.ov-body の padding-top、以降は行間）に、
          // 短い線とその真ん中の札を置く（枠に重ねない）。grid 座標なので先頭は負の y（グリッドの上）になる。
          var yBot = r.top - 6;                        // 1件目の枠の少し上
          var yTop = r.top - 26;                       // さらに上（余白の中）
          segs += line(r.cx, yTop, r.cx, yBot, 'ov-line-drv', first.inLeg.driver || '', dc0);
          pushLabel(first, r.cx, (yTop + yBot) / 2);
        }
      }
      for (var i = 0; i + 1 < col.stops.length; i++) {
        var ra = rectOf(col.stops[i]), rb = rectOf(col.stops[i + 1]);
        if (!ra || !rb) continue;
        var ep = edgePair(ra, rb);   // 枠の端から端（間の gap だけに線が見える）
        var dest = col.stops[i + 1];
        if (dest.inLeg) {
          var seg = segFor(dest);
          var dc = (dest.inLeg.driver ? driverColor_(dest.inLeg.driver) : (seg && seg.color) || '#888');
          segs += line(ep.x1, ep.y1, ep.x2, ep.y2, 'ov-line-drv', dest.inLeg.driver || '', dc);
          pushLabel(dest, (ep.x1 + ep.x2) / 2, (ep.y1 + ep.y2) / 2);
        } else {
          segs += line(ep.x1, ep.y1, ep.x2, ep.y2, 'ov-line-col', '', '');
        }
      }
    });

    // 車の動き（ドライバーが列をまたいで動く線）は残す。札と重ならないよう破線・細めの補助線にする。
    var byDrv = {};
    ov.driverSegments.forEach(function (sg) { (byDrv[sg.driver] = byDrv[sg.driver] || []).push(sg); });
    Object.keys(byDrv).forEach(function (drv) {
      var list = byDrv[drv];
      for (var i = 0; i + 1 < list.length; i++) {
        var ra = rectOf(list[i].stop), rb = rectOf(list[i + 1].stop);
        if (ra && rb) {
          var ep = edgePair(ra, rb);  // 端から端。途中の物件は .ov-svg が後ろなので枠に隠れる。
          segs += line(ep.x1, ep.y1, ep.x2, ep.y2, 'ov-line-cross', drv, list[i].color || '#888');
        }
      }
    });

    var svg = '<svg class="ov-svg" width="' + W + '" height="' + H + '" style="position:absolute;left:0;top:0;overflow:visible;pointer-events:none">' + segs + '</svg>';
    grid.insertAdjacentHTML('afterbegin', svg);

    // ドライバーの札を線の真ん中に絶対配置で重ねる（線より上・不透明背景で重なりを避ける）。
    var labelHtml = labels.map(function (l) {
      return '<div class="ov-leg ov-leg-mid" data-ov-driver="' + esc(l.drv) + '" style="left:' + l.x + 'px;top:' + l.y +
        'px;border-color:' + l.dc + ';color:' + l.dc + '">' +
        '<span class="ov-leg-num">' + l.num + '</span>' + esc(l.drv || '未定') + ' ' + overviewLegMark_(l.status) + '</div>';
    }).join('');
    grid.insertAdjacentHTML('beforeend', labelHtml);
  }

  function applyOverviewFocus_(mount) {
    var focus = S.overviewFocusDriver || '';
    mount.classList.toggle('ov-has-focus', !!focus);
    Array.prototype.forEach.call(mount.querySelectorAll('[data-ov-driver]'), function (el) {
      var on = !focus || el.getAttribute('data-ov-driver') === focus;
      if (el.tagName.toLowerCase() === 'line') { el.style.opacity = on ? '1' : '0.15'; }
      else { el.classList.toggle('ov-dim', !on); }
    });
  }

  function vehicleLabelParts_(col) {
    col = col || {};
    var id = String(col.vehicleId == null ? '' : col.vehicleId).trim();
    var name = String(col.vehicleName == null ? '' : col.vehicleName).trim();
    if (name && name !== id) return { primary: name, aux: id };
    return { primary: id, aux: '' };
  }

  function isDebug_(search) {
    return /[?&]debug=1(?:&|$)/.test(String(search == null ? '' : search));
  }

  function sameNameSet_(a, b) {
    function norm(arr) {
      var s = {};
      (arr || []).forEach(function (n) { n = String(n == null ? '' : n).trim(); if (n) s[n] = true; });
      return s;
    }
    var sa = norm(a), sb = norm(b);
    var ka = Object.keys(sa), kb = Object.keys(sb);
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) if (!sb[ka[i]]) return false;
    return true;
  }

  function buildDriverChanges_(vids, baseDriver, basePass, draftDriver, draftPass, baseNotes, draftNotes) {
    baseDriver = baseDriver || {}; basePass = basePass || {};
    draftDriver = draftDriver || {}; draftPass = draftPass || {};
    baseNotes = baseNotes || {}; draftNotes = draftNotes || {};
    var seen = {}, out = [];
    (vids || []).forEach(function (vid) {
      vid = String(vid == null ? '' : vid).trim();
      if (!vid || seen[vid]) return;
      seen[vid] = true;
      var entry = { vehicleId: vid }, changed = false;
      if (Object.prototype.hasOwnProperty.call(draftDriver, vid)) {
        var nd = String(draftDriver[vid] == null ? '' : draftDriver[vid]).trim();
        if (nd !== String(baseDriver[vid] == null ? '' : baseDriver[vid]).trim()) { entry.driver = nd; changed = true; }
      }
      if (Object.prototype.hasOwnProperty.call(draftPass, vid)) {
        if (!sameNameSet_(draftPass[vid], basePass[vid])) {
          entry.passengers = (draftPass[vid] || []).map(function (n) { return String(n == null ? '' : n).trim(); }).filter(Boolean);
          changed = true;
        }
      }
      // 指示メモ（改行は保つ・trim しない。前後の空白も本文の一部として扱う）。
      if (Object.prototype.hasOwnProperty.call(draftNotes, vid)) {
        var nn = String(draftNotes[vid] == null ? '' : draftNotes[vid]);
        if (nn !== String(baseNotes[vid] == null ? '' : baseNotes[vid])) { entry.notes = nn; changed = true; }
      }
      if (changed) out.push(entry);
    });
    return out;
  }

  function normalizeVehicleMaster_(list) {
    return (list || []).map(function (v) {
      v = v || {};
      return {
        vehicleId: String(v.vehicleId == null ? '' : v.vehicleId).trim(),
        name:      String(v.name == null ? '' : v.name).trim(),
        type:      String(v.type == null ? '' : v.type).trim().toUpperCase()
      };
    }).filter(function (v) { return v.vehicleId; });
  }

  function swapAdjacent_(arr, idx, dir) {
    var list = (arr || []).slice();
    var j = idx + (dir < 0 ? -1 : 1);
    if (!dir || idx < 0 || idx >= list.length || j < 0 || j >= list.length) return null;
    var tmp = list[idx]; list[idx] = list[j]; list[j] = tmp;
    return list;
  }

  function availableVehiclesToAdd_(vehicleMaster, timeline, vehicleOps) {
    var present = {};   // その日に出ている所有車の vehicleId
    (timeline || []).forEach(function (c) {
      var id = String(c && c.vehicleId || '').trim();
      if (id && id !== 'CARSHARE') present[id] = true;
    });
    (vehicleOps || []).forEach(function (op) {
      var id = String(op && op.vehicleId || '').trim();
      if (!id || id === 'CARSHARE') return;
      if (op.op === 'add') present[id] = true;       // 追加予定の所有車も二重に出さない
      else if (op.op === 'remove') delete present[id]; // 外す予定なら選び直せる
    });
    return normalizeVehicleMaster_(vehicleMaster).filter(function (v) {
      if (v.type === 'CARSHARE' || v.vehicleId === 'CARSHARE') return true;
      return !present[v.vehicleId];
    });
  }

  function normalizeVehicleOp_(op) {
    op = op || {};
    var kind = String(op.op == null ? '' : op.op).trim();
    var vid = String(op.vehicleId == null ? '' : op.vehicleId).trim();
    if ((kind !== 'add' && kind !== 'remove') || !vid) return null;
    var out = { op: kind, vehicleId: vid };
    var label = String(op.carshareLabel == null ? '' : op.carshareLabel).trim();
    if (label) out.carshareLabel = label;
    if (kind === 'add') {
      if (Object.prototype.hasOwnProperty.call(op, 'driver')) {
        var d = String(op.driver == null ? '' : op.driver).trim();
        if (d) out.driver = d;
      }
      if (Array.isArray(op.passengers)) {
        out.passengers = op.passengers.map(function (p) { return String(p == null ? '' : p).trim(); }).filter(Boolean);
      }
    }
    return out;
  }

  function mergeVehicleChanges_(vehicleOps, updateChanges) {
    var ops = [], touched = {};
    (vehicleOps || []).forEach(function (o) {
      var n = normalizeVehicleOp_(o);
      if (!n) return;
      ops.push(n);
      if (n.vehicleId !== 'CARSHARE') touched[n.vehicleId] = true;   // この車は add/remove 側で面倒を見る
    });
    (updateChanges || []).forEach(function (u) {
      var id = String(u && u.vehicleId || '').trim();
      if (id && touched[id]) return;   // 追加予定・外す予定の車は update を送らない
      ops.push(u);
    });
    return ops;
  }

  function formatDriverWarning_(w) {
    w = w || {};
    function names(arr) {
      return (arr || []).map(function (v) { return String(v == null ? '' : v).trim(); }).filter(Boolean).join('・');
    }
    if (w.addSkipped) {
      var label = String(w.carshareLabel == null ? '' : w.carshareLabel).trim();
      return 'すでにある車のため追加しませんでした：' + String(w.vehicle == null ? '' : w.vehicle).trim() +
        (label ? '（' + label + '）' : '');
    }
    if (w.driver != null && String(w.driver).trim()) {
      return '同じ運転者が複数の車に入っています：' + String(w.driver).trim() + '（' + names(w.vehicles) + '）';
    }
    if (w.passenger != null && String(w.passenger).trim()) {
      return '同じ清掃員が複数の車の乗せる人に入っています：' + String(w.passenger).trim() + '（' + names(w.vehicles) + '）';
    }
    return '';
  }

  function vehicleRemoveErrorText_(res, nameOf) {
    res = res || {};
    var vid = String(res.vehicleId == null ? '' : res.vehicleId).trim();
    var nm = (nameOf && nameOf[vid]) || vid || '車';
    var detail = res.detail || {};
    var reason = String(res.reason == null ? '' : res.reason).trim();
    if (reason === 'has_route') {
      var stops = Number(detail.stops) || 0;
      var props = (detail.properties || []).map(function (p) { return String(p == null ? '' : p).trim(); }).filter(Boolean);
      return nm + ' は外せません：清掃員の送り（停車）が ' + stops + ' 件残っています' +
        (props.length ? '（' + props.join('・') + '）' : '') + '。先に送り先を移してください（何も変更していません）';
    }
    return nm + ' は外せませんでした（何も変更していません）';
  }

  function warehouseReturnCardText_(reason, memo) {
    reason = String(reason == null ? '' : reason).trim();
    if (!reason) return '倉庫へ戻る（荷下ろし）';   // 理由なし＝従来表示
    if (reason === 'その他') {
      var m = String(memo == null ? '' : memo).trim();
      return m ? ('倉庫に戻る（その他：' + m + '）') : '倉庫に戻る（その他）';
    }
    return '倉庫に戻る（' + reason + '）';
  }

  function applyWarehouseReturn_(item, reason, memo) {
    reason = String(reason == null ? '' : reason).trim();
    if (!reason) return item;   // 理由なしは従来表示のまま
    var c = {}; for (var k in item) if (Object.prototype.hasOwnProperty.call(item, k)) c[k] = item[k];
    c.returnReason = reason;
    c.returnReasonMemo = (reason === 'その他') ? String(memo == null ? '' : memo).trim() : '';
    c.cardText = warehouseReturnCardText_(reason, memo);
    c.preface = '';   // 理由を主役にするので前置き帯は出さない
    return c;
  }

  function stopToItem_(s) {
    var ref = String(s.vehicleId || '') + '|' + String(s.slot || '') + '|' + String(s.stopSeq);
    return {
      key: 'stop:' + ref, kind: 'stop', ref: ref,
      taskType: '移動', preface: '', cardText: stopCardText_(String(s.propertyName || '').trim()),
      status: String(s.status || '').trim(), propertyName: String(s.propertyName || '').trim(),
      cleaner: String(s.cleaner || '').trim(),
      anchor: { type: 'stop', ref: ref, sub: 0 }, source: '', updatedAt: s.updatedAt || ''
    };
  }

  function moveToItem_(m) {
    var cls = classifyMovementKind_(m.kind);
    var id = String(m.moveId || '').trim();
    var mk = String(m.kind || '').trim();
    var prop = String(m.propertyCode || '').trim();
    // タスクの出発地・到着地（契約 §1）：リネン搬入＝物件へ（倉庫で取る前置き時は倉庫発）、倉庫に戻る＝倉庫着
    var toPlace = (mk === '倉庫に戻る') ? '倉庫' : prop;
    var fromPlace = '';
    var item = {
      key: 'move:' + id, kind: 'move', ref: id, moveKind: mk,
      taskType: cls.taskType, preface: cls.preface,
      cardText: movementCardText_(m.kind, m.propertyCode, m.memo),
      status: String(m.status || '').trim(), propertyName: prop,
      cleaner: '', fromPlace: fromPlace, toPlace: toPlace, waiting: false,
      returnReason: '', returnReasonMemo: '',
      anchor: readAnchor_(m), source: String(m.source || '').trim() || 'auto', updatedAt: m.updatedAt || ''
    };
    // 倉庫に戻る（理由つき）は、分類のあとに cardText/preface を上書き（§2）。本番は GAS が返すが
    // モック／フォールバック併合のためここでも同じ上書きをかける。
    if (String(m.kind || '').trim() === '倉庫に戻る' && String(m.returnReason || '').trim()) {
      item = applyWarehouseReturn_(item, m.returnReason, m.memo);
    }
    return item;
  }

  function legToItem_(l) {
    var id = String(l.legId || '').trim();
    var waiting = !!String(l.dependsOn == null ? '' : l.dependsOn).trim();
    return {
      key: 'leg:' + id, kind: 'leg', ref: id,
      taskType: '移動', preface: waiting ? '待機' : '',
      cardText: legCardText_(l.cleaner, l.fromPlace, l.toPlace, l.dependsOn),
      status: String(l.status || '').trim(), propertyName: String(l.toPlace || '').trim(),
      cleaner: String(l.cleaner || '').trim(),
      fromPlace: String(l.fromPlace || '').trim(), toPlace: String(l.toPlace || '').trim(), waiting: waiting,
      anchor: readAnchor_(l), source: String(l.source || '').trim() || 'auto', updatedAt: l.updatedAt || ''
    };
  }

  function readAnchor_(x) {
    var t = String(x.anchorType == null ? '' : x.anchorType).trim();
    return { type: t, ref: String(x.anchorRef == null ? '' : x.anchorRef).trim(),
             sub: Number(x.anchorSub) || 0 };
  }

  function buildVehicleTimeline_(real) {
    real = real || {};
    var order = [], driverOf = {}, nameOf = {};
    (real.vehicles || []).forEach(function (v) {
      var id = String(v.vehicleId || '').trim();
      if (!id) return;
      var nm = String(v.vehicleName != null ? v.vehicleName : (v.name != null ? v.name : (v.carName != null ? v.carName : ''))).trim();
      if (order.indexOf(id) < 0) { order.push(id); driverOf[id] = String(v.driver || '').trim(); nameOf[id] = nm; }
      else { if (!driverOf[id] && v.driver) driverOf[id] = String(v.driver || '').trim(); if (!nameOf[id] && nm) nameOf[id] = nm; }
    });

    return order.map(function (vid) {
      // spine＝その車の停車（Slot 問わず）を StopSeq 昇順
      var stops = (real.route || [])
        .filter(function (s) { return String(s.vehicleId || '').trim() === vid; })
        .slice().sort(function (a, b) { return (a.stopSeq || 0) - (b.stopSeq || 0); })
        .map(stopToItem_);

      // この車の動き・レッグ（owner で判定：動き＝vehicleOrDriver が vid かドライバー名、レッグ＝driver）
      var driver = driverOf[vid];
      var moves = (real.movements || [])
        .filter(function (m) { var o = String(m.vehicleOrDriver || '').trim(); return o === vid || (driver && o === driver); })
        .map(moveToItem_);
      var legs = (real.legs || [])
        .filter(function (l) { return driver && String(l.driver || '').trim() === driver; })
        .map(legToItem_);

      // 停車は背骨（内部アンカー）として併合に使うが、出力の items は「タスクだけ」にする（契約 §1）。
      var merged = mergeTimelineItems_(stops, moves.concat(legs));
      var items = merged.filter(function (it) { return it.kind !== 'stop'; });
      return { vehicleId: vid, vehicleName: nameOf[vid] || '', driver: driver, items: items };
    });
  }

  function mergeTimelineItems_(spine, floating) {
    // アンカー先キー：'head' / 'stop:<ref>' / 'move:<ref>' / 'leg:<ref>'
    function anchorKeyOf(it) {
      var a = it.anchor || {};
      if (!a.type) return null;                 // 位置不明
      if (a.type === 'head') return 'head';
      return a.type + ':' + a.ref;
    }
    var children = {};   // anchorKey -> [item]（AnchorSub 昇順）
    var leftovers = [];
    floating.forEach(function (it) {
      var k = anchorKeyOf(it);
      if (!k) { leftovers.push(it); return; }
      (children[k] = children[k] || []).push(it);
    });
    Object.keys(children).forEach(function (k) {
      children[k].sort(function (a, b) { return (a.anchor.sub || 0) - (b.anchor.sub || 0); });
    });
    var out = [];
    var placed = {};
    function emitUnder(key) {
      (children[key] || []).forEach(function (it) {
        if (placed[it.key]) return;
        placed[it.key] = true;
        out.push(it);
        emitUnder(it.kind + ':' + it.ref);   // この動き/レッグにさらにぶら下がるもの
      });
    }
    emitUnder('head');
    spine.forEach(function (st) {
      out.push(st);
      emitUnder('stop:' + st.ref);
    });
    // 参照先が見つからなかった子（placed されていない）＋ leftovers は末尾へ
    Object.keys(children).forEach(function (k) {
      if (k === 'head' || k.indexOf('stop:') === 0) return;
      children[k].forEach(function (it) { if (!placed[it.key]) { placed[it.key] = true; out.push(it); } });
    });
    leftovers.forEach(function (it) { if (!placed[it.key]) out.push(it); });
    return out;
  }

  function normalizeTimeline_(timeline) {
    return (timeline || []).map(function (col) {
      // 表示名は GAS の各レーンの name（契約 2026-12-10-operator-vehicle-pick）。
      // 古い GAS／手元併合は vehicleName を使うのでそれも拾う。どちらも無ければ空（見出しは ID に落ちる）。
      return {
        vehicleId:   String(col.vehicleId || '').trim(),
        vehicleName: String(col.vehicleName != null ? col.vehicleName : (col.name != null ? col.name : '')).trim(),
        type:        String(col.type || '').trim(),
        carshareLabel: String(col.carshareLabel || '').trim(),
        driver:      String(col.driver || '').trim(),
        items:     (col.items || []).map(function (it) {
          var a = it.anchor || {};
          return {
            key: String(it.key || ''), kind: String(it.kind || ''), ref: String(it.ref || ''),
            taskType: String(it.taskType || ''), preface: String(it.preface || ''),
            cardText: String(it.cardText || ''), status: String(it.status || '').trim(),
            propertyName: String(it.propertyName || ''), cleaner: String(it.cleaner || ''),
            fromPlace: String(it.fromPlace || ''), toPlace: String(it.toPlace || ''), waiting: it.waiting === true,
            returnReason: String(it.returnReason || ''), returnReasonMemo: String(it.returnReasonMemo || ''),
            source: String(it.source || ''), updatedAt: it.updatedAt || '',
            anchor: { type: String(a.type || ''), ref: String(a.ref || ''), sub: Number(a.sub) || 0 }
          };
        })
      };
    });
  }

  function emptyVehicleColumn_(v) {
    v = v || {};
    return {
      vehicleId:     String(v.vehicleId || '').trim(),
      vehicleName:   String(v.name || '').trim(),
      type:          String(v.type || '').trim(),
      carshareLabel: '',
      driver:        '',
      items:         []
    };
  }

  function mergeActiveVehicles_(timeline, vehicleMaster) {
    timeline = (timeline || []).slice();
    var consumed = [];
    var out = [];
    (vehicleMaster || []).forEach(function (v) {
      var id = String(v && v.vehicleId || '').trim();
      if (!id || id === 'CARSHARE' || String(v.type || '').toUpperCase() === 'CARSHARE') return;  // タイムズ枠は常設しない
      var hit = -1;
      for (var i = 0; i < timeline.length; i++) {
        if (!consumed[i] && String(timeline[i].vehicleId || '').trim() === id) { hit = i; break; }
      }
      if (hit >= 0) { out.push(timeline[hit]); consumed[hit] = true; }
      else out.push(emptyVehicleColumn_(v));
    });
    // 台帳に無いが timeline にある列（保存済みのタイムズ枠・想定外の古い車）は元の順で末尾に残す。
    timeline.forEach(function (c, i) { if (!consumed[i]) out.push(c); });
    return out;
  }

  function canAddTask_(col) {
    // 下書きで選んだドライバーも「決まっている」と扱う（反映の前でも清掃員・移動を足せる）。
    // 下書きがあればそれを優先（未定に戻したら空＝不可）。なければ保存済みの col.driver を見る。
    // 反映のとき、ドライバーの変更と、その車の移動・同乗の清掃員は saveOperatorBatch に一緒に乗る
    // （buildBatchPayload_ が driverChanges を見て、移動・レッグの持ち主＝その運転者にそろえる）。
    var vid = String((col && col.vehicleId) == null ? '' : col.vehicleId).trim();
    var driver;
    if (vid && S.draftDrivers && Object.prototype.hasOwnProperty.call(S.draftDrivers, vid)) {
      driver = String(S.draftDrivers[vid] || '').trim();                    // 下書きが優先
    } else {
      driver = String((col && col.driver) == null ? '' : col.driver).trim(); // 保存済み
    }
    if (driver) return { ok: true, message: '' };
    return { ok: false, message: '先にこの車のドライバーを決めてください' };
  }

  function buildSupplyTaskMovements_(movements, opts, anchor) {
    opts = opts || {}; anchor = anchor || { type: 'head', ref: '', sub: 1 };
    var out = (movements || []).slice();
    var sub = Number(anchor.sub) || 1;
    var owner = String(opts.vehicleOrDriver || '').trim();
    var prop = String(opts.propertyCode || '').trim();
    function row(kind, propCode) {
      out.push({ moveId: '', vehicleOrDriver: owner, kind: kind, propertyCode: propCode,
        status: '', memo: '', source: 'manual',
        anchorType: anchor.type, anchorRef: anchor.ref, anchorSub: sub++ });
    }
    if (opts.linenFromDepot) row('リネン積込', prop);   // 倉庫でリネンを取る（前置き）
    if (opts.prefaceCheck)   row('チェック', prop);
    if (opts.prefaceTrash)   row('ゴミ回収', prop);
    row('リネン搬入', prop);                             // メイン
    return out;
  }

  function buildWarehouseReturnMovements_(movements, opts, anchor) {
    opts = opts || {}; anchor = anchor || { type: 'head', ref: '', sub: 1 };
    var reason = String(opts.returnReason == null ? '' : opts.returnReason).trim();
    var memo = (reason === 'その他') ? String(opts.memo == null ? '' : opts.memo).trim() : '';
    var out = (movements || []).slice();
    out.push({
      moveId: '', vehicleOrDriver: String(opts.vehicleOrDriver || '').trim(),
      kind: '倉庫に戻る', propertyCode: '', status: '', memo: memo,
      returnReason: reason, source: 'manual',
      anchorType: anchor.type, anchorRef: anchor.ref, anchorSub: Number(anchor.sub) || 1
    });
    return out;
  }

  function applyReturnReason_(movements, moveId, reason, memo) {
    var id = String(moveId == null ? '' : moveId).trim();
    reason = String(reason == null ? '' : reason).trim();
    var m2 = (reason === 'その他') ? String(memo == null ? '' : memo).trim() : '';
    return (movements || []).map(function (m) {
      if (String(m.moveId == null ? '' : m.moveId).trim() !== id) return m;
      var c = {}; for (var k in m) if (Object.prototype.hasOwnProperty.call(m, k)) c[k] = m[k];
      c.returnReason = reason; c.memo = m2; c.source = 'manual';
      return c;
    });
  }

  function applyInitAnchors_(rows, initTimeline, kind, idField) {
    var byRef = {};
    (initTimeline || []).forEach(function (col) {
      (col.items || []).forEach(function (it) { if (it.kind === kind && it.ref) byRef[it.ref] = it.anchor || {}; });
    });
    return (rows || []).map(function (r) {
      var id = String(r[idField] == null ? '' : r[idField]).trim();
      var a = byRef[id];
      if (!a || !a.type) return r;
      var c = {}; for (var k in r) if (Object.prototype.hasOwnProperty.call(r, k)) c[k] = r[k];
      c.anchorType = a.type; c.anchorRef = a.ref; c.anchorSub = Number(a.sub) || 0;
      return c;
    });
  }

  function buildDraftFromTimeline_(timeline) {
    var columns = {}, items = {}, order = [];
    (timeline || []).forEach(function (col) {
      var vid = String(col.vehicleId || '').trim();
      if (order.indexOf(vid) < 0) order.push(vid);
      columns[vid] = columns[vid] || [];
      (col.items || []).forEach(function (it) {
        if (it.kind !== 'leg' && it.kind !== 'move') return;
        columns[vid].push(it.key);
        items[it.key] = {
          key: it.key, kind: it.kind, ref: it.ref,
          cleaner: String(it.cleaner || ''), fromPlace: String(it.fromPlace || ''), toPlace: String(it.toPlace || ''),
          cardText: String(it.cardText || ''), status: String(it.status || ''), waiting: it.waiting === true,
          source: String(it.source || ''), owner: vid, isNew: false
        };
      });
    });
    return { order: order, columns: columns, items: items };
  }

  function cloneDraft_(d) {
    return { order: (d.order || []).slice(),
             columns: JSON.parse(JSON.stringify(d.columns || {})),
             items: JSON.parse(JSON.stringify(d.items || {})) };
  }

  function draftOwnerOf_(draft, key) {
    var cols = draft.columns || {};
    var found = '';
    Object.keys(cols).forEach(function (vid) { if (cols[vid].indexOf(key) >= 0) found = vid; });
    return found;
  }

  function draftRemoveKey_(draft, key) {
    Object.keys(draft.columns || {}).forEach(function (vid) {
      var i = draft.columns[vid].indexOf(key);
      if (i >= 0) draft.columns[vid].splice(i, 1);
    });
    return draft;
  }

  function draftPlace_(draft, vid, key, index, item) {
    draft.columns[vid] = draft.columns[vid] || [];
    if (item && !draft.items[key]) draft.items[key] = item;
    draftRemoveKey_(draft, key);
    var col = draft.columns[vid];
    var pos = (index == null || index < 0) ? col.length : Math.max(0, Math.min(index, col.length));
    col.splice(pos, 0, key);
    if (draft.items[key]) draft.items[key].owner = vid;
    return draft;
  }

  function draftReorder_(draft, vid, key, index) {
    if ((draft.columns[vid] || []).indexOf(key) < 0) return draft;
    return draftPlace_(draft, vid, key, index, null);
  }

  function buildMovePool_(real) {
    real = real || {};
    var rows = normalizeAssignments_(real.assignments);
    var legs = normalizeLegs_(real.legs);
    var placed = {};
    legs.forEach(function (l) { placed[l.cleaner + '|' + l.fromPlace + '|' + l.toPlace] = l; });
    var byCleaner = {}, cleanerOrder = [];
    rows.forEach(function (a) {
      if (!a.staff) return;
      if (!byCleaner[a.staff]) { byCleaner[a.staff] = []; cleanerOrder.push(a.staff); }
      byCleaner[a.staff].push(a);
    });
    var pool = [];
    cleanerOrder.forEach(function (cleaner, ci) {
      var lane = byCleaner[cleaner].slice().sort(function (a, b) { return a.order - b.order; });
      var props = [];
      lane.forEach(function (a) { var p = a.propertyName; if (p && (props.length === 0 || props[props.length - 1] !== p)) props.push(p); });
      if (!props.length) return;
      var hops = [{ from: '倉庫', to: props[0] }];                       // 倉庫→最初の物件（必ず出す）
      for (var i = 0; i + 1 < props.length; i++) if (props[i] !== props[i + 1]) hops.push({ from: props[i], to: props[i + 1] });
      hops.forEach(function (h, seq) {
        var l = placed[cleaner + '|' + h.from + '|' + h.to];
        var legId = l ? String(l.legId || '').trim() : '';
        pool.push({
          key: legId ? ('leg:' + legId) : ('cand:' + cleaner + '|' + h.from + '|' + h.to),
          kind: 'leg', ref: legId, isNew: !legId,
          cleaner: cleaner, fromPlace: h.from, toPlace: h.to,
          dependsOn: l ? String(l.dependsOn || '') : '',
          placedDriver: l ? String(l.driver || '').trim() : '',
          cleanerOrder: ci, seq: seq
        });
      });
    });
    return pool;
  }

  function groupCandsByCleaner_(cands) {
    var groups = [], byC = {};
    (cands || []).forEach(function (c) {
      var name = String(c.cleaner || '').trim() || '（不明）';
      if (!byC[name]) { byC[name] = { cleaner: name, order: (c.cleanerOrder == null ? 9999 : c.cleanerOrder), items: [] }; groups.push(byC[name]); }
      byC[name].items.push(c);
    });
    groups.forEach(function (g) { g.items.sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); }); });
    groups.sort(function (a, b) { return a.order - b.order; });
    return groups;
  }

  function interleaveCleanerMoves_(pool, cleaners) {
    var byC = {};
    (cleaners || []).forEach(function (c) { byC[c] = []; });
    (pool || []).forEach(function (c) { if (byC[c.cleaner]) byC[c.cleaner].push(c); });
    Object.keys(byC).forEach(function (c) { byC[c].sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); }); });
    var maxLen = 0;
    (cleaners || []).forEach(function (c) { maxLen = Math.max(maxLen, byC[c].length); });
    var out = [];
    for (var i = 0; i < maxLen; i++) (cleaners || []).forEach(function (c) { if (byC[c][i]) out.push(byC[c][i]); });
    return out;
  }

  function draftDiff_(draft, baseline) {
    var basePos = {}, baseOwner = {};
    Object.keys((baseline || {}).columns || {}).forEach(function (vid) {
      baseline.columns[vid].forEach(function (key, idx) { basePos[key] = idx; baseOwner[key] = vid; });
    });
    var count = 0;
    Object.keys(draft.columns || {}).forEach(function (vid) {
      draft.columns[vid].forEach(function (key, idx) {
        var isNew = !(key in basePos);
        if (isNew || baseOwner[key] !== vid || basePos[key] !== idx) count++;
      });
    });
    return { count: count, dirty: count > 0 };
  }

  function buildCarrierMap_(vehicles) {
    var map = {};
    (vehicles || []).forEach(function (v) {
      var drv = String((v && v.driver) == null ? '' : v.driver).trim();
      if (!drv) return;
      ((v && v.passengers) || []).forEach(function (p) {
        var c = String(p == null ? '' : p).trim();
        if (c && !map[c]) map[c] = drv;   // 先に出た車の担当を優先（同じ清掃員が複数 slot でも1人の担当に寄せる）
      });
    });
    return map;
  }

  function partitionCandsByCarried_(cands, carriedCleaners) {
    var set = {};
    (carriedCleaners || []).forEach(function (c) { set[String(c == null ? '' : c).trim()] = true; });
    var mine = [], others = [];
    (cands || []).forEach(function (c) { if (set[String(c.cleaner == null ? '' : c.cleaner).trim()]) mine.push(c); else others.push(c); });
    return { mine: mine, others: others };
  }

  function draftMoveWithOrigin_(draft, key, toVid, index, item, originStore) {
    var fromVid = draftOwnerOf_(draft, key);
    if (fromVid && fromVid !== toVid && originStore) {
      originStore[key] = { vid: fromVid, index: draft.columns[fromVid].indexOf(key) };
    }
    draftPlace_(draft, toVid, key, index, item || draft.items[key] || null);
    return draft;
  }

  function draftRestoreOrigin_(draft, key, originStore) {
    var o = originStore && originStore[key];
    if (o) { draftPlace_(draft, o.vid, key, o.index, draft.items[key] || null); delete originStore[key]; return true; }
    draftRemoveKey_(draft, key);
    return false;
  }

  function draftChangeSummary_(draft, baseline) {
    var basePos = {}, baseOwner = {}, baseKeys = {};
    Object.keys((baseline || {}).columns || {}).forEach(function (vid) {
      (baseline.columns[vid] || []).forEach(function (k, i) { basePos[k] = i; baseOwner[k] = vid; baseKeys[k] = true; });
    });
    var added = 0, moved = 0, draftKeys = {};
    Object.keys((draft || {}).columns || {}).forEach(function (vid) {
      (draft.columns[vid] || []).forEach(function (k, i) {
        draftKeys[k] = true;
        if (!(k in basePos)) added++;
        else if (baseOwner[k] !== vid || basePos[k] !== i) moved++;
      });
    });
    var removed = 0;
    Object.keys(baseKeys).forEach(function (k) { if (!draftKeys[k]) removed++; });
    return { added: added, moved: moved, removed: removed, total: added + moved + removed };
  }

  function stopRefMap_(b) {
    var map = {};
    (b.vehicles || []).forEach(function (v) {
      (v.stops || []).forEach(function (st) {
        var r = st._ref || {};
        map[String(r.vehicleId) + '|' + String(r.slot) + '|' + String(r.stopSeq)] = { v: v, st: st };
      });
    });
    return map;
  }

  function ensureDraft_(timeline) {
    var base = buildDraftFromTimeline_(timeline);
    S.baseline = base;
    if (!S.draft || !draftDiff_(S.draft, base).dirty) { S.draft = cloneDraft_(base); return; }
    // dirty：列の並びは下書きのまま。items は最新（baseline）を土台に、下書きの新規候補（cand:）だけ残す。
    var items = {}, k;
    for (k in base.items) items[k] = base.items[k];
    S.draft.order = base.order.slice();
    base.order.forEach(function (vid) { if (!S.draft.columns[vid]) S.draft.columns[vid] = []; });
    Object.keys(S.draft.columns).forEach(function (vid) {
      S.draft.columns[vid].forEach(function (key) { if (!items[key] && S.draft.items[key]) items[key] = S.draft.items[key]; });
      // 権威から消えたキー（他者が削除）は下書きからも落とす
      S.draft.columns[vid] = S.draft.columns[vid].filter(function (key) { return !!items[key]; });
    });
    S.draft.items = items;
  }

  function renderTimeline(b) {
    var cols = b.timeline || [];
    var tabs = $('car-tabs'), root = $('timeline');
    tabs.innerHTML = ''; root.innerHTML = '';
    if (!S.openCars) S.openCars = {};
    // 車は縦に積む（1台1行の折りたたみ）。切り替えタブ・「前日から初期値」は出さない。
    // ＋タイムズ：その日だけの車（主にタイムズ枠）を足す。取り消しは追加予定チップ（vehicle-ops-bar）の × で。
    var addBtn = document.createElement('button');
    addBtn.type = 'button'; addBtn.className = 'car-tab tl-add-vehicle-btn';
    addBtn.textContent = '＋タイムズ';
    addBtn.addEventListener('click', openAddVehicleSheet_);
    tabs.appendChild(addBtn);

    if (!cols.length) { root.innerHTML = '<div class="lane-empty">登録済みの車がありません（Vehicles シートの Active を確認してください）</div>'; S.draft = null; return; }
    ensureDraft_(cols);
    if (S.editDriver == null || !cols.some(function (c) { return c.vehicleId === S.editDriver; })) {
      S.editDriver = cols[0].vehicleId;
    }
    // 出発順の番号：上から（SortOrder 昇順の並び）、ドライバーのいる車だけに 1,2,3… を振る。
    // 通知（本体 コード.js）と同じ規則（ドライバーのいる車だけ・並び順どおり）。
    var depNo = 0;
    cols.forEach(function (col) {
      var drv = (effectiveDriverOf_(col.vehicleId) || col.driver || '').trim();
      col._depNo = drv ? (++depNo) : 0;
    });
    var refMap = stopRefMap_(b);
    cols.forEach(function (col, idx) { root.appendChild(renderCarCard_(col, refMap, idx, cols.length)); });
  }

  // その車の移動タスクに入っている清掃員（重複なし）。乗る清掃員の表示に使う（新しい保存データは作らない）。
  function carCleaners_(vid) {
    var keys = (S.draft && S.draft.columns[vid]) || [];
    var seen = {}, out = [];
    keys.forEach(function (k) {
      var it = (S.draft && S.draft.items[k]) || {};
      if (it.kind !== 'leg') return;
      var c = String(it.cleaner == null ? '' : it.cleaner).trim();
      if (c && !seen[c]) { seen[c] = true; out.push(c); }
    });
    return out;
  }

  // 出発番号を丸数字で（1〜9は ①〜⑨、それ以外はそのまま）。
  function circledNum_(n) {
    var map = ['①','②','③','④','⑤','⑥','⑦','⑧','⑨'];
    return (n >= 1 && n <= 9) ? map[n - 1] : String(n);
  }

  function renderVehicleOpsBar_() {
    var bar = $('vehicle-ops-bar');
    if (!bar) return;
    var ops = S.vehicleOps || [];
    if (!ops.length) { bar.hidden = true; bar.innerHTML = ''; return; }
    var nameOf = vehicleNameMap_();
    bar.hidden = false;
    bar.innerHTML = ops.map(function (op, i) {
      var nm = (op.vehicleId === 'CARSHARE')
        ? ('タイムズ' + (op.carshareLabel ? '（' + op.carshareLabel + '）' : ''))
        : (nameOf[op.vehicleId] || op.vehicleId);
      var verb = op.op === 'add' ? '追加' : '外す';
      return '<span class="veh-op-chip veh-op-' + op.op + '">' + (op.op === 'add' ? '＋' : '−') + ' ' +
        esc(nm) + ' を' + verb + '予定' +
        '<button type="button" class="veh-op-cancel" data-op-index="' + i + '" aria-label="取り消す">×</button></span>';
    }).join('');
    Array.prototype.forEach.call(bar.querySelectorAll('.veh-op-cancel'), function (btn) {
      btn.addEventListener('click', function () { removeVehicleOp_(Number(btn.getAttribute('data-op-index'))); });
    });
  }

  function openAddVehicleSheet_() {
    var master = (S.model && S.model.vehicleMaster) || [];
    if (!master.length) { toast('登録済みの車がありません（Vehicles シートを確認してください）'); return; }
    var avail = availableVehiclesToAdd_(master, (S.model && S.model.timeline) || [], S.vehicleOps);
    var list = avail.length ? avail.map(function (v) {
      var typeLabel = (v.type === 'CARSHARE') ? 'タイムズ' : '所有車';
      return '<button class="driver-pick" data-vid="' + esc(v.vehicleId) + '" data-type="' + esc(v.type) + '">' +
        esc(v.name || v.vehicleId) + '<span class="veh-id">' + esc(typeLabel) + '</span></button>';
    }).join('') : '<div class="lane-empty">追加できる車がありません（すべて出ています）</div>';
    openSheet(
      '<div class="sheet-head"><div class="sheet-title">＋ その日の車を追加</div>' +
      '<button class="sheet-close" id="x">閉じる</button></div>' +
      '<div class="sheet-sub">登録済みの車から選びます。反映で確定します。</div>' +
      '<div class="driver-list">' + list + '</div>');
    $('x').addEventListener('click', closeSheet);
    Array.prototype.forEach.call(document.querySelectorAll('.driver-pick[data-vid]'), function (btn) {
      btn.addEventListener('click', function () {
        var vid = btn.getAttribute('data-vid');
        var type = btn.getAttribute('data-type');
        if (type === 'CARSHARE' || vid === 'CARSHARE') {
          var label = (typeof prompt === 'function') ? prompt('タイムズの枠の名前（例：六本木1）を入れてください') : '';
          label = String(label == null ? '' : label).trim();
          if (!label) { toast('枠の名前を入れてください'); return; }
          addVehicleOp_({ op: 'add', vehicleId: 'CARSHARE', carshareLabel: label });
        } else {
          addVehicleOp_({ op: 'add', vehicleId: vid });
        }
        closeSheet();
        toast('追加予定にしました（反映で確定）');
      });
    });
  }

  function removeVehicleFromDay_(col) {
    var nm = vehicleLabelParts_(col).primary || col.vehicleId;
    if (typeof confirm === 'function' &&
        !confirm(nm + ' をこの日から外しますか？（反映で確定します。清掃員の送りが残っていると外せません）')) return;
    var op = { op: 'remove', vehicleId: col.vehicleId };
    var label = String(col.carshareLabel || '').trim();
    if (col.vehicleId === 'CARSHARE' && label) op.carshareLabel = label;
    addVehicleOp_(op);
    toast('外す予定にしました（反映で確定）');
  }

  function moveVehicle_(idx, dir) {
    if (!S.model || !Array.isArray(S.model.timeline)) return;
    var prev = S.model.timeline;
    var next = swapAdjacent_(prev, idx, dir);
    if (!next) return;                       // 端より外＝動かせない
    if (S._savingOrder) return;              // 連打の二重送信を防ぐ
    S._savingOrder = true;
    S.model.timeline = next;                 // 楽観：先に入れ替えて見せる
    renderTimeline(S.model); renderDraftBar_();
    var order = vehicleOrderIds_(next);      // 全順序の vehicleId 配列（契約：saveVehicleOrder.order）
    OperatorApi.saveVehicleOrder(order).then(function (res) {
      S._savingOrder = false;
      if (!res || !res.ok) {
        S.model.timeline = prev;             // 失敗＝元の順へ戻す
        renderTimeline(S.model); renderDraftBar_();
        toast('並び順を保存できませんでした', 'error');
        return;
      }
      // 更新後の選べる車の一覧（SortOrder 順）で vehicleMaster をそろえる（レーンは入れ替えた順のまま＝SortOrder 順）。
      if (Array.isArray(res.vehicles)) S.model.vehicleMaster = normalizeVehicleMaster_(res.vehicles);
      toast('並び順を保存しました');
    }).catch(function () {
      S._savingOrder = false;
      S.model.timeline = prev;
      renderTimeline(S.model); renderDraftBar_();
      toast('通信エラー（並び順）', 'error');
    });
  }

  function doInitTimeline() {
    if (typeof confirm === 'function' &&
        !confirm('前日ボードから初期値を作って反映しますか？（手で直した分はそのまま残ります）')) return;
    OperatorApi.getTimelineInit(S.viewDate, null).then(function (res) {
      if (!res || !res.ok) { toast('初期値を取得できませんでした'); return; }
      var tl = res.timeline || [];
      var movements = applyInitAnchors_(S.real.movements || [], tl, 'move', 'moveId');
      var legs = applyInitAnchors_(S.real.legs || [], tl, 'leg', 'legId');
      OperatorApi.saveTaskLink(S.viewDate, S.real.crew || [], S.real.route || [], movements, S.real.updatedAt)
        .then(function (r1) {
          if (!r1 || !r1.ok) { toast('初期値の保存に失敗しました（動き）', 'error'); reloadAfterSave_(true); return; }
          return OperatorApi.saveTransportLeg(S.viewDate, legs, S.model.legsUpdatedAt).then(function (r2) {
            toast((r2 && r2.ok) ? '前日ボードから初期値を反映しました' : '初期値の保存に失敗しました（レッグ）');
            reloadAfterSave_(true);
          });
        }).catch(function () { toast('通信エラー'); reloadAfterSave_(true); });
    }).catch(function () { toast('通信エラー'); });
  }

  function selectDriver_(vid) { S.editDriver = vid; renderTimeline(S.model); renderDraftBar_(); }

  function rebuildVehicleBaseline_() {
    var dmap = {}, pmap = {}, nmap = {};
    ((S.real && S.real.vehicles) || []).forEach(function (v) {
      var id = String(v.vehicleId == null ? '' : v.vehicleId).trim();
      if (!id) return;
      if (dmap[id] == null) dmap[id] = String(v.driver == null ? '' : v.driver).trim();
      if (pmap[id] == null && Array.isArray(v.passengers)) {
        pmap[id] = v.passengers.map(function (p) { return String(p == null ? '' : p).trim(); }).filter(Boolean);
      }
      if (nmap[id] == null) nmap[id] = String(v.notes == null ? '' : v.notes);   // 指示メモ（改行は保つ）
    });
    S.driverBaseline = dmap;
    S.carryBaseline = pmap;
    S.notesBaseline = nmap;
    Object.keys(pmap).forEach(function (vid) {
      if (!Object.prototype.hasOwnProperty.call(S.carry, vid)) S.carry[vid] = pmap[vid].slice();
    });
  }

  function effectiveDriverOf_(vid) {
    if (Object.prototype.hasOwnProperty.call(S.draftDrivers, vid)) return S.draftDrivers[vid];
    return (S.driverBaseline && S.driverBaseline[vid]) || '';
  }

  // 指示メモの実効値（下書きが優先・無ければ保存済み）。
  function effectiveNotesOf_(vid) {
    if (S.draftNotes && Object.prototype.hasOwnProperty.call(S.draftNotes, vid)) return S.draftNotes[vid];
    return (S.notesBaseline && S.notesBaseline[vid]) || '';
  }

  function vehicleVids_() {
    var seen = {}, out = [];
    function add(v) { v = String(v == null ? '' : v).trim(); if (v && !seen[v]) { seen[v] = true; out.push(v); } }
    ((S.model && S.model.timeline) || []).forEach(function (c) { add(c.vehicleId); });
    Object.keys(S.draftDrivers || {}).forEach(add);
    Object.keys(S.carry || {}).forEach(add);
    Object.keys(S.draftNotes || {}).forEach(add);
    return out;
  }

  function currentDriverChanges_() {
    return buildDriverChanges_(vehicleVids_(), S.driverBaseline, S.carryBaseline, S.draftDrivers, S.carry,
      S.notesBaseline, S.draftNotes);
  }

  function allVehicleChanges_() {
    return mergeVehicleChanges_(S.vehicleOps, currentDriverChanges_());
  }

  // 反映できない車＝ドライバーが未定（下書きで未定に戻した／もともと未定）なのに、
  // その車に下書きの移動（レーンの中身）・同乗の清掃員（carry）が残っている車。
  // ドライバーが決まらないと移動・同乗者を保存できないので、理由を出して反映を止める。
  function vehiclesBlockingReflect_() {
    var out = [];
    vehicleVids_().forEach(function (vid) {
      if (String(effectiveDriverOf_(vid) || '').trim()) return;   // ドライバーが決まっていれば問題なし
      var hasCarry = !!(S.carry && (S.carry[vid] || []).length);
      var hasTask  = !!(S.draft && S.draft.columns && (S.draft.columns[vid] || []).length);
      if (hasCarry || hasTask) out.push(vid);
    });
    return out;
  }

  function vehicleNameMap_() {
    var map = {};
    ((S.model && S.model.vehicleMaster) || []).forEach(function (v) { if (v.vehicleId) map[v.vehicleId] = v.name || v.vehicleId; });
    ((S.model && S.model.timeline) || []).forEach(function (c) {
      var id = String(c.vehicleId || '').trim();
      if (id && c.vehicleName) map[id] = c.vehicleName;
    });
    return map;
  }

  function addVehicleOp_(op) {
    var n = normalizeVehicleOp_(op);
    if (!n) return;
    S.vehicleOps = (S.vehicleOps || []).filter(function (o) {
      // CARSHARE は label 違いを別物として残す。所有車は vehicleId 一致を置き換える。
      if (n.vehicleId === 'CARSHARE') {
        return !(String(o.vehicleId || '') === 'CARSHARE' &&
                 String(o.carshareLabel || '') === String(n.carshareLabel || ''));
      }
      return String(o.vehicleId || '') !== n.vehicleId;
    });
    S.vehicleOps.push(n);
    afterDraftChange_();
  }

  function removeVehicleOp_(index) {
    if (index < 0 || index >= (S.vehicleOps || []).length) return;
    S.vehicleOps.splice(index, 1);
    afterDraftChange_();
  }

  function vehiclePending_(vid) {
    return buildDriverChanges_([vid], S.driverBaseline, S.carryBaseline, S.draftDrivers, S.carry,
      S.notesBaseline, S.draftNotes).length > 0;
  }

  // 指示メモの下書きを更新する。保存済みと同じに戻したら下書きから消す（＝未反映ではなくなる）。
  function setVehicleNotes_(vid, text) {
    vid = String(vid == null ? '' : vid).trim();
    if (!vid) return;
    var t = String(text == null ? '' : text).slice(0, VEHICLE_NOTES_MAX);
    var base = String((S.notesBaseline && S.notesBaseline[vid]) || '');
    if (t === base) { if (S.draftNotes) delete S.draftNotes[vid]; }
    else { S.draftNotes[vid] = t; }
    notifyDraftChange_();   // 未反映の件数バーだけ更新（再描画で入力欄のフォーカスを奪わない）
    renderDraftBar_();
  }

  function openDriverPicker_(col) {
    var vid = col.vehicleId;
    var cur = effectiveDriverOf_(vid);
    var choices = driverChoices_((S.model && S.model.driverCandidates) || [], cur);
    var list = choices.length ? choices.map(function (d) {
      return '<button class="driver-pick' + (d.current ? ' current' : '') + '" data-driver="' + esc(d.name) + '">' +
        esc(d.name) + (d.current ? '<span class="driver-now">今</span>' : '') + '</button>';
    }).join('') : '<div class="lane-empty">運転できる人がいません</div>';
    var vl = vehicleLabelParts_(col);
    openSheet(
      '<div class="sheet-head"><div class="sheet-title">' + esc(vl.primary) + ' の運転者</div>' +
      '<button class="sheet-close" id="x">閉じる</button></div>' +
      '<div class="sheet-sub">運転する人を選びます（運転できる人の一覧）。反映で保存します。</div>' +
      '<div class="driver-list">' + list + '</div>');
    $('x').addEventListener('click', closeSheet);
    Array.prototype.forEach.call(document.querySelectorAll('.driver-pick'), function (btn) {
      btn.addEventListener('click', function () { setVehicleDriver_(vid, btn.getAttribute('data-driver')); });
    });
  }

  function setVehicleDriver_(vehicleId, driver) {
    var vid = String(vehicleId == null ? '' : vehicleId).trim();
    var nd = String(driver == null ? '' : driver).trim();
    if (nd === String((S.driverBaseline && S.driverBaseline[vid]) || '')) delete S.draftDrivers[vid];
    else S.draftDrivers[vid] = nd;
    closeSheet();
    afterDraftChange_();
  }

  function afterDraftChange_() { renderTimeline(S.model); renderDraftBar_(); notifyDraftChange_(); }

  // 下書きが変わったことをホスト（board）に知らせる（任意の onDraftChange）。operator は未指定＝何もしない。
  function notifyDraftChange_() {
    if (typeof deps.onDraftChange === 'function') {
      try { deps.onDraftChange(hasUnreflected_()); } catch (e) {}
    }
  }

  // 開閉をトグルする（複数開ける）。60秒の自動更新でも S.openCars は保つので閉じない。
  function toggleCarOpen_(vid) {
    if (!S.openCars) S.openCars = {};
    if (S.openCars[vid]) delete S.openCars[vid]; else S.openCars[vid] = true;
    selectDriver_(vid);   // 再描画（開閉状態は S.openCars が保持）
  }

  // 1台＝折りたたみカード（縦積み）。
  //  閉：1行で「車名・運転者・出発順・件数」。タップで開閉。
  //  開：(1) 運転者の選択 → (2) 乗る清掃員＋＋清掃員 → (3) 移動タスク一覧（横幅いっぱい）→ (4) ＋移動タスク。
  function renderCarCard_(col, refMap, idx, total) {
    var vid = col.vehicleId;
    var open = !!(S.openCars && S.openCars[vid]);
    var wrap = document.createElement('div');
    wrap.className = 'tl-car' + (open ? ' is-open' : '') + (vid === S.editDriver ? ' is-editing' : '');
    wrap.dataset.vehicle = vid;

    var vlabel = vehicleLabelParts_(col);
    var effDriver = effectiveDriverOf_(vid) || col.driver || '';
    var pending = vehiclePending_(vid);
    var keys = (S.draft && S.draft.columns[vid]) || [];

    // ── 閉じた1行（タップで開閉）。車名・運転者・出発順・件数。並び順 ▲▼（両端は無効）。 ──
    var head = document.createElement('div');
    var hasMemo = String(effectiveNotesOf_(vid) || '').trim() !== '';
    head.className = 'tl-car-head';
    head.innerHTML =
      '<span class="tl-car-toggle" aria-hidden="true">' + (open ? '▾' : '▸') + '</span>' +
      '<span class="veh-name"><span class="veh-name-text">' + esc(vlabel.primary) + '</span>' +
        (vlabel.aux ? '<span class="veh-id">' + esc(vlabel.aux) + '</span>' : '') + '</span>' +
      (col._depNo ? '<span class="veh-depno" title="出発順">出発' + circledNum_(col._depNo) + '</span>' : '') +
      '<span class="tl-car-driver">' + esc(effDriver || '未定') + '</span>' +
      '<span class="tl-car-count">' + keys.length + '件</span>' +
      (hasMemo ? '<span class="tl-car-memo-mark" title="指示メモあり">メモ</span>' : '') +
      (pending ? '<span class="veh-unsaved">未反映</span>' : '') +
      '<span class="veh-order">' +
        '<button type="button" class="veh-move veh-move-up" title="上へ（並び順を前に）" aria-label="上へ"' + (idx <= 0 ? ' disabled' : '') + '>▲</button>' +
        '<button type="button" class="veh-move veh-move-down" title="下へ（並び順を後ろに）" aria-label="下へ"' + (idx < 0 || idx >= total - 1 ? ' disabled' : '') + '>▼</button>' +
      '</span>';
    // ▲▼ → 隣の車と入れ替えて saveVehicleOrder で保存（開閉には伝播させない）。
    var upBtn = head.querySelector('.veh-move-up');
    if (upBtn) upBtn.addEventListener('click', function (e) { e.stopPropagation(); moveVehicle_(idx, -1); });
    var downBtn = head.querySelector('.veh-move-down');
    if (downBtn) downBtn.addEventListener('click', function (e) { e.stopPropagation(); moveVehicle_(idx, 1); });
    head.addEventListener('click', function () { toggleCarOpen_(vid); });
    wrap.appendChild(head);

    if (!open) return wrap;   // 閉じているときは1行だけ

    var body = document.createElement('div');
    body.className = 'tl-car-body';

    // (1) 運転者の選択
    var drvSec = document.createElement('div');
    drvSec.className = 'tl-sec tl-sec-driver';
    drvSec.innerHTML = '<span class="tl-sec-label">運転者</span>' +
      '<span class="veh-driver tappable' + (pending ? ' pending' : '') + '" role="button" tabindex="0" title="運転する人を変える">' +
      '<span class="driver-val">' + esc(effDriver || '未定') + '</span>' +
      (pending ? '<span class="veh-unsaved">未反映</span>' : '') +
      '<span class="driver-caret" aria-hidden="true">▾</span></span>';
    var drvEl = drvSec.querySelector('.veh-driver');
    if (drvEl) drvEl.addEventListener('click', function (e) { e.stopPropagation(); selectDriver_(vid); openDriverPicker_(col); });
    body.appendChild(drvSec);

    // (2) 乗る清掃員（その車の移動タスクに入っている清掃員・重複なし）＋ ＋清掃員
    var carrySec = document.createElement('div');
    carrySec.className = 'tl-sec tl-sec-carry';
    var names = carCleaners_(vid);
    var chips = names.length
      ? names.map(function (n) {
          var dot = cleanerColor_(n);
          return '<span class="tl-carry-chip">' + (dot ? '<span class="cname-dot" style="background:' + dot + '"></span>' : '') + esc(n) + '</span>';
        }).join('')
      : '<span class="tl-carry-none">まだいません</span>';
    carrySec.innerHTML = '<span class="tl-sec-label">乗る清掃員</span><span class="tl-carry-list">' + chips + '</span>';
    var carryBtn = document.createElement('button');
    carryBtn.type = 'button'; carryBtn.className = 'col-carry-btn'; carryBtn.textContent = '＋清掃員';
    carryBtn.addEventListener('click', function (e) { e.stopPropagation(); selectDriver_(vid); openCarrySheet_(col); });
    carrySec.appendChild(carryBtn);
    body.appendChild(carrySec);

    // (2.5) 指示メモ（日付×車。乗る清掃員と移動タスクの間）。反映で保存。改行OK・上限500字。
    var memoSec = document.createElement('div');
    memoSec.className = 'tl-sec tl-sec-memo';
    var memoLabel = document.createElement('span');
    memoLabel.className = 'tl-sec-label'; memoLabel.textContent = '指示メモ';
    var memoTa = document.createElement('textarea');
    memoTa.className = 'tl-memo-input'; memoTa.setAttribute('maxlength', String(VEHICLE_NOTES_MAX));
    memoTa.setAttribute('rows', '2'); memoTa.setAttribute('placeholder', 'この車への指示（ドライバー画面に出ます）');
    memoTa.value = effectiveNotesOf_(vid);
    memoTa.addEventListener('click', function (e) { e.stopPropagation(); });
    memoTa.addEventListener('input', function () { setVehicleNotes_(vid, memoTa.value); });
    memoSec.appendChild(memoLabel); memoSec.appendChild(memoTa);
    body.appendChild(memoSec);

    // (3) 移動タスクの一覧（横幅いっぱい）。× / 挿入の＋ / 番号の並べ替えは従来どおり。
    var list = document.createElement('div');
    list.className = 'tl-items';
    if (!keys.length) {
      var em = document.createElement('div'); em.className = 'lane-empty'; em.textContent = '（＋移動タスクから入れる）';
      list.appendChild(em);
    }
    list.appendChild(renderGap_(col, 0));
    keys.forEach(function (key, i) {
      list.appendChild(renderTaskRow_(col, key, i, refMap));
      list.appendChild(renderGap_(col, i + 1));
    });
    body.appendChild(list);

    // (4) ＋移動タスク
    var addSec = document.createElement('div');
    addSec.className = 'tl-sec tl-sec-add';
    var addBtn = document.createElement('button');
    addBtn.type = 'button'; addBtn.className = 'col-add-btn'; addBtn.textContent = '＋移動タスク';
    addBtn.addEventListener('click', function (e) { e.stopPropagation(); selectDriver_(vid); openMovePool_(col, null); });
    addSec.appendChild(addBtn);
    body.appendChild(addSec);

    wrap.appendChild(body);
    return wrap;
  }

  function renderGap_(col, position) {
    var g = document.createElement('div');
    g.className = 'tl-gap';
    var add = document.createElement('button');
    add.type = 'button'; add.className = 'tl-add-gap'; add.textContent = '＋';
    add.setAttribute('aria-label', 'ここに移動タスクを入れる');
    add.addEventListener('click', function () { selectDriver_(col.vehicleId); openMovePool_(col, position); });
    g.appendChild(add);
    return g;
  }

  function renderTaskRow_(col, key, idx, refMap) {
    var vid = col.vehicleId;
    var it = (S.draft && S.draft.items[key]) || {};
    var sm = statusMeta(it.status);
    var row = document.createElement('div');
    var typeCls = taskTypeClass_(it);
    row.className = 'tl-item kind-' + it.kind + ' st-' + sm.cls + (typeCls ? ' ' + typeCls : '') +
      (it.isNew ? ' tl-new' : (it.source === 'manual' ? ' is-manual' : ''));
    row.dataset.key = key;

    var num = document.createElement('input');
    num.type = 'number'; num.min = '1'; num.className = 'tl-num'; num.value = String(idx + 1);
    num.setAttribute('inputmode', 'numeric'); num.setAttribute('aria-label', '順番');
    num.addEventListener('click', function (e) { e.stopPropagation(); });
    num.addEventListener('change', function () {
      var n = Math.round(Number(num.value));
      if (!isFinite(n) || n < 1) { afterDraftChange_(); return; }
      draftReorder_(S.draft, vid, key, n - 1);
      afterDraftChange_();
    });

    var head = document.createElement('div');
    head.className = 'tl-head';
    head.appendChild(num);

    if (it.kind === 'leg') {
      var cl = document.createElement('span');
      cl.className = 'tl-cleaner';
      var legDot = cleanerColor_(it.cleaner || '');
      cl.innerHTML = (legDot ? '<span class="cname-dot" style="background:' + legDot + '"></span>' : '') + esc(it.cleaner || '清掃員');
      head.appendChild(cl);
      if (it.waiting) { var w = document.createElement('span'); w.className = 'tl-wait'; w.textContent = '待機'; head.appendChild(w); }
      var del = document.createElement('button');
      del.type = 'button'; del.className = 'tl-remove'; del.textContent = '×';
      del.setAttribute('aria-label', '外す／元の列に戻す');
      del.addEventListener('click', function (e) { e.stopPropagation(); draftRestoreOrigin_(S.draft, key, S.moveOrigin); afterDraftChange_(); });
      head.appendChild(del);
      head.addEventListener('click', function (e) { if (e.target === num || e.target === del) return; openTimelineItemByKey_(col, key, refMap); });
      row.appendChild(head);

      // 2行表示：上＝移動前（出発地）、下＝移動後（到着先・先頭に小さく →）。
      var line2 = document.createElement('div');
      line2.className = 'tl-route-line tl-route-2';
      line2.innerHTML =
        '<span class="tl-route-from">' + esc(shortPropName_(it.fromPlace) || '—') + '</span>' +
        '<span class="tl-route-to"><span class="tl-arrow">→</span>' + esc(shortPropName_(it.toPlace) || '—') + '</span>';
      line2.addEventListener('click', function () { openTimelineItemByKey_(col, key, refMap); });
      row.appendChild(line2);
    } else {
      // 動き：番号の右に本文（最大2行で折り返し）。× は付けない。
      var main = document.createElement('span');
      main.className = 'tl-route-line'; main.textContent = it.cardText || '';
      head.appendChild(main);
      if (it.waiting) { var w2 = document.createElement('span'); w2.className = 'tl-wait'; w2.textContent = '待機'; head.appendChild(w2); }
      head.addEventListener('click', function (e) { if (e.target === num) return; openTimelineItemByKey_(col, key, refMap); });
      row.appendChild(head);
    }
    return row;
  }

  function openTimelineItemByKey_(col, key, refMap) {
    var it = S.draft && S.draft.items[key];
    if (!it) return;
    if (it.isNew) { toast('この候補は下書きです（反映は次段 T3 で保存）'); return; }
    openTimelineItem(col, it, refMap);
  }

  function openTimelineItem(col, it, refMap) {
    if (it.kind === 'stop') { var hit = refMap[it.ref]; if (hit) openStopSheet(hit.v, hit.st); return; }
    if (it.kind === 'move') {
      var m = (S.real.movements || []).filter(function (x) { return String(x.moveId || '') === it.ref; })[0];
      if (!m) return;
      // 「倉庫に戻る」は理由の選び直しシートを開く（§4：理由の編集）
      if (String(m.kind || '').trim() === '倉庫に戻る') {
        openWarehouseReturnForm(col, null, { ref: it.ref, returnReason: m.returnReason || '', returnReasonMemo: m.memo || '' });
        return;
      }
      openMovementSheet({ index: (S.real.movements || []).indexOf(m), vehicleOrDriver: m.vehicleOrDriver,
        kind: m.kind, propCode: m.propertyCode, status: m.status, memo: m.memo });
      return;
    }
    if (it.kind === 'leg') openLegItemSheet(col, it);
  }

  function renderDraftBar_() {
    var bar = $('draft-bar');
    if (!bar) return;
    var diff = (S.draft && S.baseline) ? draftDiff_(S.draft, S.baseline) : { count: 0, dirty: false };
    var dcount = allVehicleChanges_().length;             // 運転者・乗せる人の変更＋車の追加・外すも未反映に数える
    var showUndo = !!(S.undoKey && S.draft && S.draft.items[S.undoKey]);
    if (S.lane !== 'vehicles' || (!diff.dirty && dcount === 0 && !showUndo)) { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.hidden = false;
    // ドライバー未定の車に下書きの移動・同乗者が残っていれば、反映できない理由を出して反映を止める（保存させない）。
    var blocked = vehiclesBlockingReflect_();
    var blockMsg = '';
    if (blocked.length) {
      var nmap = vehicleNameMap_();
      blockMsg = 'ドライバーが未定の車に移動・同乗の清掃員が残っています（' +
        blocked.map(function (v) { return nmap[v] || v; }).join('、') +
        '）。ドライバーを決めてから反映してください。';
    }
    var reflectDisabled = S.saving || blocked.length > 0;
    bar.innerHTML =
      (blockMsg ? '<div class="draft-block-msg" style="flex:1 1 100%;color:#b42318;font-size:0.78rem;font-weight:bold;margin-bottom:0.25rem;">' + esc(blockMsg) + '</div>' : '') +
      '<span class="draft-bar-text">未反映 ' + (diff.count + dcount) + ' 件</span>' +
      (showUndo ? '<button class="draft-undo" id="draft-undo">元に戻す</button>' : '') +
      '<button class="draft-reflect" id="draft-reflect" title="他の画面・LINE に流す"' + (reflectDisabled ? ' disabled' : '') + '>' + (S.saving ? '反映中…' : '反映') + '</button>' +
      '<button class="draft-discard" id="draft-discard"' + (S.saving ? ' disabled' : '') + '>破棄</button>';
    if (showUndo) $('draft-undo').addEventListener('click', function () {
      draftRestoreOrigin_(S.draft, S.undoKey, S.moveOrigin); clearUndo_(); afterDraftChange_(); toast('元の列に戻しました');
    });
    $('draft-reflect').addEventListener('click', doReflect_);
    $('draft-discard').addEventListener('click', function () {
      if (S.saving) return;
      S.draft = cloneDraft_(S.baseline); S.moveOrigin = {}; clearUndo_();
      S.draftDrivers = {}; S.carry = {}; S.draftNotes = {}; S.vehicleOps = []; rebuildVehicleBaseline_();   // 運転者・乗せる人・指示メモ・車の追加外しの下書きも戻す
      afterDraftChange_(); toast('下書きを破棄しました');
    });
  }

  function doReflect_() {
    if (S.saving || !S.draft || !S.baseline) return;
    // ドライバー未定の車に下書きの移動・同乗者が残っていれば保存しない（理由は draft-bar に出る）。
    var blocked = vehiclesBlockingReflect_();
    if (blocked.length) {
      var nmap = vehicleNameMap_();
      toast('ドライバーが未定の車があります：' + blocked.map(function (v) { return nmap[v] || v; }).join('、') +
        '。ドライバーを決めてから反映してください', 'error');
      renderDraftBar_();
      return;
    }
    var sum = draftChangeSummary_(S.draft, S.baseline);
    var driverChanges = allVehicleChanges_();               // 車の追加・外す＋運転者・乗せる人（contract：payload.driverChanges）
    if (!sum.total && !driverChanges.length) { toast('未反映の変更はありません'); return; }
    var dmsg = driverChanges.length ? ('・車/運転/乗せる人 ' + driverChanges.length + ' 件') : '';
    if (typeof confirm === 'function' &&
        !confirm('反映します：追加 ' + sum.added + '・移動 ' + sum.moved + '・削除 ' + sum.removed + ' 件' + dmsg + '。よろしいですか？')) return;
    var payload = buildBatchPayload_(S.draft, S.baseline, S.real, driverChanges);
    var tokens = { taskLinkUpdatedAt: (S.real && S.real.updatedAt), legsUpdatedAt: (S.model && S.model.legsUpdatedAt) };
    S.saving = true; S.driverWarnings = []; renderDraftBar_();
    return OperatorApi.saveOperatorBatch(S.viewDate, payload, tokens, null).then(function (res) {
      S.saving = false;
      if (res && res.ok) {
        S.draft = null; S.baseline = null; S.moveOrigin = {}; clearUndo_();
        S.draftDrivers = {}; S.carry = {}; S.draftNotes = {}; S.vehicleOps = []; // 反映できたら運転者・乗せる人・指示メモ・車の追加外しの下書きも消す
        S.driverWarnings = (res.driverChanges && res.driverChanges.warnings) || [];
        toast('反映しました');
        reloadAfterSave_(true);   // 最新を読み直す（未反映が消える）。warnings は renderAll で出す
        return;
      }
      // 外せない車（契約 cannot_remove_vehicle）：何も書いていない。理由を出して下書きは残す（直してから再反映）。
      if (res && res.error === 'cannot_remove_vehicle') {
        renderDraftBar_();
        toast(vehicleRemoveErrorText_(res, vehicleNameMap_()), 'error');
        return;
      }
      if (res && res.error === 'conflict') {
        toast('先に変更されています。最新を読み込みます（下書きは残します）');
        reloadAfterSave_(true);   // ensureDraft_ は未反映の下書きを保つ。最新トークンで再反映できる
        return;
      }
      renderDraftBar_();
      toast('反映できませんでした（' + ((res && res.error) || 'エラー') + '）。もう一度お試しください', 'error');
    }).catch(function () {
      S.saving = false; renderDraftBar_();
      toast('通信に失敗しました。下書きは残ります。もう一度お試しください', 'error');
    });
  }

  function flagUndo_(key) {
    S.undoKey = key;
    if (S.undoTimer) clearTimeout(S.undoTimer);
    S.undoTimer = setTimeout(function () { S.undoKey = null; S.undoTimer = null; renderDraftBar_(); }, 6000);
  }

  function clearUndo_() { S.undoKey = null; if (S.undoTimer) { clearTimeout(S.undoTimer); S.undoTimer = null; } }

  function driverOfVid_(vid) {
    var hit = (S.model && S.model.timeline || []).filter(function (c) { return c.vehicleId === vid; })[0];
    return (hit && hit.driver) || vid;
  }

  function carriedCleanersOf_(vid, carrierMap) {
    if (S.carry && Object.prototype.hasOwnProperty.call(S.carry, vid)) return S.carry[vid];
    if (S.carryBaseline && S.carryBaseline[vid]) return S.carryBaseline[vid];
    var drv = driverOfVid_(vid), out = [];
    Object.keys(carrierMap || {}).forEach(function (c) { if (carrierMap[c] === drv) out.push(c); });
    return out;
  }

  function itemFromCand_(c, vid) {
    return { key: c.key, kind: 'leg', ref: c.ref, cleaner: c.cleaner, fromPlace: c.fromPlace, toPlace: c.toPlace,
      cardText: legCardText_(c.cleaner, c.fromPlace, c.toPlace, c.dependsOn),
      status: '', waiting: !!c.dependsOn, source: 'manual', owner: vid, isNew: c.isNew };
  }

  function openMovePool_(col, insertPosition) {
    var guard = canAddTask_(col);
    if (!guard.ok) { toast(guard.message); return; }
    var pool = buildMovePool_(S.real);                                   // 清掃員ごと・倉庫→最初の物件つき・清掃順
    var carrierMap = buildCarrierMap_((S.real || {}).vehicles);          // 清掃員→担当ドライバー（既定の「乗せる人」）
    renderPoolSheet_(col, insertPosition, pool, carrierMap);
  }

  function renderPoolSheet_(col, insertPosition, pool, carrierMap) {
    var vid = col.vehicleId, pos = insertPosition;
    carrierMap = carrierMap || {};
    var carried = carriedCleanersOf_(vid, carrierMap);                   // この列が乗せる清掃員（mine 判定）

    // 清掃員チップ（エリアではなく清掃員で絞る）。清掃員の並びは pool の cleanerOrder。
    var cleaners = [];
    pool.forEach(function (c) { if (cleaners.indexOf(c.cleaner) < 0) cleaners.push(c.cleaner); });
    if (S.poolCleaner !== '__all__' && cleaners.indexOf(S.poolCleaner) < 0) S.poolCleaner = '__all__';
    var chips = '<button class="chip' + (S.poolCleaner === '__all__' ? ' active' : '') + '" data-cleaner="__all__">すべて</button>' +
      cleaners.map(function (n) {
        return '<button class="chip' + (S.poolCleaner === n ? ' active' : '') + '" data-cleaner="' + esc(n) + '">' + esc(n) + '</button>';
      }).join('');
    var mode = (insertPosition == null) ? '決めたい順にタップ＝1,2,3…' : 'ここに入れる移動タスクをタップ';
    openSheet(
      '<div class="sheet-head"><div class="sheet-title">' + esc(vid) + ' の移動タスク（' + esc(col.driver || '未定') + '）</div>' +
      '<button class="sheet-close" id="x">閉じる</button></div>' +
      '<div class="sheet-sub">' + esc(mode) + '。清掃員ごと・清掃順（倉庫→1件目…）。「今：○○」は他の列にある移動。</div>' +
      '<div class="chip-row" id="pool-chips">' + chips + '</div>' +
      '<div id="pool-list"></div>' +
      '<div class="sheet-sec-title">そのほかの追加（すぐ保存）</div>' +
      '<div class="opt-grid">' +
      '<button class="opt-btn" id="pick-supply">リネン搬入</button>' +
      '<button class="opt-btn" id="pick-return">倉庫に戻る</button>' +
      '</div>');
    $('x').addEventListener('click', closeSheet);

    // 1候補の行。他の列にある移動は「今：<そのドライバー>」を添える（押すと確認してから移す）。
    function rowHtml(c) {
      var ownerVid = draftOwnerOf_(S.draft, c.key);
      var badge, cls = '';
      if (ownerVid === vid) { badge = '<span class="pool-badge in">' + (S.draft.columns[vid].indexOf(c.key) + 1) + '</span>'; cls = ' picked'; }
      else { badge = '<span class="pool-badge add">＋</span>'; }
      var ownerTag = (ownerVid && ownerVid !== vid) ? '<span class="pool-owner">今：' + esc(driverOfVid_(ownerVid)) + '</span>' : '';
      return '<button class="pool-pick' + cls + '" data-key="' + esc(c.key) + '">' + badge +
        '<span class="pool-main"><span class="pool-route">' + esc(shortPropName_(c.fromPlace) || '—') + ' → ' + esc(shortPropName_(c.toPlace) || '—') + '</span></span>' +
        ownerTag + (c.dependsOn ? '<span class="pool-wait">待機</span>' : '') + '</button>';
    }
    // 清掃員ごとのまとまり（清掃順）。見出しは清掃員名。
    function sectionHtml(cands) {
      return groupCandsByCleaner_(cands).map(function (g) {
        var headDot = cleanerColor_(g.cleaner);
        return '<div class="pool-group"><div class="pool-cleaner-head">' +
          (headDot ? '<span class="cname-dot" style="background:' + headDot + '"></span>' : '') + esc(g.cleaner) + '</div>' +
          g.items.map(function (c) { return rowHtml(c); }).join('') + '</div>';
      }).join('');
    }
    function paintList() {
      var shown = (S.poolCleaner === '__all__') ? pool : pool.filter(function (c) { return c.cleaner === S.poolCleaner; });
      // 要望：乗せる清掃員（mine）を上、他のドライバーの担当（others）を下。各段は清掃員ごと・清掃順。
      var part = partitionCandsByCarried_(shown, carried);
      var html = '';
      if (!part.mine.length && !part.others.length) {
        html = '<div class="lane-empty">候補はありません</div>';
      } else {
        var both = part.mine.length && part.others.length;
        if (part.mine.length) html += (both ? '<div class="pool-section-head">' + esc(col.driver || 'この車') + ' が乗せる清掃員</div>' : '') + sectionHtml(part.mine);
        if (part.others.length) html += '<div class="pool-section-head other">他のドライバーの担当</div>' + sectionHtml(part.others);
      }
      $('pool-list').innerHTML = html;
      Array.prototype.forEach.call($('pool-list').querySelectorAll('.pool-pick'), function (btn) {
        btn.addEventListener('click', function () {
          var c = findCand_(pool, btn.dataset.key); if (!c) return;
          var ownerVid = draftOwnerOf_(S.draft, c.key);
          if (ownerVid === vid) {
            // この列にある → 選択解除。別の列から移してきたものは元へ戻す、それ以外は外す。
            draftRestoreOrigin_(S.draft, c.key, S.moveOrigin);
            if (S.undoKey === c.key) clearUndo_();
          } else if (ownerVid) {
            // 他の列にある → §4 安全策：すぐ移さず確認してから移す。
            if (typeof confirm === 'function' &&
                !confirm(driverOfVid_(ownerVid) + ' の列から移します。移しますか？')) return;
            draftMoveWithOrigin_(S.draft, c.key, vid, pos, S.draft.items[c.key], S.moveOrigin);
            flagUndo_(c.key);
            if (pos != null) pos++;
          } else {
            // 未配置の新規候補 → 追加。
            draftPlace_(S.draft, vid, c.key, pos, itemFromCand_(c, vid));
            if (pos != null) pos++;
          }
          afterDraftChange_();
          paintList();
        });
      });
    }
    paintList();

    Array.prototype.forEach.call($('pool-chips').querySelectorAll('.chip'), function (chip) {
      chip.addEventListener('click', function () {
        S.poolCleaner = chip.getAttribute('data-cleaner');
        Array.prototype.forEach.call($('pool-chips').querySelectorAll('.chip'), function (c2) { c2.classList.remove('active'); });
        chip.classList.add('active');
        paintList();
      });
    });

    // リネン搬入・倉庫に戻るは従来どおり（すぐ保存）。挿入位置は列の最後の既存タスクの後ろ。
    var anchor = anchorForDraftEnd_(vid);
    $('pick-supply').addEventListener('click', function () { openSupplyTaskForm(col, anchor); });
    $('pick-return').addEventListener('click', function () { openWarehouseReturnForm(col, anchor, null); });
  }

  function openCarrySheet_(col) {
    var guard = canAddTask_(col);
    if (!guard.ok) { toast(guard.message); return; }
    var vid = col.vehicleId;
    var pool = buildMovePool_(S.real);
    var carrierMap = buildCarrierMap_((S.real || {}).vehicles);
    var cleaners = [];
    pool.forEach(function (c) { if (cleaners.indexOf(c.cleaner) < 0) cleaners.push(c.cleaner); });
    var cur = {}; carriedCleanersOf_(vid, carrierMap).forEach(function (n) { cur[n] = true; });
    var list = cleaners.length ? cleaners.map(function (n) {
      var carrier = carrierMap[n] || '';
      var note = (carrier && carrier !== col.driver) ? '<span class="pool-owner">今：' + esc(carrier) + '</span>' : '';
      return '<label class="carry-row"><input type="checkbox" class="carry-cb" value="' + esc(n) + '"' + (cur[n] ? ' checked' : '') + '>' +
        '<span class="carry-name">' + esc(n) + '</span>' + note + '</label>';
    }).join('') : '<div class="lane-empty">当日の清掃員がいません</div>';
    openSheet(
      '<div class="sheet-head"><div class="sheet-title">' + esc(vid) + ' に乗せる清掃員</div>' +
      '<button class="sheet-close" id="x">閉じる</button></div>' +
      '<div class="sheet-sub">乗せる清掃員を選ぶと、その人の移動（倉庫→1件目…）が下書きに入ります（2人以上は交互）。</div>' +
      '<div class="carry-list">' + list + '</div>' +
      '<button class="save-btn" id="carry-apply">下書きに入れる</button>');
    $('x').addEventListener('click', closeSheet);
    $('carry-apply').addEventListener('click', function () {
      var chosen = [];
      Array.prototype.forEach.call($('sheet').querySelectorAll('.carry-cb'), function (cb) { if (cb.checked) chosen.push(cb.value); });
      applyCarry_(col, chosen);
      closeSheet();
      afterDraftChange_();
      toast(chosen.length ? (chosen.join('・') + ' を乗せる清掃員にしました') : '乗せる清掃員をなしにしました');
    });
  }

  function applyCarry_(col, cleaners) {
    var vid = col.vehicleId;
    S.carry[vid] = cleaners.slice();
    var pool = buildMovePool_(S.real);
    interleaveCleanerMoves_(pool, cleaners).forEach(function (c) {
      var owner = draftOwnerOf_(S.draft, c.key);
      if (owner === vid) return;                                   // すでにこの列にある＝そのまま
      draftMoveWithOrigin_(S.draft, c.key, vid, null, S.draft.items[c.key] || itemFromCand_(c, vid), S.moveOrigin);
    });
  }

  function findCand_(list, key) {
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i];
    return null;
  }

  function anchorForDraftEnd_(vid) {
    var keys = (S.draft.columns[vid] || []);
    for (var i = keys.length - 1; i >= 0; i--) {
      var it = S.draft.items[keys[i]];
      if (it && it.ref && !it.isNew) return anchorAfterItem_({ kind: it.kind, ref: it.ref });
    }
    return anchorAfterItem_(null);
  }

  function openLegItemSheet(col, it) {
    var drivers = (S.model.driverCandidates || []).slice();
    var cur = '';
    var legRow = (S.real.legs || []).filter(function (l) { return String(l.legId || '') === it.ref; })[0];
    if (legRow) cur = String(legRow.driver || '').trim();
    if (cur && drivers.indexOf(cur) < 0) drivers.unshift(cur);
    var html =
      '<div class="sheet-head"><div class="sheet-title">清掃員の移動</div>' +
      '<button class="sheet-close" id="x">閉じる</button></div>' +
      '<div class="sheet-sub">' + esc(it.cardText || '') + '</div>' +
      '<div class="field-label">担当ドライバー</div>' +
      '<select class="full" id="leg-driver"><option value="">（未定）</option>' +
      drivers.map(function (d) { return '<option value="' + esc(d) + '"' + (d === cur ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('') +
      '</select>' +
      '<button class="save-btn" id="leg-save">保存</button>' +
      '<button class="sheet-close" id="leg-del" style="width:100%;margin-top:0.5rem;padding:0.7rem;color:var(--red)">この移動を消す</button>';
    openSheet(html);
    $('x').addEventListener('click', closeSheet);
    $('leg-save').addEventListener('click', function () {
      saveLegs(applyLegDriver_(S.real.legs || [], it.ref, $('leg-driver').value));
    });
    $('leg-del').addEventListener('click', function () {
      var legs = (S.real.legs || []).filter(function (l) { return String(l.legId || '') !== it.ref; });
      saveLegs(legs);
    });
  }

  function openWarehouseReturnForm(col, anchor, editItem) {
    var isEdit = !!editItem;
    var curReason = isEdit ? String(editItem.returnReason || '') : '';
    var curMemo   = isEdit ? String(editItem.returnReasonMemo || '') : '';
    var html =
      '<div class="sheet-head"><div class="sheet-title">倉庫に戻る' + (isEdit ? '（理由を選び直す）' : '') + '</div>' +
      '<button class="sheet-close" id="x">閉じる</button></div>' +
      '<div class="sheet-sub">戻る理由を1つ選びます。</div>' +
      '<div class="sheet-sec-title">理由</div><div class="opt-grid" id="wr-reasons">' +
      WAREHOUSE_RETURN_REASONS.map(function (r) {
        return '<button class="opt-btn' + (r === curReason ? ' selected' : '') + '" data-reason="' + esc(r) + '">' + esc(r) + '</button>';
      }).join('') + '</div>' +
      '<div class="field-label" id="wr-memo-label"' + (curReason === 'その他' ? '' : ' hidden') + '>自由記述（その他の内容）</div>' +
      '<textarea class="full" id="wr-memo"' + (curReason === 'その他' ? '' : ' hidden') + ' placeholder="例：工具を取りにいく">' + esc(curMemo) + '</textarea>' +
      '<div class="conflict" id="conflict" hidden></div>' +
      '<button class="save-btn" id="wr-save"' + (curReason ? '' : ' disabled') + '>' + (isEdit ? '理由を更新' : '追加する') + '</button>' +
      (isEdit ? '<button class="sheet-close" id="wr-del" style="width:100%;margin-top:0.5rem;padding:0.7rem;color:var(--red)">このタスクを消す（候補に戻す）</button>' : '');
    openSheet(html);
    var draft = { reason: curReason, memo: curMemo };
    $('x').addEventListener('click', closeSheet);
    if (isEdit) $('wr-del').addEventListener('click', function () {
      var movements = (S.real.movements || []).filter(function (m) { return String(m.moveId || '') !== editItem.ref; });
      saveBoard(S.real.route || [], movements, $('wr-del'));
    });
    bindToggleGrid('wr-reasons', 'reason', function (val) {
      draft.reason = val;
      var other = (val === 'その他');
      $('wr-memo-label').hidden = !other;
      $('wr-memo').hidden = !other;
      $('wr-save').disabled = !draft.reason;   // 理由を選ぶまで追加できない
    }, true);
    $('wr-memo').addEventListener('input', function () { draft.memo = this.value; });
    $('wr-save').addEventListener('click', function () {
      if (!draft.reason) { toast('理由を選んでください'); return; }
      if (isEdit) {
        saveBoard(S.real.route || [],
          applyReturnReason_(S.real.movements || [], editItem.ref, draft.reason, draft.memo), $('wr-save'));
      } else {
        saveBoard(S.real.route || [],
          buildWarehouseReturnMovements_(S.real.movements || [],
            { returnReason: draft.reason, memo: draft.memo, vehicleOrDriver: col.driver || col.vehicleId }, anchor),
          $('wr-save'));
      }
    });
  }

  function openSupplyTaskForm(col, anchor) {
    OperatorApi.getAddCandidates(S.viewDate, col.vehicleId).then(captureServerBuild_).then(function (res) {
      var cands = (res && res.ok && res.linen) ? res.linen : [];
      var listHtml = cands.length
        ? '<div class="cand-list">' + cands.map(function (c, i) {
            return '<button class="cand-item cand-pick" data-i="' + i + '">' +
              '<div class="cand-route">「' + esc(c.propertyCode || '') + '」へリネンを搬入</div></button>'; }).join('') + '</div>'
        : '<div class="lane-empty">搬入できる物件の候補はありません（清掃が終わった物件は出ません）</div>';
      openSheet('<div class="sheet-head"><div class="sheet-title">リネン搬入を追加</div>' +
        '<button class="sheet-close" id="x">閉じる</button></div>' +
        '<div class="sheet-sub">まだ清掃が終わっていない物件だけ出ます。</div>' + listHtml);
      $('x').addEventListener('click', closeSheet);
      Array.prototype.forEach.call($('sheet').querySelectorAll('.cand-pick'), function (btn) {
        btn.addEventListener('click', function () {
          var c = cands[Number(btn.dataset.i)]; if (!c) return;
          var movements = buildSupplyTaskMovements_(S.real.movements || [],
            { propertyCode: c.propertyCode, vehicleOrDriver: col.driver || col.vehicleId }, anchor);
          saveBoard(S.real.route || [], movements, null);
        });
      });
    }).catch(function () { toast('候補を取得できませんでした'); });
  }

  function quickOrderStop(st, btn) {
    var route = applyStopEdit_(S.real.route || [], st._ref, LINEN_ORDERED, st.memo || '');
    saveBoard(route, S.real.movements || [], btn);
  }

  function moveStop(st, dir, btn) {
    var cur = S.real.route || [];
    var route = reorderStops_(cur, st._ref, dir);
    if (route === cur) return;   // 端：変化なし
    saveBoard(route, S.real.movements || [], btn);
  }

  function saveLegs(legs) {
    OperatorApi.saveTransportLeg(S.viewDate, legs, S.model.legsUpdatedAt).then(function (res) {
      if (res && res.ok) { toast('移動を保存'); return reloadAfterSave_(true); }
      if (res && res.error === 'conflict') { toast('他の人が先に保存しました。再読込します'); return reloadAfterSave_(true); }
      toast('保存できませんでした', 'error'); return reloadAfterSave_(true);
    }).catch(function () { toast('通信エラー'); reloadAfterSave_(true); });
  }

  function openSheet(html) {
    $('sheet').innerHTML = html;
    $('sheet-backdrop').hidden = false;
  }

  function closeSheet() { $('sheet-backdrop').hidden = true; $('sheet').innerHTML = ''; }

  function propCardHtml(propName, propCode) {
    var g = findGeoProp_(S.geo || [], propName, propCode);
    var lines = [];
    lines.push('<span class="k">物件</span>' + esc(propName || propCode || '—'));
    if (g) {
      if (g.area)     lines.push('<span class="k">エリア</span>' + esc(g.area));
      if (g.address)  lines.push('<span class="k">住所</span>' + esc(g.address));
      if (g.assignee) lines.push('<span class="k">担当</span>' + esc(g.assignee));
      if (g.status)   lines.push('<span class="k">進捗</span>' + esc(g.status));
      if (g.linen)    lines.push('<span class="k">リネン</span><span class="linen-pill">' + esc(g.linenStatus || g.linen) + '</span>');
    } else {
      lines.push('<span class="k" style="color:var(--muted)">物件情報の追加データは取得できませんでした</span>');
    }
    return '<div class="prop-card">' + lines.join('<br>') + '</div>';
  }

  function linenBlockHtml(propCode) {
    var t = (S.model.linenTasks || []).filter(function (x) { return String(x.propCode || '').trim() === String(propCode).trim(); })[0];
    var state = t ? t.status : '';
    var label = state === LINEN_DONE ? '搬入済み' : (state === LINEN_ORDERED ? '指示済み' : '未指示');
    return '<div class="sheet-sec-title">リネン搬入（指示→完了）</div>' +
      '<div style="font-size:0.84rem">現在：<b>' + esc(label) + '</b></div>' +
      '<div class="linen-actions">' +
      '<button class="order" data-linen="order">搬入を指示</button>' +
      '<button class="done" data-linen="done">搬入完了</button>' +
      '</div>';
  }

  function openStopSheet(v, st) {
    var html =
      '<div class="sheet-head"><div class="sheet-title">' + esc(v.name) + ' / 物件〔' + esc(st.propName || '—') + '〕</div>' +
      '<button class="sheet-close" id="x">閉じる</button></div>' +
      '<div class="sheet-sub">清掃：' + esc(st.cleaner || '未割当') + '</div>' +

      propCardHtml(st.propName, st.propName) +

      '<div class="sheet-sec-title">状態</div><div class="opt-grid" id="status-grid">' +
      STOP_STATUS.map(function (s) {
        return '<button class="opt-btn' + (st.status === s.id ? ' selected' : '') +
          '" data-status="' + esc(s.id) + '">' + esc(s.label) + '</button>';
      }).join('') + '</div>' +

      '<div class="field-label">停車メモ（この停車だけの自由記入）</div>' +
      '<textarea class="full" id="memo" placeholder="例：自販機あたりに止めて／ここに15個">' + esc(st.memo || '') + '</textarea>' +

      (st.linen ? linenBlockHtml(st.propName) : '') +

      '<div class="deferred-note">ドライバー入替・同乗者の変更は、候補の API（getOperatorCandidates）が入ったあとに開放します。</div>' +
      '<div class="conflict" id="conflict" hidden></div>' +
      '<button class="save-btn" id="save">保存</button>';
    openSheet(html);

    var draft = { status: st.status, memo: st.memo || '' };
    $('x').addEventListener('click', closeSheet);
    bindToggleGrid('status-grid', 'status', function (val) { draft.status = val; }, true);
    $('memo').addEventListener('input', function () { draft.memo = this.value; });

    if (st.linen) {
      Array.prototype.forEach.call($('sheet').querySelectorAll('[data-linen]'), function (btn) {
        btn.addEventListener('click', function () {
          var kind = btn.getAttribute('data-linen');
          var driver = v.driver || '';
          var p = (kind === 'order')
            ? OperatorApi.orderLinenTask(S.viewDate, st.propName, driver)
            : OperatorApi.completeLinenTask(S.viewDate, st.propName);
          btn.disabled = true;
          p.then(function (res) {
            if (res && res.ok) { toast(kind === 'order' ? 'リネン搬入を指示' : 'リネン搬入を完了'); reloadAfterSave_(true).then(closeSheet); }
            else { toast(linenErr(res)); btn.disabled = false; }
          }).catch(function () { toast('通信エラー'); btn.disabled = false; });
        });
      });
    }

    $('save').addEventListener('click', function () {
      var route = applyStopEdit_(S.real.route || [], st._ref, draft.status, draft.memo);
      saveBoard(route, S.real.movements || [], $('save'));
    });
  }

  function linenErr(res) {
    if (!res) return '保存できませんでした';
    if (res.error === 'not_found') return '先に搬入を指示してください';
    if (res.error === 'unauthorized') return '管理者のみ操作できます';
    if (res.error === 'property_required') return '物件が指定されていません';
    return '保存できませんでした';
  }

  function openMovementSheet(existing) {
    var isEdit = !!existing;
    var targets = (S.model.vehicles || []).map(function (v) { return v.driver || v.name; })
      .filter(function (n) { return !!n; });
    (S.model.driverCandidates || []).forEach(function (d) { if (targets.indexOf(d) < 0) targets.push(d); });

    var draft = {
      index:           isEdit ? existing.index : undefined,
      vehicleOrDriver: isEdit ? existing.vehicleOrDriver : (targets[0] || ''),
      kind:            isEdit ? existing.kind : '',
      propCode:        isEdit ? existing.propCode : '',
      status:          isEdit ? existing.status : '',
      memo:            isEdit ? existing.memo : ''
    };

    var html =
      '<div class="sheet-head"><div class="sheet-title">' + (isEdit ? '動きを編集' : '電話指示（動きを追加）') + '</div>' +
      '<button class="sheet-close" id="x">閉じる</button></div>' +
      '<div class="sheet-sub">対象と動きを選ぶだけ。LINE は送らず画面で共有します。</div>' +

      '<div class="field-label">対象（車 / ドライバー）</div>' +
      '<select class="full" id="target">' +
      targets.map(function (t) {
        return '<option value="' + esc(t) + '"' + (t === draft.vehicleOrDriver ? ' selected' : '') + '>' + esc(t) + '</option>';
      }).join('') + '</select>' +

      '<div class="sheet-sec-title">動きの種類</div><div class="opt-grid" id="kind-grid">' +
      MOVEMENT_KINDS.map(function (k) {
        return '<button class="opt-btn' + (draft.kind === k ? ' selected' : '') + '" data-kind="' + esc(k) + '">' + esc(k) + '</button>';
      }).join('') + '</div>' +

      '<div class="field-label">物件コード（任意：リネン積込/搬入など）</div>' +
      '<input class="full" id="prop" value="' + esc(draft.propCode) + '" placeholder="任意">' +

      '<div class="sheet-sec-title">状態</div><div class="opt-grid" id="status-grid">' +
      STOP_STATUS.map(function (s) {
        return '<button class="opt-btn' + (draft.status === s.id ? ' selected' : '') + '" data-status="' + esc(s.id) + '">' + esc(s.label) + '</button>';
      }).join('') + '</div>' +

      '<div class="field-label">メモ（「物を渡す」の相手・物の説明など）</div>' +
      '<textarea class="full" id="memo" placeholder="例：先に向かって待機">' + esc(draft.memo) + '</textarea>' +

      '<div class="conflict" id="conflict" hidden></div>' +
      '<button class="save-btn" id="save" ' + (draft.kind ? '' : 'disabled') + '>保存</button>' +
      (isEdit ? '<button class="sheet-close" id="mv-del" style="width:100%;margin-top:0.5rem;padding:0.7rem;color:var(--red)">このタスクを消す（候補に戻す）</button>' : '');
    openSheet(html);

    $('x').addEventListener('click', closeSheet);
    if (isEdit) $('mv-del').addEventListener('click', function () {
      var i = draft.index;
      var movements = (S.real.movements || []).filter(function (m, k) { return k !== i; });
      saveBoard(S.real.route || [], movements, $('mv-del'));
    });
    $('target').addEventListener('change', function () { draft.vehicleOrDriver = this.value; });
    $('prop').addEventListener('input', function () { draft.propCode = this.value; });
    $('memo').addEventListener('input', function () { draft.memo = this.value; });
    bindToggleGrid('kind-grid', 'kind', function (val) { draft.kind = val; $('save').disabled = !draft.kind; syncPropField(); }, true);
    bindToggleGrid('status-grid', 'status', function (val) { draft.status = val; }, true);

    // 物件を持たない動き（駐車対応）を選んだら、物件コード欄を無効化して空にする。
    function syncPropField() {
      var prop = $('prop');
      if (!prop) return;
      if (kindUsesProp_(draft.kind)) {
        prop.disabled = false;
        prop.placeholder = '任意';
      } else {
        prop.value = ''; draft.propCode = '';
        prop.disabled = true;
        prop.placeholder = '駐車対応は物件なし（メモで指示）';
      }
    }
    syncPropField();   // 編集で開いたときの初期状態も反映する

    $('save').addEventListener('click', function () {
      if (!draft.kind) { toast('動きの種類を選んでください'); return; }
      var movements = upsertMovement_(S.real.movements || [], draft);
      saveBoard(S.real.route || [], movements, $('save'));
    });
  }

  function bindToggleGrid(gridId, attr, onPick, single) {
    var grid = $(gridId);
    if (!grid) return;
    Array.prototype.forEach.call(grid.querySelectorAll('[data-' + attr + ']'), function (btn) {
      btn.addEventListener('click', function () {
        var val = btn.getAttribute('data-' + attr);
        if (single) {
          Array.prototype.forEach.call(grid.querySelectorAll('.opt-btn'), function (b2) { b2.classList.remove('selected'); });
          btn.classList.add('selected');
        } else {
          btn.classList.toggle('selected');
        }
        onPick(val);
      });
    });
  }

  function saveBoard(route, movements, btn) {
    if (btn) btn.disabled = true;
    var crew = S.real.crew || [];
    OperatorApi.saveTaskLink(S.viewDate, crew, route, movements, S.real.updatedAt)
      .then(function (res) {
        if (res && res.ok) { toast('保存しました'); reloadAfterSave_(true).then(closeSheet); return; }
        if (res && res.error === 'conflict') {
          var el = $('conflict');
          if (el) {
            el.hidden = false;
            el.innerHTML = '⚠ ほかの人がさきほど変更しました。上書きせず、最新を読み込みます。';
          }
          setTimeout(function () { reloadAfterSave_(true).then(closeSheet); }, 1600);
          return;
        }
        if (res && res.error === 'unauthorized') { toast('管理者のみ保存できます'); if (btn) btn.disabled = false; return; }
        if (res && res.error === 'invalid_reason') { toast('戻る理由が不正です。選び直してください'); if (btn) btn.disabled = false; return; }
        if (res && (res.error === 'invalid_status' || res.error === 'invalid_kind')) { toast('値が不正です（' + res.error + '）'); if (btn) btn.disabled = false; return; }
        if (res && res.error === 'lead_mismatch') { toast('担当が合いません。最新を読み込みます'); reloadAfterSave_(true).then(closeSheet); return; }
        toast('保存できませんでした', 'error'); if (btn) btn.disabled = false;
      })
      .catch(function () { toast('通信エラー'); if (btn) btn.disabled = false; });
  }

  // ═══════════════════════════════════════════════════════════════════
  //  公開 API（init / setBoard / load / render …）
  // ═══════════════════════════════════════════════════════════════════
  function init(opts) {
    opts = opts || {};
    deps = {
      mount:       (opts.mount != null) ? opts.mount : null,
      getIdToken:  (typeof opts.getIdToken === 'function') ? opts.getIdToken : null,
      apiBase:     String(opts.apiBase == null ? '' : opts.apiBase),
      onAfterSave: (typeof opts.onAfterSave === 'function') ? opts.onAfterSave : null,
      onDraftChange: (typeof opts.onDraftChange === 'function') ? opts.onDraftChange : null
    };
    S = freshState_();
    return deps;
  }
  function getDeps_() { return deps; }
  function getState_() { return S; }
  function getModel_() { return S.model; }

  // 日付が変わったら②の下書き（移動・運転者・乗せる人・車の追加外し）を作り直す（持ち越さない）。
  function discardDraftForDateChange_() {
    S.draft = null; S.baseline = null; S.moveOrigin = {}; clearUndo_();
    S.draftDrivers = {}; S.carry = {}; S.draftNotes = {}; S.driverBaseline = {}; S.carryBaseline = {}; S.notesBaseline = {};
    S.candidates = null; S.driverWarnings = []; S.vehicleOps = []; S.openCars = {};
  }

  // 未反映の下書き（移動・運転者・乗せる人・車の追加外し）があるか（日付切り替えの破棄確認に使う）。
  function hasUnreflected_() {
    var dirty = !!(S.draft && S.baseline && draftDiff_(S.draft, S.baseline).dirty);
    return dirty || allVehicleChanges_().length > 0;
  }

  // 取得済みのボード（operator が渡す）でモデルを組んで描画する。viewDate が変わったら下書きを作り直す。
  // 返り値は S.model（operator は①の描画に使い回す＝二重取得しない）。
  function setBoard(opts) {
    opts = opts || {};
    var dateChanged = (opts.viewDate != null && opts.viewDate !== S.viewDate);
    if (opts.viewDate != null) S.viewDate = opts.viewDate;
    if (dateChanged) discardDraftForDateChange_();
    if (opts.geo !== undefined) S.geo = opts.geo;
    S.real = opts.real;
    rebuildVehicleBaseline_();
    var cands = opts.candidates || buildDerivedCandidates_(opts.real);
    S.candidates = cands;
    S.model = boardFromReal_(opts.real, cands);
    S.boardFetchedAt = (typeof Date !== 'undefined') ? new Date() : null;
    render();
    return S.model;
  }

  // board 用：自分で getOperatorBoard＋候補を読み込んで描画する（operator は setBoard を使う）。
  function publicLoad(date) {
    if (date != null) S.viewDate = date;
    return Promise.all([
      OperatorApi.getBoard(S.viewDate),
      OperatorApi.getCandidates(S.viewDate)
    ]).then(function (arr) {
      var board = arr[0], cand = arr[1];
      if (board && board.ok === false) { renderBoardError_(board.error); return null; }
      var processed = candidatesFromApi_(cand);
      return setBoard({ real: board, candidates: processed, geo: S.geo, viewDate: S.viewDate });
    });
  }

  // ②のレーン全体を描画する（タイムライン＋追加外し帯＋下書き帯＋運転者警告）。
  function render() {
    if (!S.model) return;
    renderTimeline(S.model);
    renderVehicleOpsBar_();
    renderDraftBar_();
    renderDriverWarnings_();
    notifyDraftChange_();
  }

  // 読み込みに失敗したとき（unauthorized 等）、マウント内に短い案内を出す。
  function renderBoardError_(error) {
    var root = $('timeline') || deps.mount;
    if (!root) return;
    var msg = (error === 'unauthorized')
      ? 'この②（ドライバー・移動）は管理者（IsAdmin）のみ利用できます。'
      : 'ドライバー・移動を読み込めませんでした（' + esc(String(error || 'エラー')) + '）。';
    root.innerHTML = '<div class="lane-empty">' + msg + '</div>';
  }

  // ═══════════════════════════════════════════════════════════════════
  //  公開（ブラウザ＝window.OperatorBoard／Node＝module.exports）
  // ═══════════════════════════════════════════════════════════════════
  var api = {
    // 公開メソッド
    init: init, getDeps_: getDeps_, getState_: getState_, getModel_: getModel_,
    setBoard: setBoard, load: publicLoad, render: render,
    renderDraftBar_: renderDraftBar_, renderTimeline: renderTimeline,
    hasUnreflected_: hasUnreflected_, discardDraftForDateChange_: discardDraftForDateChange_,
    closeSheet: closeSheet, reloadAfterSave_: reloadAfterSave_,
    // 定数
    STOP_STATUS: STOP_STATUS, MOVEMENT_KINDS: MOVEMENT_KINDS, NO_PROP_KINDS: NO_PROP_KINDS,
    WAREHOUSE_RETURN_REASONS: WAREHOUSE_RETURN_REASONS, CLEANER_COLORS: CLEANER_COLORS,
    // stage2 純関数
    legCardText_: legCardText_, cleanerColorIndex_: cleanerColorIndex_, cleanerColor_: cleanerColor_,
    driverChoices_: driverChoices_, vehicleOrderIds_: vehicleOrderIds_,
    anchorAfterItem_: anchorAfterItem_, chainAnchors_: chainAnchors_, applyRowAnchor_: applyRowAnchor_,
    buildBatchPayload_: buildBatchPayload_,
    captureServerBuild_: captureServerBuild_,
    renderDriverWarnings_: renderDriverWarnings_,
    renderServerBuild_: renderServerBuild_,
    buildDerivedCandidates_: buildDerivedCandidates_,
    candidatesFromApi_: candidatesFromApi_,
    deriveAttention_: deriveAttention_,
    boardFromReal_: boardFromReal_,
    applyStopEdit_: applyStopEdit_,
    reorderStops_: reorderStops_,
    upsertMovement_: upsertMovement_,
    findGeoProp_: findGeoProp_,
    normalizeAssignments_: normalizeAssignments_,
    buildCleanerLanes_: buildCleanerLanes_,
    normalizeLegs_: normalizeLegs_,
    buildLegLanes_: buildLegLanes_,
    applyLegDriver_: applyLegDriver_,
    classifyMovementKind_: classifyMovementKind_,
    driverColor_: driverColor_,
    assignTiers_: assignTiers_,
    buildOverviewModel_: buildOverviewModel_,
    renderOverview_: renderOverview_,
    stopCardText_: stopCardText_,
    movementCardText_: movementCardText_,
    taskTypeClass_: taskTypeClass_,
    shortPropName_: shortPropName_,
    vehicleLabelParts_: vehicleLabelParts_,
    isDebug_: isDebug_,
    sameNameSet_: sameNameSet_,
    buildDriverChanges_: buildDriverChanges_,
    normalizeVehicleMaster_: normalizeVehicleMaster_,
    swapAdjacent_: swapAdjacent_,
    availableVehiclesToAdd_: availableVehiclesToAdd_,
    normalizeVehicleOp_: normalizeVehicleOp_,
    mergeVehicleChanges_: mergeVehicleChanges_,
    formatDriverWarning_: formatDriverWarning_,
    vehicleRemoveErrorText_: vehicleRemoveErrorText_,
    warehouseReturnCardText_: warehouseReturnCardText_,
    applyWarehouseReturn_: applyWarehouseReturn_,
    stopToItem_: stopToItem_,
    moveToItem_: moveToItem_,
    legToItem_: legToItem_,
    readAnchor_: readAnchor_,
    buildVehicleTimeline_: buildVehicleTimeline_,
    mergeTimelineItems_: mergeTimelineItems_,
    normalizeTimeline_: normalizeTimeline_,
    emptyVehicleColumn_: emptyVehicleColumn_,
    mergeActiveVehicles_: mergeActiveVehicles_,
    canAddTask_: canAddTask_,
    buildSupplyTaskMovements_: buildSupplyTaskMovements_,
    buildWarehouseReturnMovements_: buildWarehouseReturnMovements_,
    applyReturnReason_: applyReturnReason_,
    applyInitAnchors_: applyInitAnchors_,
    buildDraftFromTimeline_: buildDraftFromTimeline_,
    cloneDraft_: cloneDraft_,
    draftOwnerOf_: draftOwnerOf_,
    draftRemoveKey_: draftRemoveKey_,
    draftPlace_: draftPlace_,
    draftReorder_: draftReorder_,
    buildMovePool_: buildMovePool_,
    groupCandsByCleaner_: groupCandsByCleaner_,
    interleaveCleanerMoves_: interleaveCleanerMoves_,
    draftDiff_: draftDiff_,
    buildCarrierMap_: buildCarrierMap_,
    partitionCandsByCarried_: partitionCandsByCarried_,
    draftMoveWithOrigin_: draftMoveWithOrigin_,
    draftRestoreOrigin_: draftRestoreOrigin_,
    draftChangeSummary_: draftChangeSummary_,
    stopRefMap_: stopRefMap_,
    ensureDraft_: ensureDraft_,
    renderVehicleOpsBar_: renderVehicleOpsBar_,
    openAddVehicleSheet_: openAddVehicleSheet_,
    removeVehicleFromDay_: removeVehicleFromDay_,
    moveVehicle_: moveVehicle_,
    doInitTimeline: doInitTimeline,
    selectDriver_: selectDriver_,
    rebuildVehicleBaseline_: rebuildVehicleBaseline_,
    effectiveDriverOf_: effectiveDriverOf_,
    vehicleVids_: vehicleVids_,
    currentDriverChanges_: currentDriverChanges_,
    allVehicleChanges_: allVehicleChanges_,
    vehiclesBlockingReflect_: vehiclesBlockingReflect_,
    vehicleNameMap_: vehicleNameMap_,
    addVehicleOp_: addVehicleOp_,
    removeVehicleOp_: removeVehicleOp_,
    vehiclePending_: vehiclePending_,
    openDriverPicker_: openDriverPicker_,
    setVehicleDriver_: setVehicleDriver_,
    setVehicleNotes_: setVehicleNotes_,
    effectiveNotesOf_: effectiveNotesOf_,
    afterDraftChange_: afterDraftChange_,
    renderCarCard_: renderCarCard_,
    carCleaners_: carCleaners_,
    toggleCarOpen_: toggleCarOpen_,
    renderGap_: renderGap_,
    renderTaskRow_: renderTaskRow_,
    openTimelineItemByKey_: openTimelineItemByKey_,
    openTimelineItem: openTimelineItem,
    doReflect_: doReflect_,
    flagUndo_: flagUndo_,
    clearUndo_: clearUndo_,
    driverOfVid_: driverOfVid_,
    carriedCleanersOf_: carriedCleanersOf_,
    itemFromCand_: itemFromCand_,
    openMovePool_: openMovePool_,
    renderPoolSheet_: renderPoolSheet_,
    openCarrySheet_: openCarrySheet_,
    applyCarry_: applyCarry_,
    findCand_: findCand_,
    anchorForDraftEnd_: anchorForDraftEnd_,
    openLegItemSheet: openLegItemSheet,
    openWarehouseReturnForm: openWarehouseReturnForm,
    openSupplyTaskForm: openSupplyTaskForm,
    quickOrderStop: quickOrderStop,
    moveStop: moveStop,
    saveLegs: saveLegs,
    openSheet: openSheet,
    propCardHtml: propCardHtml,
    linenBlockHtml: linenBlockHtml,
    openStopSheet: openStopSheet,
    linenErr: linenErr,
    openMovementSheet: openMovementSheet,
    bindToggleGrid: bindToggleGrid,
    saveBoard: saveBoard,
    esc: esc,
    toast: toast,
    statusMeta: statusMeta,
    kindUsesProp_: kindUsesProp_,
    // テスト用フック
    __test: {
      OperatorApi: OperatorApi,
      setApi:   function (a) { OperatorApi = a; api.__test.OperatorApi = a; },
      getApi:   function () { return OperatorApi; },
      getState: function () { return S; },
      setState: function (o) { for (var k in o) S[k] = o[k]; return S; },
      reset:    function () { S = freshState_(); return S; },
      freshState: freshState_,
      doReflect_: doReflect_,
      moveVehicle_: moveVehicle_,
      ensureDraft_: ensureDraft_,
      setIdToken: function (t) { deps.getIdToken = function () { return t; }; },
      setApiBase: function (u) { deps.apiBase = u; }
    }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.OperatorBoard = api;

})(typeof window !== 'undefined' ? window : null);
