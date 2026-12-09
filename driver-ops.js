// driver-ops.js — ドライバー画面の「指示・進捗ボタン・タイムライン」セクション
//
// 既存の driver.js（閲覧専用）は触らず、新しいセクションだけをこのファイルで足す。
// 設定フラグ CFG.DRIVER_OPS_UI === true のときだけ描画する（既定 off なら
// いまの閲覧専用画面と完全に同じ見た目のまま＝このファイルは何もしない）。
//
// ボタンは「出発」「到着」の2つだけ（段階2・契約 2026-12-09）。どの種類の指示でも同じ2つを出す。
// 出発＝指示済み→移動中。到着＝移動中→（サーバーが自動で）完了。ドライバーは「完了」を送らない。
// カードの状態表示は 指示済み → 移動中 → 完了 の3段階（到着の中間表示は出さない）。
// リネン搬入の指示でも専用ボタンは作らず、到着（＝完了）で進捗ボードに『リネン搬入済み』が反映される。
// 指示カードに物件情報（略称・住所・リネン状態）・地図ボタン・同日インを出す。
//
// ── 実 API 契約（DispatchHub `docs/reports/2026-12-08-driver-api-contract.md`。idToken 毎回）──
//   getMyDriverOps(date)
//     → { ok, date, driver, cars:[ { vehicleId, slot, vehicleName, areaCode, location, nextMoveAt,
//           stops:[ { taskKey:'route:V:AM:2', stopSeq, uid, propertyName, status, memo,
//                     property:{address}, lat, lng, sameDayIn, linen:{status,assignedDriver}|null, updatedAt } ],
//           movements:[ { taskKey:'move:MV-1', kind, instruction, propertyCode, status, lat, lng, updatedAt } ] } ],
//           linenTasks:[ { propertyCode, status, orderedBy, orderedAt, doneAt } ] }
//     ※ 権限＝認証済みスタッフ（IsAdmin 不要）。自分が運転者の車だけ。暗証番号等の機微列は返さない。
//   driverAdvanceTask(taskKey, toStatus, expectedUpdatedAt)   ※ date も送る
//     → { ok, taskKey, status, updatedAt, linenCompleted } / {ok:false,error:'conflict',currentUpdatedAt}
//        / invalid_transition（現在値つき）/ forbidden / not_found / bad_request / lock_timeout
//     ※ 1段階ずつ前進のみ。楽観ロック＝expectedUpdatedAt は必須（対象1行の UpdatedAt）。
//   ドライバー向けエンドポイントは段階5で backend 実装（ブランチ feat/driver-ops-api）。
//
// 表示整形・リクエスト組み立て・レスポンス正規化は純関数に切り出して Node でテストする。
// API 層も makeApi_（fetch を注入）で Node からテストできる。

