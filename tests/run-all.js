'use strict';
// tests/ 内の test-*.js を順に実行する（GAS 側リポジトリと同じ方式）。
const fs = require('fs');
const path = require('path');
const dir = __dirname;
fs.readdirSync(dir)
  .filter(f => /^test-.+\.js$/.test(f))
  .sort()
  .forEach(f => {
    console.log('\n--- ' + f + ' ---');
    require(path.join(dir, f));
  });
