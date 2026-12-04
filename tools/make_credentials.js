#!/usr/bin/env node
/* Gives every roster row a random password. The scrypt hash goes into the roster CSV (safe to commit) and the plain passwords go to a
 * separate CSV that must stay out of git, so you can hand them to the students or sign in yourself.
 *   node tools/make_credentials.js <credentials.csv> [--roster server/roster/hostelA-roster.csv] [--all]
 * Rows that already have a hash are left alone unless --all is given. The credentials file must be outside this folder. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { hashPassword, blockOf, parseCsv, DEFAULT_ADMINS } = require('../server/server.js');
const args = process.argv.slice(2), flag = n => args.includes(n), val = n => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
const out = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--roster');
const rosterFile = path.resolve(val('--roster') || path.join(__dirname, '..', 'server', 'roster', 'hostelA-roster.csv'));
if (!out) { console.error('usage: node tools/make_credentials.js <credentials.csv> [--roster file] [--all]'); process.exit(1); }
const outFile = path.resolve(out), repo = path.resolve(__dirname, '..');
if (outFile === repo || outFile.startsWith(repo + path.sep)) { console.error('Put the credentials file outside the repository so it is never committed.'); process.exit(1); }

const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';          // no 0/O, 1/l/I
const makePassword = () => Array.from({ length: 10 }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join('');
const cell = v => (/[",\n\r]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));

(async () => {
  const rows = parseCsv(fs.readFileSync(rosterFile, 'utf8').replace(/^﻿/, '')), head = rows.shift().map(h => h.trim().toLowerCase());
  const col = k => head.indexOf(k); if (['name', 'email', 'room', 'password_hash'].some(k => col(k) < 0)) throw new Error('The roster needs the columns name, email, room, password_hash.');
  const rc = col('roll_number'), creds = [['name', 'email'].concat(rc >= 0 ? ['roll_number'] : [], ['room', 'block', 'password', 'role'])]; let made = 0;
  for (const r of rows) {
    if (r[col('password_hash')] && !flag('--all')) continue;
    const pw = makePassword(), blk = blockOf(r[col('room')]); r[col('password_hash')] = await hashPassword(pw); made++;
    creds.push([r[col('name')], r[col('email')]].concat(rc >= 0 ? [r[rc]] : [], [r[col('room')], blk ? `${blk.id.replace('B', '-B')} (rooms ${blk.rooms.replace('–', '-')})` : '', pw, DEFAULT_ADMINS.includes(r[col('email')].toLowerCase()) ? 'administrator' : 'student']));
  }
  fs.writeFileSync(rosterFile, [head.map(cell).join(',')].concat(rows.map(r => r.map(cell).join(','))).join('\n') + '\n');
  if (made) fs.writeFileSync(outFile, creds.map(r => r.map(cell).join(',')).join('\n') + '\n', { mode: 0o600 });
  console.log(`${made} password(s) set. Hashes written to ${rosterFile}.` + (made ? ` Plain passwords written to ${outFile} (keep it private).` : ''));
})().catch(e => { console.error(e.message); process.exit(1); });
