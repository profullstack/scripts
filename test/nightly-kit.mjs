// Tests for lib/nightly-kit.mjs: the one definition of "visitors" and "paid by customers".
import { channel, payerKind, paymentIsFor, realVisitors } from '../lib/nightly-kit.mjs';
let bad = 0;
const eq = (name, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log('FAIL', name, JSON.stringify(got), '!=', JSON.stringify(want)); } };
// Measured 2026-12-25..2027-01-01.
eq('r4ck swarm fakes engaged', realVisitors({ engaged: 126915, engagedMulti: 53 }), { real: 53, swarm: true });
eq('c0mpute is people', realVisitors({ engaged: 1629, engagedMulti: 472 }), { real: 1629, swarm: false });
eq('coinpay single-page people', realVisitors({ engaged: 1326, engagedMulti: 106 }), { real: 1326, swarm: false });
eq('small site never a swarm', realVisitors({ engaged: 120, engagedMulti: 0 }), { real: 120, swarm: false });
eq('missing counts', realVisitors({}), { real: 0, swarm: false });
const hosts = ['infernetprotocol.com', 'smshub.dev'];
eq('outside payer', payerKind('kravtima2005@gmail.com', hosts), 'outside');
eq('our payer', payerKind('anthony@profullstack.com', hosts), 'ours');
eq('placeholder payer', payerKind('11bf4e4a@users.infernetprotocol.com', hosts), 'unknown');
eq('no payer', payerKind('', hosts), 'unknown');
eq('payment by property', paymentIsFor({ prop: 'smshub.dev', biz: '' }, 'smshub.dev'), true);
eq('payment by description', paymentIsFor({ prop: '', biz: 'smshub.dev: a us number, 1 month' }, 'smshub.dev'), true);
eq('other site', paymentIsFor({ prop: 'infernetprotocol.com', biz: 'infernetprotocol.com' }, 'smshub.dev'), false);
eq('self referral', channel('p0dcasters.com', 'p0dcasters.com'), 'self');
eq('cross link', channel('rssamp.com', 'ugig.net', new Set(['rssamp.com'])), 'ours');
eq('search', channel('www.google.com', 'ugig.net'), 'search');
eq('direct', channel('', 'ugig.net'), 'direct');
console.log(bad ? `${bad} failed` : 'nightly-kit: all ok');
process.exit(bad ? 1 : 0);
