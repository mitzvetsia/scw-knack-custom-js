// Loads src/features/co-status.js (SCW.coStatus) into a jsdom window — the
// CO modules read every status through it (2026-12-29 rename).
const fs = require('fs');
const path = require('path');
module.exports = function loadCoStatus(win) {
  const src = fs.readFileSync(path.join(__dirname, '../src/features/co-status.js'), 'utf8');
  new Function('window', 'document', src)(win, win.document);
  return win.SCW.coStatus;
};
