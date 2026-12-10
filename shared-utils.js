// shared-utils.js — 全画面で共通に使う純関数の土台。
//
// 設計の正本：cleaninghub `docs/plans/2026-12-10-ui-unification-guide.md`（§2）。
//   - 日付・時刻は「共有ユーティリティ1本（fmtDate／fmtTime／fmtClock、JST・24時間）」に寄せる（§2-4）。
//   - 清掃員の色は「名前から決める固定パレット。乱数にしない」（§2-1）。
//   - 状態語は1系統に統一し、タスク種類も正本の言葉を持つ（§2-2）。
//
// このファイルは「土台」で、既存画面（operator/board/pc-admin/driver/cleaner）は読み込まない。
// 読み込まない限り何も変わらない。各画面はこの後それぞれのバッチの中で取り込む。
//
// 公開リポジトリのため、社内情報（物件名・住所・個人名など）は入れない。例示も持たない。
//
// ブラウザでは window.SharedUtils、Node（テスト）では module.exports として同じ API を公開する。

(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SharedUtils = api;
})(this, function () {
  'use strict';

  var JST_OFFSET_MS = 9 * 60 * 60 * 1000; // 日本標準時は常に UTC+9（夏時間なし）

  // 入力（Date / ISO文字列 / ミリ秒）を Date にする。不正なら null。
  function toDate_(input) {
    if (input == null || input === '') return null;
    var d = (input instanceof Date) ? input : new Date(input);
    return isNaN(d.getTime()) ? null : d;
  }

  // Date を JST の各要素に分解する（ホストのタイムゾーンに依存しない）。
  function jstParts_(d) {
    var j = new Date(d.getTime() + JST_OFFSET_MS);
    return {
      y: j.getUTCFullYear(), mo: j.getUTCMonth() + 1, d: j.getUTCDate(),
      h: j.getUTCHours(), mi: j.getUTCMinutes(), s: j.getUTCSeconds()
    };
  }

  function pad2_(n) { return ('0' + n).slice(-2); }

  // ── 日付・時刻（JST・24時間）──────────────────────────────────────

  var WEEK = ['日', '月', '火', '水', '木', '金', '土'];

  // 'yyyy-mm-dd' → 'yyyy-mm-dd(曜)'。形が違えばそのまま返す（operator の fmtDateLabel 互換）。
  function fmtDate(ymdStr) {
    if (ymdStr == null) return '';
    var s = String(ymdStr);
    var p = s.split('-');
    if (p.length !== 3) return s;
    var d = new Date(+p[0], +p[1] - 1, +p[2]); // 日付のみはローカル生成で曜日が正しく出る
    if (isNaN(d.getTime())) return s;
    return s + '(' + WEEK[d.getDay()] + ')';
  }

  // 時刻 → JST の 'HH:mm'。不正・空は ''。
  function fmtTime(input) {
    var d = toDate_(input);
    if (!d) return '';
    var p = jstParts_(d);
    return pad2_(p.h) + ':' + pad2_(p.mi);
  }

  // 時刻 → JST の 'HH:mm:ss'。不正・空は ''。
  function fmtClock(input) {
    var d = toDate_(input);
    if (!d) return '';
    var p = jstParts_(d);
    return pad2_(p.h) + ':' + pad2_(p.mi) + ':' + pad2_(p.s);
  }

  // 時刻 → JST の 'yyyy-mm-dd'。不正・空は ''。
  function ymd(input) {
    var d = toDate_(input);
    if (!d) return '';
    var p = jstParts_(d);
    return p.y + '-' + pad2_(p.mo) + '-' + pad2_(p.d);
  }

  // ── 清掃員の色（名前→固定色。乱数にしない）────────────────────────
  // shared-ui.css の --cleaner-1 … --cleaner-N / .u-cleaner-1 … に対応。

  var CLEANER_PALETTE_SIZE = 8;

  // 文字列の安定ハッシュ（djb2）。同じ名前は常に同じ値。
  function hash_(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h;
  }

  // 名前 → 1..CLEANER_PALETTE_SIZE の固定番号。空名は 0（色なし）。
  function cleanerColorIndex(name) {
    var s = (name == null) ? '' : String(name).trim();
    if (!s) return 0;
    return (hash_(s) % CLEANER_PALETTE_SIZE) + 1;
  }

  // 名前 → CSS クラス名（'u-cleaner-N'）。空名は ''。
  function cleanerColorClass(name) {
    var i = cleanerColorIndex(name);
    return i ? ('u-cleaner-' + i) : '';
  }

  // 名前 → CSS 変数参照（'var(--cleaner-N)'）。空名は ''。
  function cleanerColorVar(name) {
    var i = cleanerColorIndex(name);
    return i ? ('var(--cleaner-' + i + ')') : '';
  }

  // ── 状態語（1系統に統一）／タスク種類の正本 ───────────────────────
  // ガイド §2-2。pc-admin の「問題」は共通語＋その画面だけの追加状態として残す。

  var STATUS_KEYS = ['todo', 'assigned', 'moving', 'arrived', 'done', 'problem'];
  var STATUS_LABELS = {
    todo: '未指示', assigned: '指示済み', moving: '移動中',
    arrived: '到着', done: '完了', problem: '問題'
  };
  function statusLabel(key) { return STATUS_LABELS[key] || ''; }

  var TASK_TYPE_KEYS = ['move', 'return', 'linen'];
  var TASK_TYPE_LABELS = { move: '移動タスク', return: '倉庫に戻る', linen: 'リネン搬入' };
  function taskTypeLabel(key) { return TASK_TYPE_LABELS[key] || ''; }

  // ── 物件名の短縮表示 ──────────────────────────────────────────────
  // 物件名から表示に不要な注記を落として短くする。
  //   - 【…】／(…)／（…）（全角・半角のかっこ内）
  //   - 「Max数字」「（旅館業）」などの定員・業態の注記
  // 前後と連続する空白を整える。全部削って空になったら元の名前を返す（安全側）。
  function shortPropertyName(name) {
    if (name == null) return '';
    var orig = String(name);
    var s = orig
      .replace(/【[^】]*】/g, '')        // 【…】
      .replace(/[（(][^）)]*[）)]/g, '') // （…） / (…)
      .replace(/Max\s*\d+/gi, '')        // Max6 などの定員注記
      .replace(/\s+/g, ' ')              // 連続する空白を1つに
      .trim();
    return s || orig;
  }

  // ── 車の表示ラベル ────────────────────────────────────────────────
  // 車名があれば主表示＝車名、補助（小さく添える）＝vehicleId。
  // 車名が無ければ主表示に vehicleId を使う。表示用の {primary, secondary} を返す。
  function vehicleLabel(v) {
    v = v || {};
    var name = (v.vehicleName == null) ? '' : String(v.vehicleName).trim();
    var id = (v.vehicleId == null) ? '' : String(v.vehicleId).trim();
    if (name) return { primary: name, secondary: id };
    return { primary: id, secondary: '' };
  }

  return {
    // 日付・時刻（JST・24時間）
    fmtDate: fmtDate,
    fmtTime: fmtTime,
    fmtClock: fmtClock,
    ymd: ymd,
    // 清掃員の色（名前→固定色）
    CLEANER_PALETTE_SIZE: CLEANER_PALETTE_SIZE,
    cleanerColorIndex: cleanerColorIndex,
    cleanerColorClass: cleanerColorClass,
    cleanerColorVar: cleanerColorVar,
    // 状態語・タスク種類の正本
    STATUS_KEYS: STATUS_KEYS,
    statusLabel: statusLabel,
    TASK_TYPE_KEYS: TASK_TYPE_KEYS,
    taskTypeLabel: taskTypeLabel,
    // 表示整形
    shortPropertyName: shortPropertyName,
    vehicleLabel: vehicleLabel
  };
});
