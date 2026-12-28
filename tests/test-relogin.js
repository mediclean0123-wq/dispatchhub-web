'use strict';

/**
 * ログイン期限切れから入り直せること（fix/board-relogin）のテスト。
 *
 * 症状：idToken が切れても liff.isLoggedIn() は true のままで、古い idToken を使い続けて
 * unauthorized になり、再読み込みしても直らない。対策：期限切れの案内に「ログインし直す」
 * ボタンを出し、押したら liff.logout() のあと liff.login()（pc-admin の doRelogin と同じ）。
 * LINE アプリ内（isInClient）は logout/login が使えないので再読み込みで入り直す。
 * 自動では呼ばず（ボタンのみ）ループしない。
 *
 * board.html / operator.html / cleaner.html / driver.js の4画面を確認する。
 * doRelogin 相当の関数はソースから切り出し、stub した liff/location で実際に動かす。
 */

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const webroot = require('./_webroot');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
function section(s) { console.log(s); }

function read(f) { return fs.readFileSync(webroot.webPath(f), 'utf8'); }

// 文字列・コメントを飛ばして open の '{' に対応する '}' を返す。
function matchBrace(src, open) {
  let depth = 0, i = open;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && n === '*') { i = src.indexOf('*/', i + 2) + 2; continue; }
    if (c === '"' || c === "'" || c === '`') { const q = c; i++; while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; i++; } i++; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
    i++;
  }
  throw new Error('brace not matched');
}
function extractFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  assert.ok(i >= 0, name + ' が見つかる');
  const open = src.indexOf('{', i);
  return src.slice(i, matchBrace(src, open) + 1);
}

// doRelogin 相当を stub 環境で動かし、呼ばれた順番を記録する。
function runRelogin(src, fnName, opts) {
  opts = opts || {};
  const calls = [];
  const ctx = {
    S: opts.S || {},
    liff: {
      isInClient: function () { return !!opts.inClient; },
      logout: function () { calls.push('logout'); },
      login: function () { calls.push('login'); if (opts.loginThrows) throw new Error('login not allowed'); }
    },
    location: { reload: function () { calls.push('reload'); } },
    sessionStorage: { _d: {}, setItem: function (k, v) { this._d[k] = v; }, getItem: function (k) { return this._d[k] || null; }, removeItem: function (k) { delete this._d[k]; } },
    console: console
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  ctx[fnName]();
  return { calls: calls, ctx: ctx };
}

const FILES = [
  { f: 'board.html',    fn: 'doRelogin'  },
  { f: 'operator.html', fn: 'doRelogin'  },
  { f: 'cleaner.html',  fn: 'doRelogin'  },
  { f: 'driver.js',     fn: 'doRelogin_' }
];

section('\n各画面に doRelogin があり、外部ブラウザでは logout → login の順に呼ぶ');
FILES.forEach(function (it) {
  const src = extractFn(read(it.f), it.fn);
  test(it.f + '：外部ブラウザは liff.logout() のあと liff.login()', function () {
    const r = runRelogin(src, it.fn, { inClient: false });
    assert.deepStrictEqual(r.calls, ['logout', 'login'], 'logout→login の順');
  });
  test(it.f + '：LINE アプリ内（isInClient）は再読み込みで入り直す（login は呼ばない）', function () {
    const r = runRelogin(src, it.fn, { inClient: true });
    assert.deepStrictEqual(r.calls, ['reload'], 'reload だけ');
  });
  test(it.f + '：二重起動しない（_reloggingIn 中は何もしない）', function () {
    const r = runRelogin(src, it.fn, { inClient: false, S: { _reloggingIn: true } });
    assert.deepStrictEqual(r.calls, [], '進行中は logout/login/reload を呼ばない');
  });
});

section('\n期限切れの案内に「ログインし直す」ボタンを出す（自動では呼ばない＝ループしない）');

test('board.html：期限切れバナーに「ログインし直す」ボタン。handleUnauthorized は自動で doRelogin しない', function () {
  const B = read('board.html');
  assert.ok(/ログインし直す/.test(B), 'ボタンの文言がある');
  assert.ok(/class="relogin-btn"[^>]*onclick="doRelogin\(\)"/.test(B), 'ボタンは doRelogin を呼ぶ');
  const hu = extractFn(B, 'handleUnauthorized');
  assert.ok(hu.indexOf('doRelogin') < 0, 'handleUnauthorized は自動で doRelogin を呼ばない');
  assert.ok(hu.indexOf("session-banner').hidden = false") >= 0, 'バナーを出す');
});

test('operator.html：unauthorized で showUnauthorized（ボタン）を出し、自動 relogin しない', function () {
  const O = read('operator.html');
  assert.ok(/function showUnauthorized/.test(O), 'showUnauthorized がある');
  assert.ok(/board\.error === 'unauthorized'\)\s*\{\s*showUnauthorized\(/.test(O), 'unauthorized で showUnauthorized を出す');
  const su = extractFn(O, 'showUnauthorized');
  assert.ok(/btn-relogin/.test(su) && /ログインし直す/.test(su), '「ログインし直す」ボタンを出す');
  assert.ok(/addEventListener\('click', doRelogin\)/.test(su), 'ボタンのクリックで doRelogin（自動では呼ばない）');
  assert.ok(su.indexOf('doRelogin()') < 0, '自動では doRelogin を呼ばない');
});

test('cleaner.html：unauthorized は showUnauthorized（ボタン）。showError(t(errUnauth)) は残さない', function () {
  const C = read('cleaner.html');
  assert.ok(/function showUnauthorized/.test(C), 'showUnauthorized がある');
  assert.ok(C.indexOf("showError(t('errUnauth'))") < 0, '古い showError(errUnauth) は残っていない');
  assert.ok(/id="btn-relogin"/.test(C), 'relogin ボタンの要素がある');
  assert.ok(/btnRelogin:\s*'ログインし直す'/.test(C) && /btnRelogin:\s*'Log in again'/.test(C), 'ja/en の文言がある');
  assert.ok(/getElementById\('btn-relogin'\)[\s\S]{0,60}addEventListener\('click', doRelogin\)/.test(C), 'ボタンに doRelogin を結線');
  const su = extractFn(C, 'showUnauthorized');
  assert.ok(su.indexOf('doRelogin()') < 0, '自動では doRelogin を呼ばない');
});

test('driver.js：callApi_ が unauthorized を検知し、load_ で showRelogin_（ボタン）を出す', function () {
  const D = read('driver.js');
  const ca = extractFn(D, 'callApi_');
  assert.ok(/error === 'unauthorized'/.test(ca) && /isUnauthorized = true/.test(ca), 'unauthorized を検知する');
  assert.ok(/err\.isUnauthorized\) \{ showRelogin_\(\); return; \}/.test(D), 'load_ の catch で showRelogin_ を出す');
  const sr = extractFn(D, 'showRelogin_');
  assert.ok(/ログインし直す/.test(sr) && /addEventListener\('click', doRelogin_\)/.test(sr), 'ボタンのクリックで doRelogin_');
  assert.ok(sr.indexOf('doRelogin_()') < 0, '自動では doRelogin_ を呼ばない');
});

console.log('\n' + passed + ' tests passed.');
