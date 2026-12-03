// map.js — 物件の地図（マップ）表示のロジック（M2 → M3）
//
// 役割分担：
//   - 純関数（色の割り当て・凡例・表示範囲・ポップアップ HTML・経路線の組み立て）は
//     Node でテストする（tests/test-map.js）。
//   - DOM / Leaflet / ネットワークの糊付けは薄く保つ（下の自己ブート部）。
//
// M3 の範囲：loadProps_ を認証つき GAS API（getPropertyGeo・today=1）に差し替え、
//   その日の担当者・進捗・リネンを座標と一緒に受け取って描く。担当者別の色分けは
//   M2 で用意済み（markerColorFor_ / pickAssigneeColor_ / buildLegend_ の 'assignee' モード）。
//   callApi と idToken は initMap_ の呼び出し側（map.html）から注入する。
//
// 公開リポジトリ（dispatchhub-web）なので、実際の住所・座標・物件名はここに書かない。

(function (global) {
  'use strict';

  // ── ユーティリティ ───────────────────────────────────────────────────

  function escapeHtml_(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // 緯度経度が数値として有効な物件だけを残す（座標が無い物件は地図に出さない）。
  // null / undefined / 空文字は Number() が 0 に化けるので、先に弾く。
  function hasCoord_(v) {
    return v !== null && v !== undefined && v !== '' && isFinite(Number(v));
  }
  function filterGeocoded_(props) {
    if (!Array.isArray(props)) return [];
    return props.filter(function (p) {
      return p && hasCoord_(p.lat) && hasCoord_(p.lng);
    });
  }

  // ── 色の割り当て ─────────────────────────────────────────────────────

  // 彩度・明度を抑えた固定パレット（ピンが白文字でも読める濃さ）。
  var PALETTE = [
    '#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4',
    '#008080', '#9a6324', '#800000', '#808000', '#000075'
  ];
  var NO_KEY_COLOR = '#9aa5b1'; // エリア無し・担当者未定のときの灰色

  // 文字列から安定したハッシュ（同じ文字列は常に同じ色）。
  function hashString_(s) {
    var str = String(s == null ? '' : s);
    var h = 0;
    for (var i = 0; i < str.length; i++) {
      h = (h * 31 + str.charCodeAt(i)) | 0;
    }
    return Math.abs(h);
  }

  // キー（エリア名・担当者名）から安定した色を返す。空なら灰色。
  function colorForKey_(key) {
    var k = String(key == null ? '' : key).trim();
    if (!k) return NO_KEY_COLOR;
    return PALETTE[hashString_(k) % PALETTE.length];
  }

  function pickAreaColor_(area)      { return colorForKey_(area); }
  function pickAssigneeColor_(name)  { return colorForKey_(name); }

  // 表示モードに応じてピンの色を返す。mode: 'area'（既定）/ 'assignee'。
  function markerColorFor_(prop, mode) {
    prop = prop || {};
    if (mode === 'assignee') return pickAssigneeColor_(prop.assignee);
    return pickAreaColor_(prop.area);
  }

  // ── 凡例 ─────────────────────────────────────────────────────────────

  // 表示中の物件から、凡例（ラベル・色）を重複なし・名前順で組む。
  // mode: 'area' ならエリア名、'assignee' なら担当者名を見出しにする。
  function buildLegend_(props, mode) {
    var list = filterGeocoded_(props);
    var seen = {};
    var out = [];
    list.forEach(function (p) {
      var key = (mode === 'assignee') ? (p.assignee || '') : (p.area || '');
      var label = key || (mode === 'assignee' ? '担当未定' : 'エリア未設定');
      if (seen[label]) return;
      seen[label] = true;
      out.push({ label: label, color: colorForKey_(key) });
    });
    out.sort(function (a, b) { return a.label < b.label ? -1 : (a.label > b.label ? 1 : 0); });
    return out;
  }

  // ── 表示範囲 ─────────────────────────────────────────────────────────

  // 全ピンが収まる矩形 [[minLat,minLng],[maxLat,maxLng]] を返す。無ければ null。
  function computeBounds_(props) {
    var list = filterGeocoded_(props);
    if (!list.length) return null;
    var minLat = Infinity, minLng = Infinity, maxLat = -Infinity, maxLng = -Infinity;
    list.forEach(function (p) {
      var la = Number(p.lat), ln = Number(p.lng);
      if (la < minLat) minLat = la;
      if (la > maxLat) maxLat = la;
      if (ln < minLng) minLng = ln;
      if (ln > maxLng) maxLng = ln;
    });
    return [[minLat, minLng], [maxLat, maxLng]];
  }

  // ── ポップアップ ─────────────────────────────────────────────────────

  // ピンをタップしたときの内容。物件名・担当者・リネン枚数（あれば）。すべてエスケープ。
  function buildPopupHtml_(prop) {
    prop = prop || {};
    var lines = [];
    lines.push('<strong>' + escapeHtml_(prop.name || '(名称なし)') + '</strong>');
    lines.push('担当：' + escapeHtml_(prop.assignee || '未定'));
    if (prop.area) lines.push('エリア：' + escapeHtml_(prop.area));
    if (prop.linen != null && prop.linen !== '') {
      lines.push('リネン：' + escapeHtml_(prop.linen) + ' 枚');
    }
    return lines.join('<br>');
  }

  // ── 経路線（M4 の先取り・純関数のみ。描画は後段） ──────────────────────

  // 車ごとに、確定した送り順（order が正の数）の物件だけを順に結ぶ座標配列を返す。
  // 送り順が未確定（order が無い / 0 以下）の物件は線に含めない（Q-M4 の決定）。
  // 1 台で 2 点以上そろう車だけを返す。
  function buildRouteLines_(props) {
    var list = filterGeocoded_(props);
    var byVehicle = {};
    list.forEach(function (p) {
      var ord = Number(p.order);
      if (!p.vehicle || !isFinite(ord) || ord <= 0) return; // 未確定は線なし
      (byVehicle[p.vehicle] = byVehicle[p.vehicle] || []).push(p);
    });
    var out = [];
    Object.keys(byVehicle).sort().forEach(function (v) {
      var pts = byVehicle[v].slice().sort(function (a, b) {
        return Number(a.order) - Number(b.order);
      });
      if (pts.length < 2) return;
      out.push({
        vehicle: v,
        color: colorForKey_(v),
        coords: pts.map(function (p) { return [Number(p.lat), Number(p.lng)]; })
      });
    });
    return out;
  }

  // ── ダミーデータ（API 注入が無いときのフォールバック・実在しない場所） ──────

  // 実在しない座標（大西洋・ギニア湾沖の赤道付近、実在の物件とは無関係）。
  // 本番は loadProps_ が callApi('getPropertyGeo', today=1) を使う。これは
  // callApi が注入されなかった場合（単体確認など）のフォールバックとしてだけ残す。
  // 公開リポジトリなので、実際の住所・座標・物件名はここに置かない。
  function getDummyProps_() {
    return [
      { code: 'D1', name: 'ダミー物件 A', area: 'エリア1', assignee: '担当アオ', linen: 4, lat: 0.10, lng: 0.10, vehicle: '車1', order: 1 },
      { code: 'D2', name: 'ダミー物件 B', area: 'エリア1', assignee: '担当アオ', linen: 2, lat: 0.14, lng: 0.12, vehicle: '車1', order: 2 },
      { code: 'D3', name: 'ダミー物件 C', area: 'エリア2', assignee: '担当ミドリ', linen: 6, lat: 0.08, lng: 0.18, vehicle: '車1', order: 3 },
      { code: 'D4', name: 'ダミー物件 D', area: 'エリア2', assignee: '担当ミドリ', linen: 3, lat: 0.20, lng: 0.22, vehicle: '車2', order: 1 },
      { code: 'D5', name: 'ダミー物件 E', area: 'エリア3', assignee: '',         linen: 0, lat: 0.25, lng: 0.16, vehicle: '',   order: 0 }
    ];
  }

  // ── DOM / Leaflet の糊付け（薄く） ────────────────────────────────────

  var _state = {
    mode: 'area', map: null, layer: null, routeLayer: null, props: [],
    api: null, idToken: null, date: null
  };

  // 認証つき GAS API（getPropertyGeo・today=1）から、その日の物件を取得する。
  // 返り値は Promise<Array>。api（callApi）が注入されていなければダミーにフォールバックする。
  // 公開リポジトリには座標を置かないので、座標は必ずログイン後のこの API から取る。
  function loadProps_() {
    if (typeof _state.api !== 'function') {
      return Promise.resolve(getDummyProps_());
    }
    return _state.api({
      action:  'getPropertyGeo',
      today:   1,
      date:    _state.date || undefined,
      idToken: _state.idToken
    }).then(function (resp) {
      if (!resp || !resp.ok || !Array.isArray(resp.props)) return [];
      // API のフィールド名（name/lat/lng/area/assignee/status/linen）は
      // この画面が使う prop の形とそろえてあるので、そのまま描画に渡せる。
      return resp.props;
    });
  }

  function renderLegend_() {
    if (typeof document === 'undefined') return;
    var box = document.getElementById('map-legend');
    if (!box) return;
    var entries = buildLegend_(_state.props, _state.mode);
    box.innerHTML = entries.map(function (e) {
      return '<span class="legend-item">' +
             '<span class="legend-dot" style="background:' + e.color + '"></span>' +
             escapeHtml_(e.label) + '</span>';
    }).join('');
  }

  function drawMarkers_() {
    if (!_state.map || typeof L === 'undefined') return;
    if (_state.layer) _state.map.removeLayer(_state.layer);
    _state.layer = L.layerGroup();
    filterGeocoded_(_state.props).forEach(function (p) {
      var color = markerColorFor_(p, _state.mode);
      var marker = L.circleMarker([Number(p.lat), Number(p.lng)], {
        radius: 9, color: '#fff', weight: 2, fillColor: color, fillOpacity: 0.9
      });
      marker.bindPopup(buildPopupHtml_(p));
      _state.layer.addLayer(marker);
    });
    _state.layer.addTo(_state.map);
  }

  function setMode_(mode) {
    _state.mode = (mode === 'assignee') ? 'assignee' : 'area';
    if (typeof document !== 'undefined') {
      ['area', 'assignee'].forEach(function (m) {
        var btn = document.getElementById('map-mode-' + m);
        if (btn) btn.classList.toggle('active', m === _state.mode);
      });
    }
    drawMarkers_();
    renderLegend_();
  }

  // opts: { idToken, callApi, date }（map.html から注入）。Promise を返す（props 取得が非同期のため）。
  function initMap_(opts) {
    if (typeof L === 'undefined' || typeof document === 'undefined') return Promise.resolve();
    opts = opts || {};
    _state.api     = (typeof opts.callApi === 'function') ? opts.callApi : null;
    _state.idToken = opts.idToken || null;
    _state.date    = opts.date || null;

    _state.map = L.map('map');
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(_state.map);

    var areaBtn = document.getElementById('map-mode-area');
    var asgBtn  = document.getElementById('map-mode-assignee');
    if (areaBtn) areaBtn.addEventListener('click', function () { setMode_('area'); });
    if (asgBtn)  asgBtn.addEventListener('click', function () { setMode_('assignee'); });

    return Promise.resolve(loadProps_()).then(function (props) {
      _state.props = Array.isArray(props) ? props : [];
      var bounds = computeBounds_(_state.props);
      if (bounds) _state.map.fitBounds(bounds, { padding: [40, 40] });
      else _state.map.setView([35.68, 139.76], 10);  // 座標ゼロ件のときは東京あたりを表示
      setMode_('area');
    });
  }

  // M4: 地図を壊さずにサイズを測り直す。pc-admin の地図ビューに戻ったときなど、
  // コンテナが隠れていてサイズ 0 だった後に表示されたら呼ぶ。
  function invalidate_() {
    if (_state.map && typeof _state.map.invalidateSize === 'function') {
      _state.map.invalidateSize();
    }
  }

  // M4: ピンだけ取り直して描き直す（「更新」用）。地図インスタンスは作り直さない。
  function reload_() {
    if (!_state.map) return Promise.resolve();
    return Promise.resolve(loadProps_()).then(function (props) {
      _state.props = Array.isArray(props) ? props : [];
      drawMarkers_();
      renderLegend_();
    });
  }

  // 画面に公開する糊付け（map.html・pc-admin.html から呼ぶ）。
  if (typeof global !== 'undefined') {
    global.DispatchMap = {
      initMap_: initMap_, setMode_: setMode_,
      invalidate_: invalidate_, reload_: reload_
    };
  }

  // Node テスト用（ブラウザでは module が無いので無視される）。
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      escapeHtml_: escapeHtml_,
      filterGeocoded_: filterGeocoded_,
      pickAreaColor_: pickAreaColor_,
      pickAssigneeColor_: pickAssigneeColor_,
      markerColorFor_: markerColorFor_,
      buildLegend_: buildLegend_,
      computeBounds_: computeBounds_,
      buildPopupHtml_: buildPopupHtml_,
      buildRouteLines_: buildRouteLines_,
      getDummyProps_: getDummyProps_
    };
  }
})(typeof window !== 'undefined' ? window : this);
