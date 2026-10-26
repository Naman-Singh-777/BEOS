const fs = require('fs'), path = require('path');
const E = require('../js/engine.js');
const win = +process.argv[2], smooth = process.argv[3] === '1';
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'synthetic.json'), 'utf8'));
const r = E.run(raw, { windowMin: win, smooth });
console.log(JSON.stringify(r.wins.map(w => Object.assign({ room: w.room, start: w.start }, w.feats))));
