'use strict';

/**
 * 管理ボード「先の予定」の 日次／週次／月次 の3表示（第1段階・読むだけ）の純関数。
 *
 * 計画：cleaninghub `docs/plans/2026-12-28-board-future-views.md`（第1段階・§9 決定が優先）。
 *  - エリア別の内訳は今の `byArea`（g1234/g56/g7/g8）をそのまま使う（§9-1）。
 *  - 週次は縦積み（§9-2）。月次の「済/未」は右端に小さく（§9-4）。
 *  - アサイン済みの人の札は色付き。清掃員とドライバーの両方に同じ人が出てよい（§9-5）。
 *  - 倉庫担当は第2段階（WarehouseDuty）。第1段階では倉庫欄は空。
 *
 * ここは GAS を変更せず、既存の読み取り API の返り値だけを組み替える：
 *   getBusyStats / getScheduleRange / getAbsence / getCleanerList / getOperatorCandidates。
 *
 * ブラウザでは window.BoardFuture、Node（テスト）では module.exports として同じ API を公開する。
 * データはすべて架空（A/B・P1 など）。実在の物件名・担当者名はソースに書かない。
 */
(function () {
  function pad2(n) { return String(n).padStart(2, '0'); }

  // 'YYYY-MM-DD' の n 日後。UTC で計算して月またぎ・年またぎに強くする。
  function addDays_(ymd, n) {
    var p = String(ymd).split('-');
    var d = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
    d.setUTCDate(d.getUTCDate() + (n | 0));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  // 曜日番号（0=日 … 6=土）。
  function dow_(ymd) {
    var p = String(ymd).split('-');
    return new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]))).getUTCDay();
  }

  // その週の月曜（月曜はそのまま・土日は直前の月曜へ）。pc-calendar と同じ月曜はじまり。
  function weekStartMonday_(ymd) {
    var w = dow_(ymd);                       // 0..6
    var back = (w === 0) ? 6 : (w - 1);      // 日→6戻す、月→0
    return addDays_(ymd, -back);
  }

  // 月曜から7日ぶんの 'YYYY-MM-DD'。
  function weekDays_(startYmd) {
    var out = [];
    for (var i = 0; i < 7; i++) out.push(addDays_(startYmd, i));
    return out;
  }

  // 'YYYY-MM-DD' → 'YYYY-MM'。
  function monthOf_(ymd) { return String(ymd).slice(0, 7); }

  // 'YYYY-MM' の全日 'YYYY-MM-DD'（1日〜月末）。
  function monthDays_(ym) {
    var p = String(ym).split('-');
    var y = Number(p[0]), m = Number(p[1]);
    var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    var out = [];
    for (var d = 1; d <= last; d++) out.push(ym + '-' + pad2(d));
    return out;
  }

  // 週がまたぐ月の一覧（'YYYY-MM'・重複なし・順序維持）。読み込む月を決めるのに使う。
  function monthsForWeek_(startYmd) {
    var seen = {}, out = [];
    weekDays_(startYmd).forEach(function (d) {
      var ym = monthOf_(d);
      if (!seen[ym]) { seen[ym] = true; out.push(ym); }
    });
    return out;
  }

  var DOW_JP = ['日', '月', '火', '水', '木', '金', '土'];

  // 表示用ラベル { md:'12/29', dow:'火', dowIdx:2 }。
  function dayLabel_(ymd) {
    var p = String(ymd).split('-');
    return { md: Number(p[1]) + '/' + Number(p[2]), dow: DOW_JP[dow_(ymd)], dowIdx: dow_(ymd) };
  }

  // getScheduleRange の items（[{date, staff, cancelled, …}]）→ 日ごとの 済/未 件数。
  // staff が空でない＝アサイン済み／空＝未アサイン（§1-4）。
  // キャンセル済み（cancelled:true）の行は数えない（getBusyStats の合計＝キャンセル除外に合わせる）。
  function assignCountsByDate_(items) {
    var out = {};
    (items || []).forEach(function (it) {
      if (!it || !it.date || it.cancelled === true) return;
      var day = String(it.date);
      if (!out[day]) out[day] = { assigned: 0, unassigned: 0 };
      var hasStaff = String(it.staff == null ? '' : it.staff).trim() !== '';
      if (hasStaff) out[day].assigned++; else out[day].unassigned++;
    });
    return out;
  }

  // 日ごとの「担当に入っている人」の名前リスト（重複なし）。札の色付け用（§9-5）。
  // キャンセル済み（cancelled:true）の行は無視する。
  function assignedStaffByDate_(items) {
    var tmp = {};
    (items || []).forEach(function (it) {
      if (!it || !it.date || it.cancelled === true) return;
      var name = String(it.staff == null ? '' : it.staff).trim();
      if (!name) return;
      var day = String(it.date);
      if (!tmp[day]) tmp[day] = {};
      tmp[day][name] = true;
    });
    var out = {};
    Object.keys(tmp).forEach(function (d) { out[d] = Object.keys(tmp[d]); });
    return out;
  }

  // getAbsence の absences（[{date, staffName}]）→ 日ごとの休み名前リスト（重複なし）。
  function absenceByDate_(absences) {
    var tmp = {};
    (absences || []).forEach(function (a) {
      if (!a || !a.staffName || !a.date) return;
      var day = String(a.date);
      if (!tmp[day]) tmp[day] = {};
      tmp[day][String(a.staffName)] = true;
    });
    var out = {};
    Object.keys(tmp).forEach(function (d) { out[d] = Object.keys(tmp[d]); });
    return out;
  }

  // その日の稼働予定（§7）。
  //  roster        = { cleaners:[name], drivers:[name] }（日付に依らないロスター）
  //  absentNames   = その日の休み名前
  //  assignedNames = その日の担当に入っている名前
  // 返り：{ cleaners:[{name,assigned}], drivers:[{name,assigned}], warehouse:[], absent:[name] }
  //  - 休みの人は清掃員・ドライバーの札から外し、「休み」欄（ロスターにいる人のみ）に出す。
  //  - 担当に入っている人は assigned:true（札を色付けする）。
  //  - 倉庫は第2段階（WarehouseDuty）まで空配列。
  function rosterForDay_(roster, absentNames, assignedNames) {
    roster = roster || {};
    var absentSet = {}, assignedSet = {};
    (absentNames || []).forEach(function (n) { absentSet[String(n)] = true; });
    (assignedNames || []).forEach(function (n) { assignedSet[String(n)] = true; });

    function chips(names) {
      var seen = {}, out = [];
      (names || []).forEach(function (nm) {
        var n = String(nm == null ? '' : nm).trim();
        if (!n || seen[n]) return;
        if (absentSet[n]) return;                 // 休みは札から外す
        seen[n] = true;
        out.push({ name: n, assigned: !!assignedSet[n] });
      });
      return out;
    }

    // 休み欄：ロスター（清掃員∪ドライバー）のうち休みの人（重複なし・清掃員→ドライバー順）。
    var rosterNames = [].concat(roster.cleaners || [], roster.drivers || []);
    var absSeen = {}, absent = [];
    rosterNames.forEach(function (nm) {
      var n = String(nm == null ? '' : nm).trim();
      if (!n || absSeen[n] || !absentSet[n]) return;
      absSeen[n] = true;
      absent.push(n);
    });

    return {
      cleaners:  chips(roster.cleaners),
      drivers:   chips(roster.drivers),
      warehouse: [],            // 第2段階（WarehouseDuty）まで空
      absent:    absent
    };
  }

  // 週次カードの人数（清・運・倉・休）。rosterForDay_ の返りを数えるだけ。
  function personCounts_(dayRoster) {
    dayRoster = dayRoster || {};
    return {
      cleaners:  (dayRoster.cleaners  || []).length,
      drivers:   (dayRoster.drivers   || []).length,
      warehouse: (dayRoster.warehouse || []).length,
      absent:    (dayRoster.absent    || []).length
    };
  }

  // getOperatorCandidates の返り（{ candidates:[{name,canDrive,…}] }）→ ドライバー名（canDrive）。
  // 契約：docs/reports/2026-12-08-driver-api-contract.md §3（Active=FALSE はサーバ除外済み）。
  function driverNamesFromCandidates_(res) {
    if (!res || res.ok !== true || !Array.isArray(res.candidates)) return [];
    var seen = {}, out = [];
    res.candidates.forEach(function (c) {
      var n = String(c && c.name || '').trim();
      if (!n || seen[n] || !c.canDrive) return;
      seen[n] = true;
      out.push(n);
    });
    return out;
  }

  var api = {
    addDays_:               addDays_,
    dow_:                   dow_,
    weekStartMonday_:       weekStartMonday_,
    weekDays_:              weekDays_,
    monthOf_:               monthOf_,
    monthDays_:             monthDays_,
    monthsForWeek_:         monthsForWeek_,
    dayLabel_:              dayLabel_,
    assignCountsByDate_:    assignCountsByDate_,
    assignedStaffByDate_:   assignedStaffByDate_,
    absenceByDate_:         absenceByDate_,
    rosterForDay_:          rosterForDay_,
    personCounts_:          personCounts_,
    driverNamesFromCandidates_: driverNamesFromCandidates_
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.BoardFuture = api;
})();
