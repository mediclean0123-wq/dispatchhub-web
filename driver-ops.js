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
               label: label, state: state, cls: state, stateLabel: stateLabel_(state),
               // 手動完了：どの行が「いまの指示」かを taskKey で突き合わせるために持ち回る。
               taskKey: s.taskKey || '' };
    });
  }

  // 清掃員の移動（レッグ）の表示文言＝「{清掃員名}の移動：{出発} → {到着}」。
  // 清掃員名が空のときだけ「清掃員の移動：{出発} → {到着}」にして、誰の・どこからどこへかを出す
  //（GAS の cardText と同じ体裁。movements[] の cleaner / fromPlace / toPlace を使う）。
  function legLabel_(m) {
    m = m || {};
    var who  = String(m.cleaner  == null ? '' : m.cleaner).trim();
    var from = String(m.fromPlace == null ? '' : m.fromPlace).trim();
    var to   = String(m.toPlace   == null ? '' : m.toPlace).trim();
    var whoLabel = who ? (who + 'の移動') : '清掃員の移動';
    var route = (from || to) ? (from + ' → ' + to) : '';
    return route ? (whoLabel + '：' + route) : whoLabel;
  }

  // D-4：地図を開くときの対象＝「行き先の物件」。指示（停車/動き）の destination property を返す。
  // instructionFromMovement_／instructionFromStop_ が property に行き先を入れているので、それを地図対象にする。
  // 出発地・倉庫ではなく「行き先」を開くことをここで一本化する（render も wire もこの property を使う）。
  function mapTargetProperty_(instr) { return (instr && instr.property) ? instr.property : null; }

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
  // 手動完了（イレギュラー用）：出発・到着を飛ばして直接「完了」にする依頼。opts: { date, taskKey, expectedUpdatedAt }。
  // GAS 側 driverCompleteTask（運転者本人のみ・未完了なら完了へ・VehicleLog に手動完了を記録）。
  function buildCompleteRequest_(opts, idToken) {
    opts = opts || {};
    return {
      action: 'driverCompleteTask',
      date: String(opts.date || ''),
      taskKey: String(opts.taskKey || ''),
      expectedUpdatedAt: (opts.expectedUpdatedAt == null ? null : opts.expectedUpdatedAt),
      idToken: idToken
    };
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

  // ── 倉庫に戻る（ドライバー自身が押す。GAS: driverReturnToWarehouse）───────────
  // 理由の5択。value は GAS の WAREHOUSE_RETURN_REASONS と同じ並び・同じ線上値（日本語）で
  // そのまま送る。label は画面表示＝スタッフ向けなので英語を主に、日本語を添える。
  var WAREHOUSE_RETURN_REASONS = [
    { value: 'ごみがいっぱい',       label: 'Trash is full / ごみがいっぱい' },
    { value: 'リネンを取りにいく',   label: 'Pick up linen / リネンを取りにいく' },
    { value: '備品を取りにいく',     label: 'Pick up supplies / 備品を取りにいく' },
    { value: '清掃員を下ろしにいく', label: 'Drop off cleaner / 清掃員を下ろしにいく' },
    { value: 'その他',               label: 'Other / その他' }
  ];
  var RETURN_REASON_VALUES = WAREHOUSE_RETURN_REASONS.map(function (r) { return r.value; });
  function isReturnReason_(reason) {
    return RETURN_REASON_VALUES.indexOf(String(reason == null ? '' : reason)) >= 0;
  }
  function isReturnOtherReason_(reason) { return String(reason == null ? '' : reason) === 'その他'; }

  // リクエスト組み立て（idToken 必須）。opts: { date, reason, memo, vehicleId }。
  // vehicleId は任意：空/未指定ならキーごと落とす（自分の車が1台なら GAS が自動で選ぶ）。
  function buildReturnRequest_(opts, idToken) {
    opts = opts || {};
    var body = {
      action: 'driverReturnToWarehouse',
      date: String(opts.date || ''),
      reason: String(opts.reason || ''),
      memo: String(opts.memo || ''),
      idToken: idToken
    };
    var v = (opts.vehicleId == null) ? '' : String(opts.vehicleId);
    if (v !== '') body.vehicleId = v;
    return body;
  }

  function isReturnAmbiguous_(resp) {
    return !!(resp && resp.ok === false && resp.error === 'ambiguous_vehicle');
  }
  function returnAmbiguousVehicles_(resp) {
    return (resp && Array.isArray(resp.vehicles)) ? resp.vehicles.map(String) : [];
  }

  // 成功時の画面文言（英語主・日本語添え。理由があれば添える）。
  function returnSuccessMessage_(resp) {
    var base = 'Added “Return to warehouse”. / 「倉庫に戻る」を追加しました。';
    var reason = (resp && resp.returnReason) ? String(resp.returnReason) : '';
    return reason ? (base + '（' + reason + '）') : base;
  }
  // エラー → 画面文言（英語主・日本語添え）。idToken などの秘密は含めない（種別だけ）。
  function returnErrorMessage_(resp) {
    var err = (resp && resp.error) ? String(resp.error) : 'error';
    switch (err) {
      case 'bad_reason':        return 'Please choose a reason. / 理由を選んでください。';
      case 'forbidden':         return 'You are not the driver for this day / vehicle. / この日・この車の運転者ではありません。';
      case 'ambiguous_vehicle': return 'Please choose a vehicle. / 車を選んでください。';
      case 'bad_request':       return 'Could not send (bad request). / 送信できませんでした（bad_request）。';
      case 'unauthorized':      return 'Your LINE may not be registered as staff (unauthorized). / あなたの LINE がスタッフ未登録かもしれません（unauthorized）。';
      case 'lock_timeout':      return 'Busy right now — please try again. / 混み合っています。少し待って再操作してください。';
      default:                  return 'Could not send (' + err + '). / 送信できませんでした（' + err + '）。';
    }
  }

  // ボード（getMyDriverOps 応答）→ 自分が運転者の車の一覧（倉庫に戻るの車選択用）。重複 id は1つに。
  function returnVehiclesOf_(board) {
    var cars = (board && board.cars) || [];
    var seen = {}, out = [];
    cars.forEach(function (c) {
      var id = (c && c.vehicleId != null) ? String(c.vehicleId) : '';
      if (!id || seen[id]) return;
      seen[id] = true;
      out.push({ vehicleId: id, vehicleName: (c && c.vehicleName) ? String(c.vehicleName) : '' });
    });
    return out;
  }
  // ambiguous_vehicle の候補（id 文字列配列）にボードの車名を補完して画面用に。
  function mergeReturnVehicles_(respVehicles, boardVehicles) {
    var byId = {};
    (boardVehicles || []).forEach(function (c) { byId[String(c.vehicleId)] = c.vehicleName || ''; });
    return (respVehicles || []).map(function (id) {
      var s = String(id);
      return { vehicleId: s, vehicleName: byId[s] || '' };
    });
  }

  // getMyDriverOps の応答（cars/stops/movements）→ 画面のビューモデル。
  // 「いまの指示」＝進められる動き（movement）を優先、無ければ進められる停車。
  // タイムライン＝停車（StopSeq 順・状態つき）。モックも実 API もこの関数を通す。
  function normalizeBoard_(board) {
    board = board || {};
    var cars = board.cars || [];
    var stops = [], movements = [], stopByProp = {}, seenMove = {};
    // 動き（movement・レッグ）を集める。taskKey で重複を防ぐ（モックの cars[].movements と
    // 実 API のトップレベル board.movements の両方を読むため、同じ taskKey を二重に入れない）。
    function pushMove_(m) {
      var key = (m && m.taskKey != null) ? String(m.taskKey) : '';
      if (key) { if (seenMove[key]) return; seenMove[key] = true; }
      movements.push(m);
    }
    cars.forEach(function (car) {
      (car.stops || []).forEach(function (s) { stops.push(s); if (s.propertyName) stopByProp[s.propertyName] = s; });
      (car.movements || []).forEach(pushMove_);   // モック（cars[].movements に動きを持つ）互換
    });
    // 実 API（GAS getMyDriverOps）は動き・清掃員レッグを応答のトップレベル movements に入れて返す。
    // ここを読まないと、オペレーター画面で作った移動タスクが1件も反映されない（契約不一致の修正）。
    (board.movements || []).forEach(pushMove_);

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
               label: '物件〔' + pc + '〕', state: stateKeyFromWire_(s.status), taskKey: s.taskKey || '' };
    });
    movements.forEach(function (m) {
      var kind = m.kind || '動き';
      var pc = m.propertyCode || '';
      // 清掃員の移動（レッグ）は「{清掃員名}の移動：{出発} → {到着}」。それ以外は従来どおり。
      var label = (m.kind === '清掃員の移動') ? legLabel_(m)
                : (pc ? (kind + '：物件〔' + pc + '〕') : kind);
      timeline.push({ seq: null, propCode: pc, kind: m.kind || '', type: 'move',
                      label: label, state: stateKeyFromWire_(m.status), taskKey: m.taskKey || '' });
    });

    return { date: board.date || '', driver: board.driver || '', instruction: instruction,
             timeline: timeline, vehicles: returnVehiclesOf_(board) };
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
      // detail は旧「指示」文（cardText の言い換え元）。D-1 で cardText があるときは二重表示しない。
      detail: m.instruction || '', detailKind: 'instruction', isLinen: m.kind === 'リネン搬入',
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
      // detail は停車のメモ（本文とは別内容）。D-1 では本文と重複しない限り残す。
      detail: s.memo || '', detailKind: 'memo', isLinen: false,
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

  // D-1：カードに出す3行（前置き・本文・補助行）を1か所で決める純関数。
  // 本文＝cardText（無ければ label）。補助行（detail）は本文と二重になるときは出さない：
  //   ・cardText が本文を担うのに detail が旧「指示」文（movement の instruction＝言い換えの重複）のとき
  //   ・正規化して本文（または前置き）と同じ文字列のとき
  // 停車のメモ（detailKind='memo'）は本文と別内容なので残す。
  // cardText が無い（古い GAS）・「その他」は従来どおり label＋detail を出す（二重でないため）。
  function normText_(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function instructionCardLines_(instr) {
    if (!instr) return { preface: '', main: '', detail: '' };
    var ctv = cardTextView_(instr);
    var preface = ctv ? ctv.preface : '';
    var main = ctv ? ctv.text : (instr.label || '');
    var detail = instr.detail || '';
    var nMain = normText_(main);
    if (normText_(preface) === nMain) preface = '';
    if (detail) {
      var isLegacyInstruction = !!(ctv && instr.detailKind === 'instruction');
      if (isLegacyInstruction || normText_(detail) === nMain ||
          (preface && normText_(detail) === normText_(preface))) {
        detail = '';
      }
    }
    return { preface: preface, main: main, detail: detail };
  }

  // ── モック（公開リポジトリのため架空ラベルのみ・自分の分だけ）──────────
  //   契約（getMyDriverOps）とまったく同じ形を返す（normalizeBoard_ を同じく通す）。

  function mockToday_() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  function buildMockResponse_(sample) {
    if (sample === 'twocars') {
      // 2台運転のデモ（倉庫に戻るの「車を選ぶ」確認用）。各車に停車1件ずつ。
      // 倉庫に戻るで vehicleId を省くと GAS は ambiguous_vehicle を返す → 車を選ばせて再送。
      return {
        ok: true, date: mockToday_(), driver: 'あなた',
        cars: [
          { vehicleId: 'V01', slot: 'AM', vehicleName: '車A', areaCode: '', location: '', nextMoveAt: '',
            stops: [stop_('route:V01:AM:1', 1, 'A01', '指示済み', {}, null, null, false, null, 's1')], movements: [] },
          { vehicleId: 'V02', slot: 'PM', vehicleName: '車B', areaCode: '', location: '', nextMoveAt: '',
            stops: [stop_('route:V02:PM:1', 1, 'B01', '指示済み', {}, null, null, false, null, 't1')], movements: [] }
        ],
        linenTasks: []
      };
    }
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
               stops: stops, movements: movements }],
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
      // 手動完了（GAS: driverCompleteTask の模倣）。未完了なら直接「完了」。すでに完了は invalid_transition。
      // 到着と同じ扱い（arrivedAt・リネン連動）。conflictArmed のときは1回だけ衝突を返す。
      complete: function (opts) {
        if (conflictArmed) { conflictArmed = false; return resolve({ ok: false, error: 'conflict', currentUpdatedAt: 's2-x' }); }
        var t = findTask(opts && opts.taskKey);
        if (!t) return resolve({ ok: false, error: 'not_found' });
        if (String(t.status).trim() === '完了') return resolve({ ok: false, error: 'invalid_transition', currentStatus: '完了' });
        t.status = '完了';
        t.updatedAt = 'v' + (++ver);
        var linenCompleted = false;
        if (t.kind === 'リネン搬入' && t.propertyCode) {
          (board.linenTasks || []).forEach(function (lt) {
            if (lt.propertyCode === t.propertyCode) { lt.status = '搬入済み'; lt.doneAt = 'now'; linenCompleted = true; }
          });
        }
        return resolve({ ok: true, taskKey: t.taskKey, status: '完了', updatedAt: t.updatedAt,
                         linenCompleted: linenCompleted, arrivedAt: t.updatedAt });
      },
      // 倉庫に戻る（GAS: driverReturnToWarehouse の模倣）。契約と同じ入出力・エラー種別を返す。
      // その車の movements に「倉庫に戻る（理由）」を1件足すだけ（既存行は消さない）。
      returnToWarehouse: function (opts) {
        opts = opts || {};
        if (!isReturnReason_(opts.reason)) return resolve({ ok: false, error: 'bad_reason' });
        var cars = board.cars || [];
        var vid = (opts.vehicleId == null) ? '' : String(opts.vehicleId);
        if (!vid) {
          if (cars.length === 0) return resolve({ ok: false, error: 'forbidden' });
          if (cars.length >= 2) return resolve({ ok: false, error: 'ambiguous_vehicle',
            vehicles: cars.map(function (c) { return c.vehicleId; }) });
          vid = String(cars[0].vehicleId);
        }
        var car = null;
        cars.forEach(function (c) { if (String(c.vehicleId) === vid) car = c; });
        if (!car) return resolve({ ok: false, error: 'forbidden' });
        var moveId = 'MV-MOCK-' + (++ver);
        var cardText = '倉庫に戻る（' + opts.reason + '）';
        (car.movements = car.movements || []).push(
          mv_('move:' + moveId, '倉庫に戻る', cardText, '', '指示済み', null, null, 'v' + ver,
              { taskType: 'その他', preface: '', cardText: cardText }));
        return resolve({ ok: true, date: board.date, vehicleId: vid, moveId: moveId,
                         kind: '倉庫に戻る', returnReason: opts.reason });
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
      complete: function (cmpOpts) {
        if (opts.useMock) return opts.mock.complete(cmpOpts);
        return call_(buildCompleteRequest_(cmpOpts, opts.getIdToken()));
      },
      returnToWarehouse: function (retOpts) {
        if (opts.useMock) return opts.mock.returnToWarehouse(retOpts);
        return call_(buildReturnRequest_(retOpts, opts.getIdToken()));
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
      legLabel_: legLabel_,
      mapUrl_: mapUrl_,
      mapTargetProperty_: mapTargetProperty_,
      instructionCardLines_: instructionCardLines_,
      buildGetMineRequest_: buildGetMineRequest_,
      buildAdvanceRequest_: buildAdvanceRequest_,
      buildCompleteRequest_: buildCompleteRequest_,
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
      makeApi_: makeApi_,
      WAREHOUSE_RETURN_REASONS: WAREHOUSE_RETURN_REASONS,
      RETURN_REASON_VALUES: RETURN_REASON_VALUES,
      isReturnReason_: isReturnReason_,
      isReturnOtherReason_: isReturnOtherReason_,
      buildReturnRequest_: buildReturnRequest_,
      isReturnAmbiguous_: isReturnAmbiguous_,
      returnAmbiguousVehicles_: returnAmbiguousVehicles_,
      returnSuccessMessage_: returnSuccessMessage_,
      returnErrorMessage_: returnErrorMessage_,
      returnVehiclesOf_: returnVehiclesOf_,
      mergeReturnVehicles_: mergeReturnVehicles_
    };
    return; // Node ではここまで（DOM 糊付けは読み込まない）
  }

  // ── 以下はブラウザ専用の糊付け ──────────────────────────────────

  var CFG = window.DISPATCH_CONFIG || {};
  if (CFG.DRIVER_OPS_UI !== true) return;   // フラグ off なら何もしない（見た目不変）

  // 実 API が既定。ローカル確認は CFG.DRIVER_OPS_MOCK===true でモックに切り替え。
  var USE_MOCK = (CFG.DRIVER_OPS_MOCK === true);

  var S = {
    // today＝実際の今日（操作可否の判定の基準）。viewDate＝画面で選んでいる日付（取得・描画の対象）。
    // 日付送り（driver.js の ◀ 今日 ▶）で viewDate だけが動く。today は固定。
    idToken: null, today: null, viewDate: null, view: null, dataFetchedAt: null,
    refreshSec: 15, timer: null, busy: false, msg: '', okMsg: '', sample: 'linen',
    // 倉庫に戻るのパネル状態。vehicles=null のときはボードの車（S.view.vehicles）を使う。
    ret: { open: false, reason: '', memo: '', vehicleId: '', vehicles: null, msg: '', busy: false },
    // 手動完了（イレギュラー）の確認パネル。open のとき「この移動を完了にしますか？」を出す。
    mc: { open: false, busy: false }
  };
  // 今日を見ているか。今日以外（明日・昨日）は閲覧専用（出発・到着・倉庫に戻るを出さない）。
  // viewDate 未設定（boot 前）は today 扱い＝従来どおり操作可。
  function isViewToday_() { return !S.viewDate || S.viewDate === S.today; }
  // 今日以外のときに画面上部へ出す文言。既存の清掃員画面（cleaner.html）の readonlyNote に合わせる。
  var VIEW_ONLY_NOTE = '閲覧のみ（今日ではありません）';
  function freshRet_() { return { open: false, reason: '', memo: '', vehicleId: '', vehicles: null, msg: '', busy: false }; }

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
  // タイムラインの状態キー（plan/assigned/moving/done）→ u-badge の修飾子。
  // 「予定（plan）」は状態トークンの「未指示（todo）」の見た目を借りる。他はそのまま対応。
  function tlBadgeMod_(cls) { return cls === 'plan' ? 'todo' : cls; }

  function injectStyle_() {
    if (document.getElementById('driver-ops-style')) return;
    // 見た目の値は shared-ui.css のトークン（--ui-*／--st-*／--fs-*／--ui-btn-h-*）だけを使う。
    // 直接の色・サイズは新しく書かない（白は var(--header-fg)、影は中立の rgba のみ）。
    var css =
      '#driver-ops-root { padding: 0 14px; }' +
      '#driver-ops-root .ops-refresh { color:var(--ui-muted); font-size:var(--fs-xs); text-align:right; margin:2px 0 8px; }' +
      '#driver-ops-root .ops-dot { display:inline-block; width:8px; height:8px; border-radius:50%; background:var(--st-done); margin-left:4px; vertical-align:middle; }' +
      '#driver-ops-root .ops-dot.on { animation: opsPulse .9s ease-out; }' +
      '@keyframes opsPulse { 0%{transform:scale(.5);opacity:.4} 100%{transform:scale(1);opacity:1} }' +
      '#driver-ops-root .ops-msg { background:var(--st-problem-bg); border:1px solid var(--st-problem); color:var(--st-problem); border-radius:var(--radius); padding:8px 10px; font-size:var(--fs-sm); margin:8px 0; }' +
      '#driver-ops-root .ops-viewonly { background:var(--st-assigned-bg); border:1px solid var(--st-assigned); color:var(--ui-fg); border-radius:var(--radius); padding:8px 10px; font-size:var(--fs); font-weight:700; text-align:center; margin:8px 0; }' +
      '#driver-ops-root .ops-ok { background:var(--st-done-bg); border:1px solid var(--st-done); color:var(--st-done); border-radius:var(--radius); padding:8px 10px; font-size:var(--fs-sm); margin:8px 0; }' +
      // いまの指示カード：状態の色（地色＋左ボーダー）で出す。文字は現場系の大きさ。
      '#driver-ops-root .ops-card { background:var(--ui-card); color:var(--ui-fg); border:1px solid var(--ui-border); border-left:6px solid var(--st-todo); border-radius:var(--radius); padding:16px; margin:10px 0; font-size:var(--ui-field-fs); box-shadow:0 1px 3px rgba(0,0,0,.08); }' +
      '#driver-ops-root .ops-card.is-assigned { border-left-color:var(--st-assigned); background:var(--st-assigned-bg); }' +
      '#driver-ops-root .ops-card.is-moving { border-left-color:var(--st-moving); background:var(--st-moving-bg); }' +
      '#driver-ops-root .ops-card.is-done { border-left-color:var(--st-done); background:var(--st-done-bg); }' +
      '#driver-ops-root .ops-card.none { border-left-color:var(--st-todo); background:var(--st-todo-bg); }' +
      '#driver-ops-root .ops-card .lbl { font-size:var(--fs-sm); color:var(--ui-muted); display:flex; justify-content:space-between; align-items:center; gap:6px; }' +
      '#driver-ops-root .ops-card .state-badge { background:var(--ui-card); border:1px solid var(--ui-border); color:var(--ui-fg); border-radius:999px; padding:2px 10px; font-weight:700; font-size:var(--fs-xs); white-space:nowrap; }' +
      '#driver-ops-root .ops-card .sameday { background:var(--st-assigned); color:var(--header-fg); border-radius:999px; padding:2px 10px; font-weight:800; font-size:var(--fs-xs); white-space:nowrap; }' +
      '#driver-ops-root .ops-card .preface { font-size:var(--fs); font-weight:700; color:var(--ui-muted); margin:4px 0 0; }' +
      '#driver-ops-root .ops-card .instr { font-size:var(--fs-xl); font-weight:800; line-height:1.25; margin:4px 0 6px; }' +
      '#driver-ops-root .ops-card .detail { font-size:var(--fs-lg); margin-bottom:8px; }' +
      '#driver-ops-root .ops-prop { background:var(--ui-bg); border:1px solid var(--ui-border); border-radius:var(--radius); padding:8px 10px; margin:8px 0 2px; font-size:var(--fs); }' +
      '#driver-ops-root .ops-prop .row { display:flex; gap:8px; margin:2px 0; }' +
      '#driver-ops-root .ops-prop .k { color:var(--ui-muted); flex:0 0 4.5em; }' +
      '#driver-ops-root .ops-prop .v { font-weight:700; flex:1 1 auto; word-break:break-all; }' +
      '#driver-ops-root .ops-map { display:inline-block; margin-top:8px; background:var(--ui-card); color:var(--ui-header); border:1px solid var(--ui-header); border-radius:var(--radius); padding:10px 14px; font-size:var(--fs-lg); font-weight:800; }' +
      // 出発・到着＝主ボタン（緑）。高さは現場系の 48px 以上（--ui-btn-h-field）。済み=灰、先の手順=淡く。
      '#driver-ops-root .ops-btns { display:flex; gap:8px; margin:10px 0 4px; }' +
      '#driver-ops-root .ops-btn { flex:1 1 0; min-height:var(--ui-btn-h-field); border:none; border-radius:var(--radius); font-size:var(--fs-lg); font-weight:800; color:var(--header-fg); padding:6px 4px; background:var(--ui-primary); }' +
      '#driver-ops-root .ops-btn.is-done { background:var(--st-todo); }' +
      '#driver-ops-root .ops-btn.is-future { opacity:.45; }' +
      '#driver-ops-root .ops-btn:active { filter:brightness(.92); }' +
      '#driver-ops-root .ops-note { font-size:var(--fs-sm); color:var(--ui-muted); margin:4px 2px 2px; }' +
      // 今日の予定（タイムライン）＝共通部品 u-row＋u-badge。状態の色はトークン。
      '#driver-ops-root .ops-tl-title { font-size:var(--fs-sm); color:var(--ui-muted); margin:14px 0 6px; }' +
      '#driver-ops-root .ops-tl { border:1px solid var(--ui-border); border-radius:var(--radius); overflow:hidden; background:var(--ui-card); }' +
      '#driver-ops-root .ops-tl-row.is-moving { outline:2px solid var(--st-moving); outline-offset:-2px; }' +
      '#driver-ops-root .ops-tl-row.is-done .u-row__main { color:var(--ui-muted); }' +
      // サンプルバー（モック時のみ・開発確認用）
      '#driver-ops-root .ops-sample { background:var(--ui-header); color:var(--ui-card); font-size:var(--fs-xs); display:flex; gap:6px; align-items:center; flex-wrap:wrap; padding:6px 8px; border-radius:var(--radius); margin:8px 0; }' +
      '#driver-ops-root .ops-sample b { color:var(--ui-card); }' +
      '#driver-ops-root .ops-sample button { border:1px solid var(--ui-border); background:var(--ui-card); color:var(--ui-fg); border-radius:6px; padding:3px 8px; font-size:var(--fs-xs); }' +
      '#driver-ops-root .ops-sample button.active { background:var(--ui-primary); color:var(--header-fg); border-color:var(--ui-primary); font-weight:700; }' +
      '#driver-ops-root .ops-divider { border:0; border-top:1px dashed var(--ui-border); margin:14px 0 4px; }' +
      // 倉庫に戻る：開く=副ボタン（紺枠）、送信=主（緑）、取消=灰。選択中=緑。
      '#driver-ops-root .ops-return { margin:12px 0 4px; }' +
      '#driver-ops-root .ops-return-open { width:100%; min-height:var(--ui-btn-h-field); border:1px solid var(--ui-header); background:var(--ui-card); color:var(--ui-header); border-radius:var(--radius); font-size:var(--fs-lg); font-weight:800; }' +
      '#driver-ops-root .ops-return-open:active { filter:brightness(.95); }' +
      '#driver-ops-root .ops-return-panel { background:var(--ui-card); border:1px solid var(--ui-border); border-radius:var(--radius); padding:12px 14px; margin:12px 0 4px; }' +
      '#driver-ops-root .ops-return-h { font-size:var(--fs-lg); font-weight:800; color:var(--ui-fg); margin:0 0 8px; }' +
      '#driver-ops-root .ops-return-sub { font-size:var(--fs-sm); font-weight:700; color:var(--ui-muted); margin:10px 0 4px; }' +
      '#driver-ops-root .ops-return-reason { display:block; width:100%; text-align:left; min-height:var(--ui-btn-h-office); border:1px solid var(--ui-border); background:var(--ui-card); color:var(--ui-fg); border-radius:var(--radius); padding:8px 12px; margin:6px 0; font-size:var(--fs); }' +
      '#driver-ops-root .ops-return-reason.active { background:var(--ui-primary); color:var(--header-fg); border-color:var(--ui-primary); font-weight:800; }' +
      '#driver-ops-root .ops-return-memo { width:100%; box-sizing:border-box; border:1px solid var(--ui-border); border-radius:var(--radius); padding:8px 10px; font-size:var(--fs); margin:6px 0; font-family:inherit; }' +
      '#driver-ops-root .ops-return-vehicle { display:inline-block; min-height:var(--ui-btn-h-office); border:1px solid var(--ui-border); background:var(--ui-card); color:var(--ui-fg); border-radius:var(--radius); padding:8px 14px; margin:6px 6px 0 0; font-size:var(--fs); font-weight:700; }' +
      '#driver-ops-root .ops-return-vehicle.active { background:var(--ui-primary); color:var(--header-fg); border-color:var(--ui-primary); }' +
      '#driver-ops-root .ops-return-msg { background:var(--st-problem-bg); border:1px solid var(--st-problem); color:var(--st-problem); border-radius:var(--radius); padding:8px 10px; font-size:var(--fs-sm); margin:8px 0 0; }' +
      '#driver-ops-root .ops-return-actions { display:flex; gap:8px; margin-top:12px; }' +
      '#driver-ops-root .ops-return-actions button { flex:1 1 0; min-height:var(--ui-btn-h-office); border:none; border-radius:var(--radius); font-size:var(--fs); font-weight:800; }' +
      '#driver-ops-root .ops-return-cancel { background:var(--btn-cancel); color:var(--header-fg); }' +
      '#driver-ops-root .ops-return-submit { background:var(--ui-primary); color:var(--header-fg); }' +
      '#driver-ops-root .ops-return-submit:disabled { opacity:.5; }' +
      // 手動完了（イレギュラー）：確認パネルは注意色（琥珀）。ボタンは共通部品 u-btn（主＝緑／取消＝灰・48px）。
      '#driver-ops-root .ops-confirm { background:var(--st-assigned-bg); border:1px solid var(--st-assigned); border-radius:var(--radius); padding:12px 14px; margin:10px 0 4px; }' +
      '#driver-ops-root .ops-confirm-msg { font-size:var(--fs-lg); font-weight:800; color:var(--ui-fg); margin-bottom:10px; }' +
      '#driver-ops-root .ops-confirm-actions { display:flex; gap:8px; }' +
      '#driver-ops-root .ops-confirm-actions .u-btn { flex:1 1 0; }' +
      // 「いまの指示」の行のバッジボタン（手動完了）。枠＋矢印で押せると分かる（高さは u-btn--field＝48px）。
      '#driver-ops-root .ops-complete-btn { white-space:nowrap; flex:0 0 auto; }';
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
      '<button data-sample="twocars"' + (S.sample === 'twocars' ? ' class="active"' : '') + '>2台</button>' +
      '<button data-sample="conflict"' + (S.sample === 'conflict' ? ' class="active"' : '') + '>衝突デモ</button>' +
      '</div>') : '';

    var okMsg = S.okMsg ? '<div class="ops-ok">✓ ' + esc_(S.okMsg) + '</div>' : '';
    var msg = S.msg ? '<div class="ops-msg">⚠ ' + esc_(S.msg) + '</div>' : '';
    // 今日以外は閲覧専用。画面上部に案内を出す（文言は清掃員画面に合わせる）。
    var viewOnly = isViewToday_() ? '' : '<div class="ops-viewonly">' + esc_(VIEW_ONLY_NOTE) + '</div>';

    var card, btns = '', note = '';
    if (instr) {
      var p = instr.property || null;
      var propBlock = p ? (
        '<div class="ops-prop">' +
        (p.nickname ? '<div class="row"><span class="k">物件</span><span class="v">' + esc_(p.nickname) + '</span></div>' : '') +
        (p.address ? '<div class="row"><span class="k">住所</span><span class="v">' + esc_(p.address) + '</span></div>' : '') +
        (instr.linen && instr.linen.status ? '<div class="row"><span class="k">リネン</span><span class="v">' + esc_(instr.linen.status) + '</span></div>' : '') +
        '</div>') : '';
      // D-4：地図は「行き先の物件」を開く（出発地・倉庫ではない）。ボタンの文言でも行き先と分かるようにする。
      var mapBtn = instr.mapUrl ? '<button class="ops-map" id="ops-map">🗺 行き先の地図を開く</button>' : '';

      // 段階1＋D-1：新フィールドがあり「その他」でなければ cardText を本文に、preface を上の小さな前置きに。
      // 本文と二重になる補助行は instructionCardLines_ が落とす（見出しと小行の二重表示を防ぐ）。
      var lines = instructionCardLines_(instr);
      var prefaceHtml = lines.preface ? '<div class="preface">' + esc_(lines.preface) + '</div>' : '';

      card =
        '<div class="ops-card is-' + displayStateKey_(state) + '">' +
          '<div class="lbl"><span>いまの指示</span>' +
            (instr.sameDayIn ? '<span class="sameday">同日イン</span>' : '') +
            '<span class="state-badge">' + esc_(stateLabel_(displayStateKey_(state))) + '</span></div>' +
          prefaceHtml +
          '<div class="instr">' + esc_(lines.main) + '</div>' +
          (lines.detail ? '<div class="detail">' + linkify_(lines.detail) + '</div>' : '') +
          propBlock + mapBtn +
        '</div>';

      // 今日だけ操作ボタン（出発・到着）を出す。今日以外（閲覧専用）は出さない。
      if (isViewToday_()) {
        var bs = buttonStates_(state);
        btns = '<div class="ops-btns">' +
          ADVANCE_BUTTONS.map(function (b) {
            return btn_(b.id, b.kind, bs[b.kind], b.label, b.toStateKey);
          }).join('') +
          '</div>';

        if (instr.isLinen) note = '<div class="ops-note">「到着」を押すと（＝完了）、進捗ボードに「リネン搬入済み」が反映されます。</div>';
      }
    } else {
      card = '<div class="ops-card none"><div class="lbl"><span>いまの指示</span></div>' +
             '<div class="instr">指示なし（待機）</div></div>';
    }

    // 手動完了（イレギュラー）の確認。「いまの指示」のバッジボタンを押すと出す。はい＝完了／キャンセル＝そのまま。
    var confirm = (S.mc.open && instr && isViewToday_())
      ? '<div class="ops-confirm">' +
          '<div class="ops-confirm-msg">この移動を完了にしますか？</div>' +
          '<div class="ops-confirm-actions">' +
            '<button type="button" class="u-btn u-btn--primary u-btn--field" id="ops-mc-yes"' +
              (S.mc.busy ? ' disabled' : '') + '>はい（完了にする）</button>' +
            '<button type="button" class="u-btn u-btn--cancel u-btn--field" id="ops-mc-no">キャンセル</button>' +
          '</div>' +
        '</div>'
      : '';

    // 今日の予定＝共通部品の行（u-row）＋状態バッジ（u-badge）。空は u-empty。
    // 「いまの指示」の未完了タスクの行だけ、状態バッジを「手動完了」ボタンにする（矢印＋枠で押せると分かる・48px）。
    // 順番を飛ばさないよう、対象は「いまの指示」の1行だけ（一覧の他の行は従来どおりのバッジ）。
    var curKey = (instr && instr.taskKey) ? instr.taskKey : '';
    var timeline = '<div class="ops-tl-title">今日の予定</div>' +
      (tl.length
        ? '<div class="ops-tl">' + tl.map(function (t) {
            var isCurrent = isViewToday_() && curKey && t.taskKey === curKey &&
                            (t.cls === 'assigned' || t.cls === 'moving');
            var right = isCurrent
              ? '<button type="button" class="u-btn u-btn--secondary u-btn--field ops-complete-btn" id="ops-complete-badge">' +
                  esc_(t.stateLabel) + ' →完了</button>'
              : '<span class="u-badge u-badge--' + tlBadgeMod_(t.cls) + '">' + esc_(t.stateLabel) + '</span>';
            return '<div class="u-row ops-tl-row is-' + t.cls + '">' +
              '<span class="u-row__main">' + esc_(t.label) + '</span>' + right + '</div>';
          }).join('') + '</div>'
        : '<div class="u-empty">予定はまだありません</div>');

    var refresh = '<div class="ops-refresh">自動更新 ' + S.refreshSec + 's' +
      '<span class="ops-dot" id="ops-dot"></span>　最終取得 ' + clock_(S.dataFetchedAt) + '</div>';

    root.innerHTML = sampleBar + viewOnly + okMsg + msg + refresh + card + btns + note + confirm +
      returnSectionHtml_() + timeline + '<hr class="ops-divider">';
    root.hidden = false;
    wire_();
  }

  // 「倉庫に戻る」セクション。運転者の車が無ければ出さない。
  // 閉じているときはボタン1つ。開いているときは理由5択＋（その他は）メモ＋（2台以上なら）車選択。
  function returnSectionHtml_() {
    if (!isViewToday_()) return '';          // 今日以外は閲覧専用＝倉庫に戻るは出さない
    var boardVehicles = (S.view && S.view.vehicles) || [];
    if (!boardVehicles.length) return '';   // 運転者でない日は出さない
    if (!S.ret.open) {
      return '<div class="ops-return">' +
        '<button type="button" class="ops-return-open" id="ops-return-open">🏠 Return to warehouse / 倉庫に戻る</button></div>';
    }
    var candidates = S.ret.vehicles || boardVehicles;   // ambiguous 応答があればそれを優先
    var needVehicle = candidates.length >= 2;
    var reasons = WAREHOUSE_RETURN_REASONS.map(function (r) {
      var sel = (S.ret.reason === r.value) ? ' active' : '';
      return '<button type="button" class="ops-return-reason' + sel + '" data-reason="' + esc_(r.value) + '">' +
        esc_(r.label) + '</button>';
    }).join('');
    var memo = isReturnOtherReason_(S.ret.reason)
      ? '<div class="ops-return-sub">Note / メモ</div>' +
        '<textarea class="ops-return-memo" id="ops-return-memo" rows="2" ' +
        'placeholder="Enter a note / メモを入力">' + esc_(S.ret.memo) + '</textarea>'
      : '';
    var vehSel = needVehicle
      ? '<div class="ops-return-sub">Vehicle / 車</div>' +
        candidates.map(function (c) {
          var id = String(c.vehicleId);
          var name = c.vehicleName || id;
          var sel = (S.ret.vehicleId === id) ? ' active' : '';
          return '<button type="button" class="ops-return-vehicle' + sel + '" data-vehicle="' + esc_(id) + '">' +
            esc_(name) + '</button>';
        }).join('')
      : '';
    var rmsg = S.ret.msg ? '<div class="ops-return-msg">⚠ ' + esc_(S.ret.msg) + '</div>' : '';
    return '<div class="ops-return-panel">' +
      '<div class="ops-return-h">Return to warehouse / 倉庫に戻る</div>' +
      '<div class="ops-return-sub">Reason / 理由</div>' + reasons +
      memo + vehSel + rmsg +
      '<div class="ops-return-actions">' +
        '<button type="button" class="ops-return-cancel" id="ops-return-cancel">Cancel / キャンセル</button>' +
        '<button type="button" class="ops-return-submit" id="ops-return-submit"' +
          (S.ret.busy ? ' disabled' : '') + '>Send / 送信</button>' +
      '</div></div>';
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
    var map = document.getElementById('ops-map');
    if (map) map.addEventListener('click', function () {
      var url = S.view && S.view.instruction && S.view.instruction.mapUrl;
      if (!url) return;
      if (typeof liff !== 'undefined' && liff.openWindow) liff.openWindow({ url: url, external: true });
      else window.open(url, '_blank', 'noopener');
    });

    // 手動完了（イレギュラー）：バッジボタン→確認を出す／はい→完了／キャンセル→そのまま。
    var mcBadge = document.getElementById('ops-complete-badge');
    if (mcBadge) mcBadge.addEventListener('click', openManualComplete_);
    var mcYes = document.getElementById('ops-mc-yes');
    if (mcYes) mcYes.addEventListener('click', submitManualComplete_);
    var mcNo = document.getElementById('ops-mc-no');
    if (mcNo) mcNo.addEventListener('click', cancelManualComplete_);
    var root = document.getElementById('driver-ops-root');
    var sb = root.querySelector('.ops-sample');
    if (sb) sb.addEventListener('click', function (e) {
      var s = e.target && e.target.getAttribute && e.target.getAttribute('data-sample');
      if (!s) return;
      S.sample = s; S.msg = ''; S.okMsg = ''; S.ret = freshRet_(); S.mc = { open: false, busy: false }; mockInstance.setSample(s); load_();
    });

    // 倉庫に戻る：開く / キャンセル / 送信、理由・車の選択、メモ入力。
    var ro = document.getElementById('ops-return-open');
    if (ro) ro.addEventListener('click', openReturn_);
    var rc = document.getElementById('ops-return-cancel');
    if (rc) rc.addEventListener('click', closeReturn_);
    var rs = document.getElementById('ops-return-submit');
    if (rs) rs.addEventListener('click', submitReturn_);
    var memoEl = document.getElementById('ops-return-memo');
    if (memoEl) memoEl.addEventListener('input', function () { S.ret.memo = memoEl.value; });
    var panel = root.querySelector('.ops-return-panel');
    if (panel) panel.addEventListener('click', function (e) {
      var t = e.target;
      var reason = t && t.getAttribute && t.getAttribute('data-reason');
      if (reason != null && reason !== '') { selectReason_(reason); return; }
      var veh = t && t.getAttribute && t.getAttribute('data-vehicle');
      if (veh != null && veh !== '') { S.ret.vehicleId = veh; S.ret.msg = ''; render_(); }
    });
  }

  function openReturn_() { S.ret = freshRet_(); S.ret.open = true; render_(); }
  function closeReturn_() { S.ret = freshRet_(); render_(); }
  function selectReason_(reason) {
    S.ret.reason = reason;
    if (!isReturnOtherReason_(reason)) S.ret.memo = '';   // その他以外はメモ不要
    S.ret.msg = '';
    render_();
  }

  // 送信：理由（と2台以上なら車）を確かめてから driverReturnToWarehouse を呼ぶ。
  // 成功で緑の確認を出しパネルを閉じて getMyDriverOps を再取得。
  // ambiguous_vehicle は候補を出して選ばせ（再送）、他のエラーは理由を添えて出す。
  function submitReturn_() {
    if (!isViewToday_()) return;   // 今日以外は閲覧専用（安全ガード）
    if (S.ret.busy) return;
    if (!isReturnReason_(S.ret.reason)) {
      S.ret.msg = returnErrorMessage_({ ok: false, error: 'bad_reason' }); render_(); return;
    }
    var candidates = S.ret.vehicles || (S.view && S.view.vehicles) || [];
    var needVehicle = candidates.length >= 2;
    if (needVehicle && !S.ret.vehicleId) {
      S.ret.msg = returnErrorMessage_({ ok: false, error: 'ambiguous_vehicle' }); render_(); return;
    }
    var vehicleId = needVehicle ? S.ret.vehicleId
      : (candidates.length === 1 ? candidates[0].vehicleId : '');
    S.ret.busy = true; S.ret.msg = ''; render_();
    api.returnToWarehouse({
      date: S.today, reason: S.ret.reason,
      memo: isReturnOtherReason_(S.ret.reason) ? S.ret.memo : '',
      vehicleId: vehicleId
    }).then(function (res) {
      S.ret.busy = false;
      if (res && res.ok) {
        S.okMsg = returnSuccessMessage_(res);
        S.ret = freshRet_();
        render_();
        load_(true);
        setTimeout(function () { S.okMsg = ''; render_(); }, 3000);
        return;
      }
      if (isReturnAmbiguous_(res)) {   // 車の候補を出して選ばせ、vehicleId を付けて再送
        S.ret.vehicles = mergeReturnVehicles_(returnAmbiguousVehicles_(res), (S.view && S.view.vehicles) || []);
        S.ret.vehicleId = '';
      }
      S.ret.msg = returnErrorMessage_(res);
      render_();
    }).catch(function () {
      S.ret.busy = false;
      S.ret.msg = 'Could not send (network). / 送信できませんでした（通信エラー）。';
      render_();
    });
  }

  // 状態を1つ進める（楽観ロック：対象行の updatedAt を expectedUpdatedAt に送る）。
  // dataTo はボタンの data-to（状態キー：moving/arrived/done）。そのまま toStateKey に渡す
  // （stateKeyFromWire_ を噛ませる二重変換をしない＝toStatus が '' に化けるのを防ぐ）。
  function advance_(dataTo) {
    if (!isViewToday_()) return;   // 今日以外は閲覧専用（安全ガード：ボタンは出さないが二重で守る）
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

  // 手動完了（イレギュラー）：出発・到着の押し忘れ救済。確認を挟んでから「いまの指示」を完了にする。
  function openManualComplete_() {
    if (!isViewToday_()) return;                 // 今日以外は閲覧専用
    if (!(S.view && S.view.instruction)) return; // 対象が無ければ出さない
    S.mc = { open: true, busy: false }; render_();
  }
  function cancelManualComplete_() { S.mc = { open: false, busy: false }; render_(); }   // 何も変えない
  function submitManualComplete_() {
    if (!isViewToday_()) { S.mc = { open: false, busy: false }; return; }
    var instr = S.view && S.view.instruction;
    if (!instr) { S.mc = { open: false, busy: false }; render_(); return; }
    if (S.mc.busy) return;
    S.mc.busy = true; render_();
    api.complete({ date: S.today, taskKey: instr.taskKey, expectedUpdatedAt: instr.updatedAt }).then(function (res) {
      S.mc = { open: false, busy: false };
      if (isConflict_(res)) { showMsgThenReload_(conflictMessage_()); return; }
      if (res && res.ok) { load_(true); return; }   // 完了→読み直しで次の移動タスクが「いまの指示」に進む
      showMsgThenReload_(errorMessage_(res));        // invalid_transition（既に完了）等
    }).catch(function () {
      S.mc = { open: false, busy: false };
      showMsgThenReload_('完了にできませんでした（通信エラー）。最新を読み込みます。');
    });
  }

  function load_(silent) {
    if (S.busy) return Promise.resolve();
    S.busy = true;
    pulse_();
    // 取得は「画面で選んだ日付」で行う（自動更新も同じ日付で続く）。
    return api.getMine(S.viewDate).then(function (board) {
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

  // driver.js の日付送り（◀ 今日 ▶）から呼ばれる橋渡し。選んだ日付で取り直す。
  // location.href は使わず、同じ画面のまま viewDate だけ切り替えて getMyDriverOps を呼び直す。
  // 自動更新（startAutoRefresh_）は load_ が S.viewDate を読むので、以後は選んだ日付で続く。
  function setViewDate_(date) {
    var d = String(date || '');
    if (!d || d === S.viewDate) return;   // 同じ日付なら何もしない（余計な再取得を避ける）
    S.viewDate = d;
    S.msg = ''; S.okMsg = ''; S.ret = freshRet_(); S.mc = { open: false, busy: false };   // 日付を変えたら一時状態（エラー・倉庫に戻る・手動完了）をリセット
    load_();
  }

  function boot_() {
    injectStyle_();
    S.today = mockToday_();
    S.viewDate = S.today;   // 初期は今日。以後 driver.js の日付送りで setViewDate_ が動かす。
    // driver.js へ公開（window.RoleNav と同じ作法）。フラグ off ならこの行まで来ないので未公開＝従来どおり。
    window.DriverOps = window.DriverOps || {};
    window.DriverOps.setViewDate = setViewDate_;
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
  function startAfterAuth_() {
    // 入口ガード：driver.js と同じ判定（whoami は role-nav.js が1回だけ呼び共有する）。
    // 弾かれたら指示カードを描画しない。role-nav.js 未ロード・古い応答は true で通す。
    var check = (window.RoleNav && window.RoleNav.accessCheck)
      ? window.RoleNav.accessCheck('driver')
      : Promise.resolve(true);
    check.then(function (allowed) {
      if (allowed === false) return;
      load_().then(startAutoRefresh_);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot_);
  else boot_();
})();
