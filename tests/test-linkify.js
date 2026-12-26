'use strict';

/**
 * linkify.js（共通の URL リンク化）の純関数テスト。
 * operator.html と driver-ops.js が同じこの関数を使う。
 *  - http(s) の URL だけを <a> に。javascript:/data: などの危険なスキームはリンクにしない。
 *  - URL 以外は必ず HTML エスケープ（XSS 防止）。rel="noopener noreferrer" を付ける。
 */

const assert = require('assert');
const { linkifyUrls, escapeHtml } = require('./_webroot').webRequire('linkify.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\nlinkifyUrls');
test('URL は <a> に、前後のテキストはエスケープ', function () {
  var h = linkifyUrls('見て <b> https://example.com/x?a=1 まで');
  assert.ok(h.indexOf('&lt;b&gt;') >= 0, 'テキストはエスケープされる');
  assert.ok(h.indexOf('<a href="https://example.com/x?a=1"') >= 0, 'URL はリンクになる');
  assert.ok(h.indexOf('target="_blank"') >= 0);
  assert.ok(h.indexOf('rel="noopener noreferrer"') >= 0);
});
test('http も https もリンクになる', function () {
  assert.ok(linkifyUrls('http://x/a').indexOf('<a href="http://x/a"') >= 0);
  assert.ok(linkifyUrls('https://x/a').indexOf('<a href="https://x/a"') >= 0);
});
test('URL が無ければただのエスケープ文字列', function () {
  assert.strictEqual(linkifyUrls('a<b>c'), 'a&lt;b&gt;c');
  assert.strictEqual(linkifyUrls(null), '');
  assert.strictEqual(linkifyUrls(undefined), '');
});
test('URL の中に " があってもエスケープされ属性を壊さない', function () {
  var h = linkifyUrls('http://x/a"onerror=1');
  assert.ok(h.indexOf('"onerror') < 0, '生の " は出さない');
  assert.ok(h.indexOf('&quot;onerror') >= 0, 'エスケープされて URL の一部になる');
});
test('危険なスキームはリンクにしない（javascript: / data: はそのままエスケープ）', function () {
  var h1 = linkifyUrls('押して javascript:alert(1) ここ');
  assert.ok(h1.indexOf('<a ') < 0, 'javascript: は <a> にしない');
  assert.ok(h1.indexOf('javascript:alert(1)') >= 0, '素のテキストとして残る');
  var h2 = linkifyUrls('data:text/html,<script>bad</script>');
  assert.ok(h2.indexOf('<a ') < 0, 'data: は <a> にしない');
  assert.ok(h2.indexOf('&lt;script&gt;') >= 0, '中の <script> はエスケープされる');
});
test('複数の URL をすべてリンク化する', function () {
  var h = linkifyUrls('http://a/1 と https://b/2');
  assert.strictEqual((h.match(/<a /g) || []).length, 2);
});

console.log('\nescapeHtml');
test('5文字をエスケープする', function () {
  assert.strictEqual(escapeHtml('&<>"\''), '&amp;&lt;&gt;&quot;&#39;');
  assert.strictEqual(escapeHtml(null), '');
});

console.log('\n' + passed + ' passed');
