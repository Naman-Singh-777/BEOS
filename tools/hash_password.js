#!/usr/bin/env node
/* Prints the password_hash value for the roster CSV:  node tools/hash_password.js 'the password'
 * (Pass the password through your shell history-safe route; the institute should supply hashes, not plain passwords.) */
const { hashPassword } = require('../server/server.js');
const pw = process.argv[2];
if (!pw) { console.error("usage: node tools/hash_password.js '<password>'"); process.exit(1); }
hashPassword(pw).then(h => console.log(h));
