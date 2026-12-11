// operator-board.js — オペレーター②（ドライバー・移動）の共通モジュール。
//
// 段階2（docs/plans/2026-12-11-board-driver-section.md §6#8・§10）：
//   operator.html の②から「DOM にも S/CFG にも触らない純関数」だけを切り出す。
//   オペレーター画面と管理ボードの両方がこのモジュールを読み込んで使う（別実装を作らない）。
//   描画・API・状態（S）を伴う部分は後段（段階3）で移す。ここでは純関数＋依存注入の窓口だけ。
//
// 使い方（ブラウザ）：<script src="operator-board.js"> を読み込むと window.OperatorBoard に生える。
//   起動時に OperatorBoard.init({ mount, getIdToken, apiBase }) で依存を渡す（段階2 では保持のみ）。
// 使い方（Node テスト）：require('./operator-board.js') で純関数を直接テストする。
//
// 実装は operator.html から「そのまま」移設している（見た目も動きも変えないため）。

'use strict';

(function (root) {

  // ── 依存注入（段階2 では保存するだけ。描画・API は後段で使う）────────────
  var deps = { mount: null, getIdToken: null, apiBase: '' };
  function init(opts) {
    opts = opts || {};
    deps = {
      mount:      (opts.mount != null) ? opts.mount : null,
      getIdToken: (typeof opts.getIdToken === 'function') ? opts.getIdToken : null,
      apiBase:    String(opts.apiBase == null ? '' : opts.apiBase)
    };
    return deps;
  }
  function getDeps_() { return deps; }

  // ── 純関数（operator.html から移設・実装不変）──────────────────────────

  // 移動タスクのカード文（2行表示の本文：上＝出発地 → 下＝到着先、待ちは注記を付ける）。
  function legCardText_(cleaner, fromPlace, toPlace, dependsOn) {
    var base = (cleaner || '') + '：' + (fromPlace || '') + ' → ' + (toPlace || '');
    return dependsOn ? (base + '（清掃が終わりしだい出発）') : base;
  }

  // 清掃員ごとの色（名前から固定で決める。乱数にしない＝開くたびに同じ色）。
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

  // 運転者の選択肢（見出しの運転者名タップで出す一覧）。今の運転者を先頭に、一意化して current を付ける。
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

  // タイムライン（レーン）の表示順の vehicleId 配列（並び順 ◀ ▶・saveVehicleOrder に渡す「全順序」）。
  function vehicleOrderIds_(timeline) {
    return (timeline || []).map(function (c) { return String(c && c.vehicleId || '').trim(); }).filter(Boolean);
  }

  // 直前タスクの「後ろ」を指すアンカー（先頭＝head）。押し出し式の順番づけに使う。
  function anchorAfterItem_(prev, sub) {
    if (!prev) return { type: 'head', ref: '', sub: sub || 1 };
    return { type: prev.kind, ref: prev.ref, sub: sub || 1 };
  }

  // 列内のアイテム列を先頭から順にアンカーでつなぐ（先頭=head、以降は直前の後ろ）。
  function chainAnchors_(items) {
    var prev = null;
    return (items || []).map(function (it) {
      var a = anchorAfterItem_(prev);
      prev = it;
      return { key: it.key, kind: it.kind, ref: it.ref, anchor: a };
    });
  }

  // 生データ1行にアンカー／持ち主／seq を当て込んだ新しい行（source=manual）。元は壊さない。
  function applyRowAnchor_(row, anchor, owner, ownerField, seq) {
    var c = {}; for (var k in row) if (Object.prototype.hasOwnProperty.call(row, k)) c[k] = row[k];
    c.anchorType = anchor.type; c.anchorRef = anchor.ref; c.anchorSub = anchor.sub; c.source = 'manual';
    if (owner != null && owner !== '') c[ownerField] = owner;
    if (seq != null) c.seq = seq;
    return c;
  }

  // 下書き（columns[]）を saveOperatorBatch の payload に翻訳する。
  //  - 各列を chainAnchors_ で正規化（先頭=head、以降は直前タスクの後ろ＝押し出し式の順番）。
  //  - レッグ＝driver・seq（列内のレッグ順 1..N。ドライバー画面は seq 順）／動き＝vehicleOrDriver。
  //  - 下書きで消したタスク（baseline にあって draft に無い）は配列から除く＝削除。
  //  - 下書きに出ていないタスク（どの列にも無い orphan）はそのまま温存（勝手に消さない）。
  //  - 新規候補（key が 'cand:…'）は新しいレッグ行として足す（legId 空＝GAS が採番）。
  //  payload は assignments を含めない（下書きは担当を変えないため。lead_mismatch も避ける）。
  function buildBatchPayload_(draft, baseline, real, driverChanges) {
    draft = draft || { columns: {}, items: {}, order: [] };
    real = real || {};
    var driverOfCol = {};
    (real.vehicles || []).forEach(function (v) {
      var id = String(v.vehicleId || '').trim();
      if (id && driverOfCol[id] == null) driverOfCol[id] = String(v.driver || '').trim();
    });
    // 運転者を変える車は、その列のレッグの持ち主（driver）も新しい運転者に合わせる（列ごと一貫させる）。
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
      else if (baseKeys[key]) return;      // 下書きで削除
      else movements.push(m);              // 下書き外＝温存
    });
    var legs = [];
    (real.legs || []).forEach(function (l) {
      var key = 'leg:' + String(l.legId == null ? '' : l.legId).trim();
      if (anchorByKey[key]) legs.push(applyRowAnchor_(l, anchorByKey[key], ownerByKey[key], 'driver', legSeqByKey[key]));
      else if (baseKeys[key]) return;
      else legs.push(l);
    });
    Object.keys(draft.items).forEach(function (key) {
      if (key.indexOf('cand:') !== 0 || !anchorByKey[key]) return;   // 新規候補で、どこかの列に入っているものだけ
      var it = draft.items[key], a = anchorByKey[key];
      legs.push({ legId: '', cleaner: it.cleaner || '', fromPlace: it.fromPlace || '', toPlace: it.toPlace || '',
        driver: ownerByKey[key] || '', seq: legSeqByKey[key] || 0, status: '', memo: '',
        dependsOn: it.waiting ? 'auto' : '', source: 'manual',
        anchorType: a.type, anchorRef: a.ref, anchorSub: a.sub });
    });
    var payload = { taskLink: { crew: real.crew || [], route: real.route || [], movements: movements }, legs: legs };
    if (driverChanges && driverChanges.length) payload.driverChanges = driverChanges;   // 運転者・乗せる人の変更
    return payload;
  }

  // ── 公開（ブラウザ＝window.OperatorBoard／Node＝module.exports）────────────
  var api = {
    init:              init,
    getDeps_:          getDeps_,
    legCardText_:      legCardText_,
    CLEANER_COLORS:    CLEANER_COLORS,
    cleanerColorIndex_: cleanerColorIndex_,
    cleanerColor_:     cleanerColor_,
    driverChoices_:    driverChoices_,
    vehicleOrderIds_:  vehicleOrderIds_,
    anchorAfterItem_:  anchorAfterItem_,
    chainAnchors_:     chainAnchors_,
    applyRowAnchor_:   applyRowAnchor_,
    buildBatchPayload_: buildBatchPayload_
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.OperatorBoard = api;

})(typeof window !== 'undefined' ? window : null);