(function () {
  'use strict';

  // URL リンク化は operator 画面と共通の linkify.js を使う（Node ではテスト用に require、
  // ブラウザでは linkify.js が先に読み込まれて window.Linkify を公開している）。
  var Linkify = (typeof require === 'function') ? require('./linkify.js')
              : (typeof window !== 'undefined' ? window.Linkify : null);
  function linkify_(text) {
    return Linkify ? Linkify.linkifyUrls(text) : esc_(text);
  }

  // ── 定数（指示・状態）────────────────────────────────────────────

  var INSTRUCTION_LABELS = {
    move_prop: '物件へ移動', pick_up: '清掃員を乗せる', drop_off: '清掃員を下ろす',
    wait_near: '近くで待機', to_depot: '倉庫に戻る', linen_load: 'リネン積込',
    linen_in: 'リネン搬入', linen_collect: 'リネン回収', trash: 'ゴミ回収',
    laundry: 'コインランドリー', shopping: '買い物', gas: 'ガソリン',
    check: 'チェック', key_code: '鍵・コード受け渡し', finish: '業務終了'
  };
  function instructionLabel_(id) { return INSTRUCTION_LABELS[id] || String(id || ''); }

  // 状態：内部キー ⇔ 線上の値（backend の Status・日本語）。'' は未指示＝plan（予定）。
  // 段階2：ドライバーが進められるのは 指示済み（出発可）・移動中（到着可）だけ。到着＝完了は
  // サーバー側で自動のため、到着/完了は「済み」扱い（current にしない）。
  var ACTIONABLE = { assigned: true, moving: true };   // ドライバーが進められる状態
  var KEY_TO_WIRE = { plan: '', assigned: '指示済み', moving: '移動中', arrived: '到着', done: '完了' };
  var WIRE_TO_KEY = { '': 'plan', '指示済み': 'assigned', '移動中': 'moving', '到着': 'arrived', '完了': 'done' };
  var STATE_LABELS = { plan: '予定', assigned: '指示済み', moving: '移動中', arrived: '到着', done: '完了' };
  function stateKeyFromWire_(wire) {
    var w = String(wire == null ? '' : wire).trim();
    return WIRE_TO_KEY.hasOwnProperty(w) ? WIRE_TO_KEY[w] : 'plan';
  }
  function stateWireFromKey_(key) { return KEY_TO_WIRE.hasOwnProperty(key) ? KEY_TO_WIRE[key] : ''; }
  function stateLabel_(key) { return STATE_LABELS.hasOwnProperty(key) ? STATE_LABELS[key] : '予定'; }

  // 画面表示用に状態を 指示済み→移動中→完了 の3段階へ畳む（到着は完了として見せる＝中間表示を出さない）。
  function displayStateKey_(key) { return key === 'arrived' ? 'done' : key; }
  function displayStepIndex_(key) {
    var d = displayStateKey_(key);
    if (d === 'moving') return 1;
    if (d === 'done') return 2;
    return 0;   // plan / assigned
  }

  function isLinenDelivery_(instruction) {
    if (!instruction) return false;
    return instruction.kind === 'リネン搬入' || instruction.id === 'linen_in';
  }

  // 現在状態 → 2ボタン（出発・到着）の状態：done／current／future。
  // 段階表示は 指示済み(0) → 移動中(1) → 完了(2)。到着(arrived)は完了と同じ（両ボタン done）。
  function buttonStates_(key) {
    var idx = displayStepIndex_(key);
    function st(step) { return step < idx ? 'done' : (step === idx ? 'current' : 'future'); }
    return { move: st(0), arrive: st(1) };
  }

  // タイムライン項目（停車・動き）配列（状態キー付き）→ 画面用タイムライン。
  // label が無ければ従来どおり物件コードから作る（停車の後方互換）。
  // 到着は完了として見せる（段階2：中間表示を出さない）。
  function buildTimeline_(items) {
    items = items || [];
    return items.map(function (s) {
      var raw = KEY_TO_WIRE.hasOwnProperty(s.state) ? s.state : 'plan';
      var state = displayStateKey_(raw);
      var label = s.label || ('物件〔' + (s.propCode || '') + '〕');
      return { seq: s.seq, propCode: s.propCode || '', kind: s.kind || '', type: s.type || 'stop',
               label: label, state: state, cls: state, stateLabel: stateLabel_(state) };
    });
  }

  // 物件の座標/略称/住所 → 地図 URL（外部の地図を開く。画面に URL 文字列は出さない）。
  function mapUrl_(property) {
    if (!property) return '';
    if (property.lat != null && property.lng != null && property.lat !== '' && property.lng !== '') {
      return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(property.lat + ',' + property.lng);
    }
    var q = property.address || property.nickname || property.code || '';
    return q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : '';
  }

  // ── 実 API 契約：リクエスト組み立て・レスポンス解析（純関数）──────────

  function buildGetMineRequest_(date, idToken) {
    return { action: 'getMyDriverOps', date: String(date || ''), idToken: idToken };
  }
  // opts: { date, taskKey, toStateKey, expectedUpdatedAt }
  function buildAdvanceRequest_(opts, idToken) {
    opts = opts || {};
    return {
      action: 'driverAdvanceTask',
      date: String(opts.date || ''),
      taskKey: String(opts.taskKey || ''),
      toStatus: stateWireFromKey_(opts.toStateKey),
      expectedUpdatedAt: (opts.expectedUpdatedAt == null ? null : opts.expectedUpdatedAt),
      idToken: idToken
    };
  }
  // 「ゴミがいっぱい」トグルの依頼（契約 2026-12-09 段階3）。
  // ドライバー経路なので vehicleId は送らない（＝自分が運転者の当日の行を GAS が更新する）。
  // full=true で満杯を立てる、false で下ろす。date は yyyy-MM-dd。
  function buildSetTrashFullRequest_(date, full, idToken) {
    return { action: 'setTrashFull', date: String(date || ''), full: !!full, idToken: idToken };
  }
  // 「出発・到着」2ボタンの定義（data-to＝状態キー。段階2・契約 2026-12-09）。
  // 出発→移動中、到着→（サーバーが自動で完了）。「対応完了」は置かない。
  // render_ の生成・wire_ の結線・結線テストがこの1か所を参照する（DOM糊付けを純関数化）。
  var ADVANCE_BUTTONS = [
    { id: 'ops-move',     kind: 'move',     label: '出発', toStateKey: 'moving'  },
    { id: 'ops-arrive',   kind: 'arrive',   label: '到着', toStateKey: 'arrived' }
  ];
  // ボタンの data-to（状態キー：moving/arrived/done）→ advance の依頼オプション。
  // data-to は「既に状態キー」なので、線上値→キー変換（stateKeyFromWire_）は通さない。
  // ここで二重変換すると toStateKey が 'plan' に化け、toStatus が '' になって GAS が bad_request を返す。
  function advanceOptsFromButton_(dataTo, instr, date) {
    return {
      date: String(date || ''),
      taskKey: instr ? instr.taskKey : '',
      toStateKey: String(dataTo == null ? '' : dataTo),
      expectedUpdatedAt: instr ? instr.updatedAt : null
    };
  }
  function isConflict_(resp) { return !!(resp && resp.ok === false && resp.error === 'conflict'); }
  function conflictMessage_() { return 'ほかの人が先に更新しました。最新を読み込みます。'; }
  // conflict 以外のエラー → 短い日本語メッセージ（無ければ空）。
  function errorMessage_(resp) {
    if (!resp || resp.ok !== false) return '';
    switch (resp.error) {
      case 'invalid_transition': return 'いまの状態では操作できません。最新を読み込みます。';
      case 'forbidden':          return 'この作業はあなたの担当ではありません。';
      case 'not_found':          return '対象が見つかりません。最新を読み込みます。';
      case 'lock_timeout':       return '混み合っています。少し待って再操作してください。';
      default:                   return '操作できませんでした。最新を読み込みます。';
    }
  }
  // getMyDriverOps が失敗したとき、原因（エラーの種類）を画面に出す文言。
  // ID トークンなどの秘密は含めない（エラー種別だけ）。
  function loadErrorMessage_(resp) {
    var err = (resp && resp.error) ? String(resp.error) : 'error';
    switch (err) {
      case 'unauthorized': return '予定を取得できませんでした：あなたの LINE がスタッフ未登録かもしれません（unauthorized）';
      case 'bad_request':  return '予定を取得できませんでした（bad_request）';
      case 'not_found':    return '予定を取得できませんでした：対象が見つかりません（not_found）';
      default:             return '予定を取得できませんでした（' + err + '）';
    }
  }

  // 契約 §4：自分の cars[] の trashFull/trashFullAt を1つの状態に畳む。
  // ドライバー画面のトグルは1つなので、「どれかの車が満杯なら満杯」「時刻は最新（最大）」で集約する。
  function trashStateFromCars_(cars) {
    cars = cars || [];
    var full = false, at = '';
    cars.forEach(function (c) {
      if (c && c.trashFull) full = true;
      var t = (c && c.trashFullAt != null) ? String(c.trashFullAt) : '';
      if (t && t > at) at = t;   // ISO 文字列は辞書順＝時刻順
    });
    return { full: full, at: at };
  }
  // トグルの見た目を決める純関数（押し間違い防止に状態をひと目でわかる文言にする）。
  function trashButtonView_(trash) {
    var on = !!(trash && trash.full);
    return {
      on: on,
      cls: on ? 'ops-trash on' : 'ops-trash',
      stateLabel: on ? '🗑 ゴミ：満杯' : '🗑 ゴミ：空き',
      label: on ? '空きに戻す' : 'ゴミがいっぱい',
      hint: on ? 'タップで「空き」に戻します' : 'ゴミ箱が満杯になったらタップ',
      pressed: on ? 'true' : 'false'
    };
  }
  // ISO 時刻文字列から HH:MM を取り出す（無ければ空）。タイムゾーンは文字列のまま読む。
  function formatTrashAt_(iso) {
    var m = String(iso == null ? '' : iso).match(/T(\d{2}):(\d{2})/);
    return m ? (m[1] + ':' + m[2]) : '';
  }
  // setTrashFull が失敗したときの短い日本語（秘密は含めない。契約のエラー種別に対応）。
  function trashErrorMessage_(resp) {
    var err = (resp && resp.error) ? String(resp.error) : 'error';
    switch (err) {
      case 'forbidden':     return 'あなたが運転する車が見つかりません。ゴミの状態は変えられません。';
      case 'unauthorized':  return 'ゴミの状態を変えられませんでした（unauthorized）。開き直してください。';
      case 'not_found':     return '対象が見つかりません。最新を読み込みます。';
      case 'lock_timeout':  return '混み合っています。少し待って再操作してください。';
      case 'bad_request':   return 'ゴミの状態を変えられませんでした（bad_request）。';
      default:              return 'ゴミの状態を変えられませんでした（' + err + '）。もう一度お試しください。';
    }
  }

  // getMyDriverOps の応答（cars/stops/movements）→ 画面のビューモデル。
  // 「いまの指示」＝進められる動き（movement）を優先、無ければ進められる停車。
  // タイムライン＝停車（StopSeq 順・状態つき）。モックも実 API もこの関数を通す。
  function normalizeBoard_(board) {
    board = board || {};
    var cars = board.cars || [];
    var stops = [], movements = [], stopByProp = {};
    cars.forEach(function (car) {
      (car.stops || []).forEach(function (s) { stops.push(s); if (s.propertyName) stopByProp[s.propertyName] = s; });
      (car.movements || []).forEach(function (m) { movements.push(m); });
    });

    function actionable(st) { return ACTIONABLE[stateKeyFromWire_(st.status)]; }
    var curMove = movements.filter(actionable)[0] || null;
    var curStop = stops.filter(actionable)[0] || null;

    var instruction = null;
    if (curMove) instruction = instructionFromMovement_(curMove, stopByProp);
    else if (curStop) instruction = instructionFromStop_(curStop);

    // 今日の予定＝停車（StopSeq 順）＋物件なし動き（movements）。
    // 動きはオペレーター画面には出るがドライバー画面に出ていなかったので、ここで一緒に並べる。
    // movements には StopSeq が無いため、停車のあとに元の順で続ける。
    var timeline = stops.map(function (s) {
      var pc = s.propertyName || '';
      return { seq: s.stopSeq, propCode: pc, kind: '', type: 'stop',
               label: '物件〔' + pc + '〕', state: stateKeyFromWire_(s.status) };
    });
    movements.forEach(function (m) {
      var kind = m.kind || '動き';
      var pc = m.propertyCode || '';
      var label = pc ? (kind + '：物件〔' + pc + '〕') : kind;
      timeline.push({ seq: null, propCode: pc, kind: m.kind || '', type: 'move',
                      label: label, state: stateKeyFromWire_(m.status) });
    });

    return { date: board.date || '', driver: board.driver || '', instruction: instruction, timeline: timeline,
             trash: trashStateFromCars_(cars), hasCar: cars.length > 0 };
  }

  function instructionFromMovement_(m, stopByProp) {
    var match = (m.propertyCode && stopByProp[m.propertyCode]) || null;
    var prop = {
      nickname: m.propertyCode || '',
      address: match ? ((match.property && match.property.address) || '') : '',
      lat: (m.lat != null ? m.lat : (match ? match.lat : null)),
      lng: (m.lng != null ? m.lng : (match ? match.lng : null)),
      sameDayIn: !!(match && match.sameDayIn),
      linen: match ? (match.linen || null) : null
    };
    var hasProp = prop.nickname || prop.address || prop.lat != null;
    return {
      taskKey: m.taskKey, updatedAt: m.updatedAt,
      kind: m.kind || '', label: m.kind || instructionLabel_(m.instruction) || '指示',
      detail: m.instruction || '', isLinen: m.kind === 'リネン搬入',
      property: hasProp ? prop : null, sameDayIn: prop.sameDayIn,
      mapUrl: mapUrl_(hasProp ? prop : null), linen: prop.linen,
      state: stateKeyFromWire_(m.status),
      // 段階1：GAS が足す分類フィールド（無ければ undefined のまま＝従来表示）
      taskType: m.taskType, preface: m.preface, cardText: m.cardText
    };
  }
  function instructionFromStop_(s) {
    var prop = {
      nickname: s.propertyName || '', address: (s.property && s.property.address) || '',
      lat: (s.lat != null ? s.lat : null), lng: (s.lng != null ? s.lng : null),
      sameDayIn: !!s.sameDayIn, linen: s.linen || null
    };
    return {
      taskKey: s.taskKey, updatedAt: s.updatedAt,
      kind: '', label: '物件〔' + (s.propertyName || '') + '〕',
      detail: s.memo || '', isLinen: false,
      property: prop, sameDayIn: prop.sameDayIn, mapUrl: mapUrl_(prop),
      linen: prop.linen, state: stateKeyFromWire_(s.status),
      // 段階1：GAS が足す分類フィールド（無ければ undefined のまま＝従来表示）
      taskType: s.taskType, preface: s.preface, cardText: s.cardText
    };
  }

  // 段階1：カード本文の表示を決める純関数。
  // GAS が新フィールド（cardText）を返し、かつ taskType が「その他」でないときだけ
  // { preface, text } を返す（text=cardText を本文、preface を上の小さな前置き）。
  // cardText が無い（古い GAS）／taskType が「その他」のときは null（＝従来の label 表示のまま）。
  function cardTextView_(instr) {
    if (!instr) return null;
    var ct = instr.cardText;
    if (typeof ct !== 'string' || ct === '') return null;  // 新フィールド無し（古い GAS）
    if (instr.taskType === 'その他') return null;           // 「その他」は従来どおり
    return { preface: (typeof instr.preface === 'string' ? instr.preface : ''), text: ct };
  }

  // ── モック（公開リポジトリのため架空ラベルのみ・自分の分だけ）──────────
  //   契約（getMyDriverOps）とまったく同じ形を返す（normalizeBoard_ を同じく通す）。

  function mockToday_() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  function buildMockResponse_(sample) {
    var noneDone = (sample === 'none');
    var stops = [
      stop_('route:V01:AM:1', 1, 'A01', '完了', {}, null, null, false, null, 's1'),
      stop_('route:V01:AM:2', 2, 'A02', noneDone ? '完了' : '', { address: '東京都〇〇区1-2-3' }, 35.681, 139.767, true, { status: '指示済み', assignedDriver: 'あなた' }, 's2'),
      stop_('route:V01:AM:3', 3, 'A03', noneDone ? '完了' : '', {}, null, null, false, null, 's3'),
      stop_('route:V01:AM:4', 4, 'A04', noneDone ? '完了' : '', {}, null, null, false, null, 's4')
    ];
    var movements = [];
    if (sample === 'move') {
      movements = [mv_('move:MV-1', '物件へ移動', '物件〔A02〕へ移動', 'A02', '指示済み', 35.681, 139.767, 'm1',
                       { taskType: '移動', preface: '', cardText: '「A02」へ移動' })];
    } else if (sample === 'collect') {       // リネン回収（保留8種 → その他）
      movements = [mv_('move:MV-1', 'リネン回収', '物件〔A02〕で使用済みリネンを回収', 'A02', '指示済み', 35.681, 139.767, 'm1',
                       { taskType: 'その他', preface: '', cardText: '「A02」でリネンを回収' })];
    } else if (sample === 'parking') {       // 駐車対応（保留8種 → その他・物件なし＝メモだけ）
      movements = [mv_('move:MV-1', '駐車対応', '近くのコインパーキングへ移動して駐車', '', '指示済み', null, null, 'm1',
                       { taskType: 'その他', preface: '', cardText: '' })];
    } else if (sample === 'none') {
      movements = [];
    } else { // 'linen'（既定）/ 'conflict'
      movements = [mv_('move:MV-1', 'リネン搬入', '物件〔A02〕へリネンを搬入', 'A02', '指示済み', 35.681, 139.767, 'm1',
                       { taskType: '搬入', preface: '', cardText: '「A02」へリネンを搬入' })];
    }
    return {
      ok: true, date: mockToday_(), driver: 'あなた',
      cars: [{ vehicleId: 'V01', slot: 'AM', vehicleName: '車A', areaCode: '', location: '', nextMoveAt: '',
               stops: stops, movements: movements, trashFull: false, trashFullAt: '' }],
      linenTasks: [{ propertyCode: 'A02', status: '指示済み', orderedBy: 'オペレーターP', orderedAt: '09:12', doneAt: '' }]
    };
  }
  function stop_(taskKey, seq, prop, status, property, lat, lng, sameDayIn, linen, uv) {
    // 段階1：停車は常に taskType='移動'・preface=''・cardText='「<物件>」へ送る'（契約 §1-1）
    return { taskKey: taskKey, stopSeq: seq, uid: 'U' + seq, propertyName: prop, status: status, memo: '',
             property: property || {}, lat: lat, lng: lng, sameDayIn: sameDayIn, linen: linen, updatedAt: uv,
             taskType: '移動', preface: '', cardText: prop ? ('「' + prop + '」へ送る') : '移動' };
  }
  function mv_(taskKey, kind, instruction, propertyCode, status, lat, lng, uv, deco) {
    // deco（任意）= { taskType, preface, cardText }。段階1で GAS が足す分類フィールドを模す。
    deco = deco || {};
    return { taskKey: taskKey, kind: kind, instruction: instruction, propertyCode: propertyCode,
             status: status, lat: lat, lng: lng, updatedAt: uv,
             taskType: deco.taskType, preface: deco.preface, cardText: deco.cardText };
  }

  // モックのAPI（契約と同じ入出力）。advance は1行の状態を進め updatedAt を更新する。
  function makeMock_(initialSample) {
    var sample = initialSample || 'linen';
    var board = buildMockResponse_(sample);
    var conflictArmed = (sample === 'conflict');
    var ver = 100;
    function resolve(v) { return Promise.resolve(JSON.parse(JSON.stringify(v))); }
    function findTask(taskKey) {
      var hit = null;
      (board.cars || []).forEach(function (car) {
        (car.stops || []).forEach(function (s) { if (s.taskKey === taskKey) hit = s; });
        (car.movements || []).forEach(function (m) { if (m.taskKey === taskKey) hit = m; });
      });
      return hit;
    }
    return {
      setSample: function (s) { sample = s; board = buildMockResponse_(s); conflictArmed = (s === 'conflict'); },
      getMine: function () { return resolve(board); },
      advance: function (opts) {
        var wire = stateWireFromKey_(opts && opts.toStateKey);
        if (conflictArmed) {   // 楽観ロックの確認用に1回だけ衝突
          conflictArmed = false;
          return resolve({ ok: false, error: 'conflict', currentUpdatedAt: 's2-x' });
        }
        var t = findTask(opts && opts.taskKey);
        if (!t) return resolve({ ok: false, error: 'not_found' });
        // 段階2：到着を送るとサーバーが止めずに完了まで自動で進める（到着の時刻を arrivedAt に記録）。
        var recordArrival = (wire === '到着');
        var writeStatus = recordArrival ? '完了' : wire;
        t.status = writeStatus;
        t.updatedAt = 'v' + (++ver);
        var linenCompleted = false;
        if (t.kind === 'リネン搬入' && t.propertyCode && writeStatus === '完了') {
          (board.linenTasks || []).forEach(function (lt) {
            if (lt.propertyCode === t.propertyCode) { lt.status = '搬入済み'; lt.doneAt = 'now'; linenCompleted = true; }
          });
        }
        var out = { ok: true, taskKey: t.taskKey, status: writeStatus, updatedAt: t.updatedAt, linenCompleted: linenCompleted };
        if (recordArrival) out.arrivedAt = t.updatedAt;   // 到着＝完了の時刻（= updatedAt と同時刻）
        return resolve(out);
      },
      // 契約 §2：ドライバー経路（vehicleId 省略）。自分の全ての車の行の満杯フラグを立て／下ろす。
      setTrashFull: function (opts) {
        opts = opts || {};
        var full = !!opts.full;
        var at = full ? (opts.date || mockToday_()) + 'T10:00:00+09:00' : '';
        var affected = 0;
        (board.cars || []).forEach(function (c) { c.trashFull = full; c.trashFullAt = at; affected++; });
        return resolve({ ok: true, date: opts.date, full: full, trashFullAt: at, affected: affected });
      }
    };
  }

  // API 層（fetch を注入してテストできる）。差し替え口はここ1か所。
  //   opts: { useMock, fetchFn, apiUrl, getIdToken, mock }
  function makeApi_(opts) {
    opts = opts || {};
    function call_(body) {
      return opts.fetchFn(opts.apiUrl + '?api=1', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body)
      }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
    }
    return {
      getMine: function (date) {
        if (opts.useMock) return opts.mock.getMine(date);
        return call_(buildGetMineRequest_(date, opts.getIdToken()));
      },
      advance: function (advOpts) {
        if (opts.useMock) return opts.mock.advance(advOpts);
        return call_(buildAdvanceRequest_(advOpts, opts.getIdToken()));
      },
      setTrashFull: function (date, full) {
        if (opts.useMock) return opts.mock.setTrashFull({ date: date, full: full });
        return call_(buildSetTrashFullRequest_(date, full, opts.getIdToken()));
      }
    };
  }

  // ── Node テスト用エクスポート（ブラウザでは無視される）──────────

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      instructionLabel_: instructionLabel_,
      stateLabel_: stateLabel_,
      stateKeyFromWire_: stateKeyFromWire_,
      stateWireFromKey_: stateWireFromKey_,
      isLinenDelivery_: isLinenDelivery_,
      displayStateKey_: displayStateKey_,
      buttonStates_: buttonStates_,
      buildTimeline_: buildTimeline_,
      mapUrl_: mapUrl_,
      buildGetMineRequest_: buildGetMineRequest_,
      buildAdvanceRequest_: buildAdvanceRequest_,
      buildSetTrashFullRequest_: buildSetTrashFullRequest_,
      trashStateFromCars_: trashStateFromCars_,
      trashButtonView_: trashButtonView_,
      formatTrashAt_: formatTrashAt_,
      trashErrorMessage_: trashErrorMessage_,
      ADVANCE_BUTTONS: ADVANCE_BUTTONS,
      advanceOptsFromButton_: advanceOptsFromButton_,
      isConflict_: isConflict_,
      conflictMessage_: conflictMessage_,
      errorMessage_: errorMessage_,
      loadErrorMessage_: loadErrorMessage_,
      linkify_: linkify_,
      cardTextView_: cardTextView_,
      normalizeBoard_: normalizeBoard_,
      buildMockResponse_: buildMockResponse_,
      makeMock_: makeMock_,
      makeApi_: makeApi_
    };
    return; // Node ではここまで（DOM 糊付けは読み込まない）
  }

  // ── 以下はブラウザ専用の糊付け ──────────────────────────────────

  var CFG = window.DISPATCH_CONFIG || {};
  if (CFG.DRIVER_OPS_UI !== true) return;   // フラグ off なら何もしない（見た目不変）

  // 実 API が既定。ローカル確認は CFG.DRIVER_OPS_MOCK===true でモックに切り替え。
  var USE_MOCK = (CFG.DRIVER_OPS_MOCK === true);

  var S = {
    idToken: null, today: null, view: null, dataFetchedAt: null,
    refreshSec: 15, timer: null, busy: false, trashBusy: false, msg: '', sample: 'linen'
  };

  var mockInstance = makeMock_(S.sample);
  var api = makeApi_({
    useMock: USE_MOCK,
    fetchFn: function (u, o) { return window.fetch(u, o); },
    apiUrl: CFG.GAS_API_URL,
    getIdToken: function () { return S.idToken; },
    mock: mockInstance
  });

  function esc_(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function clock_(d) {
    d = d || new Date();
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
  }

  function injectStyle_() {
    if (document.getElementById('driver-ops-style')) return;
    var css =
      '#driver-ops-root { padding: 0 14px; }' +
      '#driver-ops-root .ops-refresh { color:#6b7280; font-size:12px; text-align:right; margin:2px 0 8px; }' +
      '#driver-ops-root .ops-dot { display:inline-block; width:8px; height:8px; border-radius:50%; background:#16a34a; margin-left:4px; vertical-align:middle; }' +
      '#driver-ops-root .ops-dot.on { animation: opsPulse .9s ease-out; }' +
      '@keyframes opsPulse { 0%{transform:scale(.5);opacity:.4} 100%{transform:scale(1);opacity:1} }' +
      '#driver-ops-root .ops-msg { background:#fef2f2; border:1px solid #ef4444; color:#991b1b; border-radius:10px; padding:8px 10px; font-size:13px; margin:8px 0; }' +
      '#driver-ops-root .ops-card { background:#1d4ed8; color:#fff; border-radius:14px; padding:16px; margin:10px 0; box-shadow:0 1px 3px rgba(0,0,0,.12); }' +
      '#driver-ops-root .ops-card.none { background:#6b7280; }' +
      '#driver-ops-root .ops-card .lbl { font-size:13px; opacity:.85; display:flex; justify-content:space-between; align-items:center; gap:6px; }' +
      '#driver-ops-root .ops-card .state-badge { background:rgba(255,255,255,.22); border-radius:999px; padding:2px 10px; font-weight:700; font-size:13px; white-space:nowrap; }' +
      '#driver-ops-root .ops-card .sameday { background:#f59e0b; color:#1f2937; border-radius:999px; padding:2px 10px; font-weight:800; font-size:12px; white-space:nowrap; }' +
      '#driver-ops-root .ops-card .preface { font-size:14px; font-weight:700; opacity:.85; margin:4px 0 0; }' +
      '#driver-ops-root .ops-card .instr { font-size:28px; font-weight:800; line-height:1.25; margin:4px 0 6px; }' +
      '#driver-ops-root .ops-card .detail { font-size:16px; margin-bottom:8px; }' +
      '#driver-ops-root .ops-prop { background:rgba(255,255,255,.12); border-radius:10px; padding:8px 10px; margin:8px 0 2px; font-size:14px; }' +
      '#driver-ops-root .ops-prop .row { display:flex; gap:8px; margin:2px 0; }' +
      '#driver-ops-root .ops-prop .k { opacity:.8; flex:0 0 4.5em; }' +
      '#driver-ops-root .ops-prop .v { font-weight:700; flex:1 1 auto; word-break:break-all; }' +
      '#driver-ops-root .ops-map { display:inline-block; margin-top:8px; background:#fff; color:#1d4ed8; border:none; border-radius:10px; padding:10px 14px; font-size:15px; font-weight:800; }' +
      '#driver-ops-root .ops-btns { display:flex; gap:8px; margin:10px 0 4px; }' +
      '#driver-ops-root .ops-btn { flex:1 1 0; min-height:64px; border:none; border-radius:12px; font-size:17px; font-weight:800; color:#fff; padding:6px 4px; }' +
      '#driver-ops-root .ops-btn.move { background:#2563eb; }' +
      '#driver-ops-root .ops-btn.arrive { background:#059669; }' +
      '#driver-ops-root .ops-btn.is-done { background:#9ca3af; }' +
      '#driver-ops-root .ops-btn.is-future { opacity:.45; }' +
      '#driver-ops-root .ops-btn.is-current { outline:3px solid rgba(29,78,216,.25); }' +
      '#driver-ops-root .ops-btn:active { filter:brightness(.92); }' +
      '#driver-ops-root .ops-note { font-size:13px; color:#6b7280; margin:4px 2px 2px; }' +
      '#driver-ops-root .ops-tl-title { font-size:13px; color:#6b7280; margin:14px 0 6px; }' +
      '#driver-ops-root ol.ops-tl { list-style:none; margin:0; padding:0; }' +
      '#driver-ops-root ol.ops-tl li { display:flex; align-items:center; gap:10px; padding:10px 12px; background:#fff; border-radius:10px; margin:6px 0; box-shadow:0 1px 2px rgba(0,0,0,.05); }' +
      '#driver-ops-root ol.ops-tl li .tx { flex:1 1 auto; }' +
      '#driver-ops-root ol.ops-tl li .st { font-size:12px; font-weight:700; border-radius:999px; padding:2px 10px; flex:0 0 auto; }' +
      '#driver-ops-root ol.ops-tl li.plan .st { background:#eef2ff; color:#6366f1; }' +
      '#driver-ops-root ol.ops-tl li.assigned .st { background:#f3f4f6; color:#6b7280; }' +
      '#driver-ops-root ol.ops-tl li.moving { outline:2px solid #2563eb; }' +
      '#driver-ops-root ol.ops-tl li.moving .st { background:#dbeafe; color:#1d4ed8; }' +
      '#driver-ops-root ol.ops-tl li.arrived { outline:2px solid #059669; }' +
      '#driver-ops-root ol.ops-tl li.arrived .st { background:#d1fae5; color:#047857; }' +
      '#driver-ops-root ol.ops-tl li.done .tx { color:#9ca3af; }' +
      '#driver-ops-root ol.ops-tl li.done .st { background:#dcfce7; color:#16a34a; }' +
      '#driver-ops-root .ops-sample { background:#263238; color:#cfd8dc; font-size:12px; display:flex; gap:6px; align-items:center; flex-wrap:wrap; padding:6px 8px; border-radius:8px; margin:8px 0; }' +
      '#driver-ops-root .ops-sample b { color:#fff; }' +
      '#driver-ops-root .ops-sample button { border:1px solid #546e7a; background:#37474f; color:#eceff1; border-radius:6px; padding:3px 8px; font-size:12px; }' +
      '#driver-ops-root .ops-sample button.active { background:#f59e0b; color:#222; border-color:#f59e0b; font-weight:700; }' +
      '#driver-ops-root .ops-divider { border:0; border-top:1px dashed #d1d5db; margin:14px 0 4px; }' +
      // 「ゴミがいっぱい」トグル：状態をひと目でわかるよう、満杯のときは枠と文字を赤くする。
      '#driver-ops-root .ops-trash-wrap { border:2px solid #d1d5db; border-radius:14px; padding:12px; margin:10px 0; background:#f9fafb; }' +
      '#driver-ops-root .ops-trash-wrap.on { border-color:#dc2626; background:#fef2f2; }' +
      '#driver-ops-root .ops-trash-state { font-size:18px; font-weight:800; color:#374151; text-align:center; margin-bottom:8px; }' +
      '#driver-ops-root .ops-trash-wrap.on .ops-trash-state { color:#b91c1c; }' +
      '#driver-ops-root button.ops-trash { width:100%; min-height:60px; border:none; border-radius:12px; font-size:18px; font-weight:800; color:#fff; background:#6b7280; padding:8px; }' +
      '#driver-ops-root button.ops-trash.on { background:#dc2626; }' +
      '#driver-ops-root button.ops-trash:active { filter:brightness(.92); }' +
      '#driver-ops-root button.ops-trash:disabled { opacity:.6; }' +
      '#driver-ops-root .ops-trash-hint { font-size:12px; color:#6b7280; text-align:center; margin-top:6px; }' +
      '#driver-ops-root .ops-trash-at { font-size:13px; font-weight:700; color:#b91c1c; text-align:center; margin-top:4px; }';
    var st = document.createElement('style');
    st.id = 'driver-ops-style'; st.textContent = css;
    document.head.appendChild(st);
  }

  function render_() {
    var root = document.getElementById('driver-ops-root');
    if (!root) return;
    var v = S.view || {};
    var instr = v.instruction || null;
    var state = instr ? instr.state : 'plan';
    var tl = buildTimeline_(v.timeline);

    var sampleBar = USE_MOCK ? (
      '<div class="ops-sample"><b>サンプル（モック）:</b>' +
      '<button data-sample="linen"' + (S.sample === 'linen' ? ' class="active"' : '') + '>リネン搬入</button>' +
      '<button data-sample="move"' + (S.sample === 'move' ? ' class="active"' : '') + '>物件へ移動</button>' +
      '<button data-sample="collect"' + (S.sample === 'collect' ? ' class="active"' : '') + '>リネン回収</button>' +
      '<button data-sample="parking"' + (S.sample === 'parking' ? ' class="active"' : '') + '>駐車対応</button>' +
      '<button data-sample="none"' + (S.sample === 'none' ? ' class="active"' : '') + '>指示なし</button>' +
      '<button data-sample="conflict"' + (S.sample === 'conflict' ? ' class="active"' : '') + '>衝突デモ</button>' +
      '</div>') : '';

    var msg = S.msg ? '<div class="ops-msg">⚠ ' + esc_(S.msg) + '</div>' : '';

    var card, btns = '', note = '';
    if (instr) {
      var p = instr.property || null;
      var propBlock = p ? (
        '<div class="ops-prop">' +
        (p.nickname ? '<div class="row"><span class="k">物件</span><span class="v">物件〔' + esc_(p.nickname) + '〕</span></div>' : '') +
        (p.address ? '<div class="row"><span class="k">住所</span><span class="v">' + esc_(p.address) + '</span></div>' : '') +
        (instr.linen && instr.linen.status ? '<div class="row"><span class="k">リネン</span><span class="v">' + esc_(instr.linen.status) + '</span></div>' : '') +
        '</div>') : '';
      var mapBtn = instr.mapUrl ? '<button class="ops-map" id="ops-map">🗺 地図を開く</button>' : '';

      // 段階1：新フィールドがあり「その他」でなければ cardText を本文に、preface を上の小さな前置きに。
      // それ以外（古い GAS・その他）は従来どおり label を本文にする。
      var ctv = cardTextView_(instr);
      var prefaceHtml = (ctv && ctv.preface) ? '<div class="preface">' + esc_(ctv.preface) + '</div>' : '';
      var mainText = ctv ? ctv.text : instr.label;

      card =
        '<div class="ops-card">' +
          '<div class="lbl"><span>いまの指示</span>' +
            (instr.sameDayIn ? '<span class="sameday">同日イン</span>' : '') +
            '<span class="state-badge">' + esc_(stateLabel_(displayStateKey_(state))) + '</span></div>' +
          prefaceHtml +
          '<div class="instr">' + esc_(mainText) + '</div>' +
          (instr.detail ? '<div class="detail">' + linkify_(instr.detail) + '</div>' : '') +
          propBlock + mapBtn +
        '</div>';

      var bs = buttonStates_(state);
      btns = '<div class="ops-btns">' +
        ADVANCE_BUTTONS.map(function (b) {
          return btn_(b.id, b.kind, bs[b.kind], b.label, b.toStateKey);
        }).join('') +
        '</div>';

      if (instr.isLinen) note = '<div class="ops-note">「到着」を押すと（＝完了）、進捗ボードに「リネン搬入済み」が反映されます。</div>';
    } else {
      card = '<div class="ops-card none"><div class="lbl"><span>いまの指示</span></div>' +
             '<div class="instr">指示なし（待機）</div></div>';
    }

    // 「ゴミがいっぱい」トグル（契約 §4 の cars[].trashFull を集約した v.trash を見て描く）。
    // 自分が運転する車があるときだけ出す（無ければ setTrashFull は forbidden になるため）。
    var trashHtml = '';
    if (v.hasCar) {
      var tv = trashButtonView_(v.trash);
      var at = (tv.on && v.trash && v.trash.at) ? formatTrashAt_(v.trash.at) : '';
      var atLine = at ? '<div class="ops-trash-at">' + esc_(at) + ' に満杯にしました</div>' : '';
      var disabled = S.trashBusy ? ' disabled' : '';
      trashHtml =
        '<div class="ops-trash-wrap' + (tv.on ? ' on' : '') + '">' +
          '<div class="ops-trash-state">' + esc_(tv.stateLabel) + '</div>' +
          '<button class="' + tv.cls + '" id="ops-trash" aria-pressed="' + tv.pressed + '"' + disabled + '>' +
            esc_(tv.label) + '</button>' +
          atLine +
          '<div class="ops-trash-hint">' + esc_(tv.hint) + '</div>' +
        '</div>';
    }

    var timeline = '<div class="ops-tl-title">今日の予定</div>' +
      (tl.length
        ? '<ol class="ops-tl">' + tl.map(function (t) {
            return '<li class="' + t.cls + '"><span class="tx">' + esc_(t.label) + '</span>' +
              '<span class="st">' + esc_(t.stateLabel) + '</span></li>';
          }).join('') + '</ol>'
        : '<div class="note">予定はまだありません</div>');

    var refresh = '<div class="ops-refresh">自動更新 ' + S.refreshSec + 's' +
      '<span class="ops-dot" id="ops-dot"></span>　最終取得 ' + clock_(S.dataFetchedAt) + '</div>';

    root.innerHTML = sampleBar + msg + refresh + card + btns + note + trashHtml + timeline + '<hr class="ops-divider">';
    root.hidden = false;
    wire_();
  }

  function btn_(id, kind, status, label, toState) {
    var cls = 'ops-btn ' + kind + ' is-' + status;
    var disabled = (status === 'current') ? '' : ' disabled';
    var text = (status === 'done') ? (label + ' ✓') : label;
    return '<button class="' + cls + '" id="' + id + '" data-to="' + toState + '"' + disabled + '>' + text + '</button>';
  }

  function wire_() {
    ADVANCE_BUTTONS.forEach(function (b) {
      var el = document.getElementById(b.id);
      if (el) el.addEventListener('click', function () { advance_(el.getAttribute('data-to')); });
    });
    var trashBtn = document.getElementById('ops-trash');
    if (trashBtn) trashBtn.addEventListener('click', function () { toggleTrash_(); });
    var map = document.getElementById('ops-map');
    if (map) map.addEventListener('click', function () {
      var url = S.view && S.view.instruction && S.view.instruction.mapUrl;
      if (!url) return;
      if (typeof liff !== 'undefined' && liff.openWindow) liff.openWindow({ url: url, external: true });
      else window.open(url, '_blank', 'noopener');
    });
    var root = document.getElementById('driver-ops-root');
    var sb = root.querySelector('.ops-sample');
    if (sb) sb.addEventListener('click', function (e) {
      var s = e.target && e.target.getAttribute && e.target.getAttribute('data-sample');
      if (!s) return;
      S.sample = s; S.msg = ''; mockInstance.setSample(s); load_();
    });
  }

  // 状態を1つ進める（楽観ロック：対象行の updatedAt を expectedUpdatedAt に送る）。
  // dataTo はボタンの data-to（状態キー：moving/arrived/done）。そのまま toStateKey に渡す
  // （stateKeyFromWire_ を噛ませる二重変換をしない＝toStatus が '' に化けるのを防ぐ）。
  function advance_(dataTo) {
    var instr = S.view && S.view.instruction;
    if (!instr) return;
    api.advance(advanceOptsFromButton_(dataTo, instr, S.today)).then(function (res) {
      if (isConflict_(res)) { showMsgThenReload_(conflictMessage_()); return; }
      if (res && res.ok) { load_(true); return; }                 // 契約は薄い応答→最新を読み直す
      showMsgThenReload_(errorMessage_(res));                      // invalid_transition 等
    }).catch(function () { /* 失敗時は次の自動更新で整合 */ });
  }
  function showMsgThenReload_(msg) {
    S.msg = msg; render_();
    setTimeout(function () { S.msg = ''; load_(true); }, 1600);    // 上書きせず最新を再表示
  }

  // 「ゴミがいっぱい」を切り替える。押し間違い対策に送信中は再押下を止め、
  // 楽観更新で見た目をすぐ反映し、通信に失敗したら元の状態に戻してエラーを出す（契約 §2）。
  function toggleTrash_() {
    if (!S.view || !S.view.hasCar || S.trashBusy) return;
    var prev = S.view.trash || { full: false, at: '' };
    var next = !prev.full;
    S.trashBusy = true;
    S.msg = '';
    S.view.trash = { full: next, at: next ? prev.at : '' };   // 楽観更新（時刻は再取得で確定）
    render_();
    api.setTrashFull(S.today, next).then(function (res) {
      if (res && res.ok) { S.trashBusy = false; load_(true); return; }   // サーバーの確定値で上書き
      S.view.trash = prev;                                               // 失敗：元に戻す
      S.trashBusy = false;
      S.msg = trashErrorMessage_(res);
      render_();
    }).catch(function () {
      S.view.trash = prev;
      S.trashBusy = false;
      S.msg = 'ゴミの状態を変更できませんでした（通信エラー）。もう一度お試しください。';
      render_();
    });
  }

  function load_(silent) {
    if (S.busy) return Promise.resolve();
    if (silent && S.trashBusy) return Promise.resolve();   // トグル送信中は自動更新で上書きしない
    S.busy = true;
    pulse_();
    return api.getMine(S.today).then(function (board) {
      S.dataFetchedAt = new Date();
      if (board && board.ok === false) {
        // 失敗の理由（エラーの種類）を画面に出す。枠は出し、予定は空にする。
        S.view = normalizeBoard_({});
        S.msg = loadErrorMessage_(board);
      } else {
        S.view = normalizeBoard_(board);
        S.msg = '';   // 取得できたらエラー表示を消す
      }
      render_();
    }).catch(function () {
      // 通信エラー/HTML 応答など。枠とエラーだけ出して次の自動更新で整合。
      S.msg = '予定を取得できませんでした（通信エラー）。自動で再取得します。';
      render_();
    }).then(function () { S.busy = false; });
  }
  function pulse_() {
    var dot = document.getElementById('ops-dot');
    if (!dot) return;
    dot.classList.remove('on'); void dot.offsetWidth; dot.classList.add('on');
  }
  function startAutoRefresh_() {
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(function () { load_(true); }, S.refreshSec * 1000);
  }

  // LIFF：liff.init は driver.js が1回だけ行う。この画面は init 済みを待って idToken を
  // 取るだけにする（role-nav.js と同じ作法）。liff.init を2回呼ぶと LINE アプリ内ブラウザで
  // 2回目（この driver-ops.js 側）が完了せず、指示カードが描画されないため。
  // ブラウザ確認用に LIFF 不在/未設定のときはモックの idToken。location.href は画面に出さない。
  var POLL_MS = 300, POLL_MAX = 40;   // idToken を待つ間隔と上限（約12秒）

  function getIdToken_() {
    try {
      return (typeof liff !== 'undefined' && typeof liff.getIDToken === 'function') ? liff.getIDToken() : null;
    } catch (e) { return null; }
  }
  // idToken が取れるまでポーリングし、取れたら done(token,false)、上限超過で done(null,true)。
  function waitIdToken_(done) {
    var tries = 0;
    (function poll_() {
      var token = getIdToken_();
      if (token) { done(token, false); return; }
      if (tries++ >= POLL_MAX) { done(null, true); return; }
      setTimeout(poll_, POLL_MS);
    })();
  }

  function boot_() {
    injectStyle_();
    S.today = mockToday_();
    var liffId = CFG.DRIVER_LIFF_ID;
    if (typeof liff === 'undefined' || !liffId) { S.idToken = 'MOCK'; return startAfterAuth_(); }
    // driver.js の liff.init＋login が済んで idToken が取れるまで待つ（ここでは init を呼ばない）。
    waitIdToken_(function (token, timedOut) {
      if (timedOut) { showAuthTimeout_(); return; }
      S.idToken = token;
      startAfterAuth_();
    });
  }
  // 上限まで待っても idToken が取れなかったとき（真っ白を避け、枠と案内を出す）。
  function showAuthTimeout_() {
    S.view = normalizeBoard_({});
    S.msg = 'ログインの確認に時間がかかっています。アプリを開き直すか、画面を再読み込みしてください。';
    render_();
  }
  function startAfterAuth_() { load_().then(startAutoRefresh_); }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot_);
  else boot_();
})();
