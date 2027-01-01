// nightly-kit — what the nightly report emails share: the layout Anthony
// asked every one of them to have (a headline row of four counters, then the
// detail, then traffic), and the one definition of "visitors" they all use.
//
// Anthony, 2026-12-30: "make this identical to the other nightly email formats
// ... where it has at the top 0 0 10 22 like logins/signups/uses ... and
// payments and then add traffic". Anthony, 2027-01-01, on the weekly
// scorecard: "how do we have 500k visitors a month and zero sales?" -- because
// the tracker's "human visitor" count was mostly swarms, see realVisitors().
//
// Zero dependencies, Node 24 ESM. Postgres goes through Bun's client, the way
// every script here already does it.

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

// ------------------------------------------------------------ visitors

/**
 * Real visitors: the human visitors whose browser showed a person was there.
 *
 * The tracker's "human" visitor is any visitor id whose user agent did not give
 * it away. Measured 2026-12-25..2027-01-01 that was 627,175 ids across the
 * fleet, and 166,332 of p0dcasters' 168,109 were one page view and nothing
 * else: a crawler that opens every page in a fresh browser with a current
 * Chrome user agent (nginx shows six UA strings walking /podcast/ with the site
 * itself as referrer). The `engaged` flag (stats.js: real input, or visible and
 * focused for 10 s, never under webdriver) is the tracker's own presence
 * signal, so that is the count.
 *
 * One swarm fakes that too: r4ck.dev's stays on each page long enough to be
 * "engaged" (and clicks "Close" on the dialog), 126,915 engaged ids in the
 * week and only 53 of them with a second page view. A site where at least
 * SWARM_MIN visitors are engaged but fewer than SWARM_MULTI of them ever view
 * a second page is that swarm, and its real visitors are the multi-page ones.
 * Real sites sit at 7-30% (c0mpute 29%, ugig 71%, coinpayportal 8%).
 */
export const SWARM_MIN = 500;
export const SWARM_MULTI = 0.02;

export function realVisitors({ engaged = 0, engagedMulti = 0 } = {}) {
  const e = Number(engaged) || 0, m = Number(engagedMulti) || 0;
  if (e >= SWARM_MIN && m < e * SWARM_MULTI) return { real: m, swarm: true };
  return { real: e, swarm: false };
}

/**
 * The SQL columns realVisitors() needs, for tracker_visitor_daily_stats rows
 * already narrowed to a window. `cond` narrows further (e.g. a day).
 * Columns: human (the old inflated count), engaged, engaged_multi.
 */
export function visitorColumns(cond = 'true', suffix = '') {
  return `count(distinct visitor_id) filter (where coalesce(kind, 'human') = 'human' and (${cond}))::int as human${suffix},
    count(distinct visitor_id) filter (where engaged and (${cond}))::int as engaged${suffix},
    count(distinct visitor_id) filter (where engaged and pageviews >= 2 and (${cond}))::int as engaged_multi${suffix}`;
}

export const VISITORS_NOTE = 'Visitors are real visitors: people whose browser showed someone was there '
  + '(input, or the page visible and focused for 10 seconds). The tracker also labels crawler swarms '
  + '"human"; those are left out and shown as tracker ids.';

// ------------------------------------------------------------ channels

const SEARCH = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|kagi\.com|search\.brave\.com|yandex\.[a-z]+|baidu\.com|ecosia\.org|startpage\.com|search\.yahoo\.com|yahoo\.com|qwant\.com|naver\.com|seznam\.cz|mojeek\.com)$|googlequicksearchbox/;
const AI = /(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|meta\.ai|you\.com|phind\.com|poe\.com|deepseek\.com|grok\.com|mistral\.ai)$/;
const SOCIAL = /(^|\.)(reddit\.com|t\.co|x\.com|twitter\.com|bsky\.app|linkedin\.com|lnkd\.in|facebook\.com|instagram\.com|youtube\.com|news\.ycombinator\.com|threads\.net|tiktok\.com|mastodon\.[a-z.]+|fosstodon\.org|lemmy\.[a-z.]+|discord\.com|telegram\.org|t\.me|pinterest\.com|quora\.com|dev\.to|medium\.com|github\.com)$|^com\.reddit\.frontpage$|^com\.(twitter|linkedin|facebook)\./;
const OUR_ZONES = /(^|\.)(pit\.world|profullstack\.com|w3bs\.org|c0mpute\.com)$/;

/** Channel of one referrer host as seen from `site`; `ours` is every host we run. */
export function channel(ref, site, ours = new Set()) {
  const r = String(ref || '').toLowerCase().replace(/^www\./, '');
  if (!r || r === 'newtab' || r === 'about:blank') return 'direct';
  if (r === site) return 'self';
  if (r.endsWith(`.${site}`) || site.endsWith(`.${r}`) || ours.has(r) || OUR_ZONES.test(r)) return 'ours';
  if (AI.test(r)) return 'ai';
  if (SEARCH.test(r)) return 'search';
  if (SOCIAL.test(r)) return 'social';
  return 'referral';
}

export const CHANNEL_LABEL = { search: 'Search', ai: 'AI', social: 'Social', referral: 'Other sites', ours: 'Our other sites', direct: 'Direct', self: 'Inside the site' };

// ------------------------------------------------------------ payments

/** A payer or merchant address that is us, not a customer. */
export const OURS_EMAIL = /(@([a-z0-9-]+\.)*profullstack\.com$|^ettinger@gmail\.com$|^riotcoder|^chovy@)/i;

// ------------------------------------------------------------ plumbing

export function parseEnv(text) {
  const out = {};
  for (const line of String(text).split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/** Secrets from the environment, else the team vault, else ~/.config/logicsrc/shell.env. */
export function loadSecrets(keys, vault = 'fleet-nightly') {
  const s = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const missing = () => keys.filter((k) => !s[k]);
  if (missing().length) {
    const dir = mkdtempSync(join(tmpdir(), 'nightly-kit-'));
    try {
      execFileSync('logicsrc', ['teams', 'pull', 'profullstack', vault, 'prod', '--env', join(dir, 'env')], { stdio: 'ignore', timeout: 60_000 });
      const pulled = parseEnv(readFileSync(join(dir, 'env'), 'utf8'));
      for (const k of missing()) if (pulled[k]) s[k] = pulled[k];
    } catch { /* fall through */ } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const shell = join(homedir(), '.config/logicsrc/shell.env');
  if (missing().length && existsSync(shell)) {
    const local = parseEnv(readFileSync(shell, 'utf8'));
    for (const k of missing()) if (local[k]) s[k] = local[k];
  }
  if (!s.CRAWLPROOF_TOKEN && keys.includes('CRAWLPROOF_TOKEN')) {
    const f = join(homedir(), '.crawlproof.json');
    if (existsSync(f)) try { s.CRAWLPROOF_TOKEN = JSON.parse(readFileSync(f, 'utf8')).token; } catch { /* none */ }
  }
  return s;
}

const PG_RUNNER = `
const jobs = JSON.parse(await Bun.stdin.text());
const run = async (j) => {
  const db = new Bun.SQL(j.url, { max: 1, connectionTimeout: 20, idleTimeout: 5 });
  try {
    await db.unsafe('set session characteristics as transaction read only');
    await db.unsafe("set statement_timeout = '180s'");
    const [ro] = await db.unsafe('show transaction_read_only');
    if (ro.transaction_read_only !== 'on') throw new Error('session is not read-only');
    return { rows: [...(await db.unsafe(j.query))] };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  } finally {
    await db.close().catch(() => {});
  }
};
process.stdout.write(JSON.stringify(await Promise.all(jobs.map(run))));
`;

/** Read-only queries, one session each; every job answers { rows } or { error }. */
export async function pgJobs(jobs) {
  if (!jobs.length) return [];
  const stdout = await new Promise((resolve, reject) => {
    const child = execFile('bun', ['-e', PG_RUNNER], { timeout: 600_000, maxBuffer: 64 << 20 }, (err, out, errOut) => {
      if (err) reject(new Error(`bun: ${String(errOut || err.message).trim().slice(0, 300)}`));
      else resolve(out);
    });
    child.stdin.end(JSON.stringify(jobs));
  });
  return JSON.parse(stdout);
}

/** SQL through `docker exec <container> psql` (CoinPay's self-hosted Postgres on dev2), one JSON value back. */
export async function psqlJson(container, sqlText, timeout = 120_000) {
  const argv = ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-q', '-v', 'ON_ERROR_STOP=1'];
  const out = await new Promise((resolve, reject) => {
    const child = execFile('docker', argv, { timeout, maxBuffer: 64 << 20 }, (err, o, e) => (err ? reject(new Error(String(e || err.message).trim().slice(0, 300))) : resolve(o)));
    child.stdin.end(`begin transaction read only;\nset local time zone 'UTC';\n${sqlText}\ncommit;\n`);
  });
  // json_agg puts a newline between elements, so the value runs to the end of the output.
  const at = out.search(/^[[{]/m);
  if (at < 0) throw new Error(`no JSON from psql: ${out.slice(0, 200)}`);
  return JSON.parse(out.slice(at).trim());
}

/** host -> Supabase database URL, for every property with its own stack on dev2. */
export function dev2Stacks(dir = process.env.DEV2_FLEET_STATE || join(homedir(), '.local/state/dev2-fleet')) {
  const out = new Map();
  let files = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return out; }
  for (const f of files) {
    try {
      const st = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      const host = String(st.site || '').toLowerCase().replace(/^www\./, '');
      if (host && st.sb_database_url) out.set(host, st.sb_database_url);
    } catch { /* half-written state is the kit's business */ }
  }
  return out;
}

export const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; } };
export const sqlStr = (v) => `'${String(v).replace(/'/g, "''")}'`;

// ------------------------------------------------------------ render

export const C = { INK: '#0b0b0b', MUTE: '#5c5b57', LINE: '#e6e5e1', UP: '#1a7f37', DOWN: '#b42318', ACCENT: '#6d28d9', SOFT: '#f5f3ff', AMBER: '#b54708' };
export const n = (v) => (v === null || v === undefined ? '·' : Number(v).toLocaleString('en-US'));
export const usd = (v) => (v === null || v === undefined ? '·' : `$${Number(v).toFixed(2)}`);
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const plural = (k, word, many = `${word}s`) => `${n(k)} ${Number(k) === 1 ? word : many}`;
const signed = (d, f = n) => (d > 0 ? `+${f(d)}` : d < 0 ? `-${f(-d)}` : '±0');

/** One headline counter: label, value, the value to compare with (or null), a small line under it. */
export function tile({ label, value, prev = null, sub = '', fmt = n, vs = 'the day before' }) {
  const color = prev == null || value == null ? C.MUTE : value > prev ? C.UP : value < prev ? C.DOWN : C.MUTE;
  return `<td style="width:25%;background:${C.SOFT};border-radius:10px;padding:12px 14px;vertical-align:top">
<div style="font-size:12px;color:${C.MUTE};text-transform:uppercase;letter-spacing:.04em">${esc(label)}</div>
<div style="font-size:26px;font-weight:700;margin-top:2px;color:${C.INK}">${fmt(value)}</div>
<div style="font-size:12px;color:${color}">${prev == null || value == null ? '&nbsp;' : `${signed(value - prev, fmt)} vs ${esc(vs)}`}</div>
<div style="font-size:11px;color:${C.MUTE};margin-top:4px">${sub}</div></td>`;
}

export const h2 = (txt) => `<h2 style="font-size:14px;margin:24px 0 8px;border-bottom:2px solid ${C.LINE};padding-bottom:5px;color:${C.INK}">${esc(txt)}</h2>`;
const td = (x, right) => `<td style="padding:6px 8px;border-bottom:1px solid ${C.LINE};${right ? 'text-align:right;' : ''}font-size:13px">${x}</td>`;
/** A label / bold value / grey note row. Values and notes are HTML. */
export const row = (label, value, note = '') => `<tr>${td(esc(label))}${td(`<b>${value}</b>`, true)}${td(`<span style="color:${C.MUTE}">${note}</span>`)}</tr>`;
export const table = (rows) => `<table style="width:100%;border-collapse:collapse">${rows.filter(Boolean).join('\n')}</table>`;
export const small = (x) => `<p style="font-size:12px;color:${C.MUTE};margin:8px 0 0">${x}</p>`;

/**
 * The whole email: a banner (kicker, headline, one-sentence verdict), the four
 * headline tiles, warnings, then sections [{ title, html }], then a footer.
 */
export function page({ kicker, headline, verdict, tiles, warnings = [], sections = [], footer = '' }) {
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:0;background:#faf9f7;color:${C.INK};font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
<div style="max-width:760px;margin:0 auto;padding:22px 16px">
<div style="background:${C.ACCENT};background:linear-gradient(135deg,#2e1065,${C.ACCENT});color:#fff;border-radius:14px;padding:18px 20px">
<div style="font-size:12px;opacity:.8;letter-spacing:.05em;text-transform:uppercase">${esc(kicker)}</div>
<div style="font-size:22px;font-weight:700;margin:4px 0 6px">${esc(headline)}</div>
<div style="font-size:14px;opacity:.92">${esc(verdict)}</div>
</div>
<div style="background:#fff;border-radius:14px;padding:6px 14px 16px;margin-top:12px;border:1px solid ${C.LINE}">
<table style="width:100%;border-collapse:separate;border-spacing:6px 10px"><tr>
${tiles.map(tile).join('\n')}
</tr></table>
${warnings.map((w) => `<div style="font-size:13px;margin:6px 6px 0;padding:9px 12px;border-left:3px solid ${C.AMBER};background:#fef0c7;color:${C.AMBER}">${esc(w)}</div>`).join('\n')}
${sections.filter((s) => s && s.html).map((s) => h2(s.title) + s.html).join('\n')}
</div>
<p style="font-size:11px;color:${C.MUTE};margin:14px 4px 0">${footer}</p>
</div></body></html>`;
}

/**
 * Who paid: 'ours' (our own address), 'unknown' (no email, or a placeholder
 * address on one of our own domains such as <account-id>@users.<site>), or
 * 'outside' (a real customer). Only 'outside' is revenue (cfo skill).
 */
export function payerKind(email, ourHosts = []) {
  const e = String(email || '').trim().toLowerCase();
  if (!e || !e.includes('@')) return 'unknown';
  if (OURS_EMAIL.test(e)) return 'ours';
  const domain = e.split('@').pop();
  if (ourHosts.some((h) => domain === h || domain.endsWith(`.${h}`))) return 'unknown';
  return 'outside';
}

/** Every settled payment on every CoinPay rail in the last `days`, one row each (see payerKind). */
export const COINPAY_PAYMENTS_SQL = (days = 31) => `
select coalesce(json_agg(z), '[]') from (
  select 'crypto' rail, p.confirmed_at::date::text d, p.amount::float amt, lower(b.name) biz, lower(coalesce(p.metadata->>'property','')) prop,
         lower(coalesce(p.metadata->>'email', p.metadata->>'customer_email', '')) payer, lower(m.email) merchant
  from payments p join businesses b on b.id = p.business_id join merchants m on m.id = b.merchant_id
  where p.status in ('confirmed','forwarding','forwarded','forwarding_failed','completed') and p.currency = 'USD' and p.confirmed_at >= current_date - ${Number(days)}
  union all
  select 'paypal', coalesce(t.captured_at, t.created_at)::date::text, (t.amount - coalesce(t.refunded_amount, 0))::float, lower(coalesce(t.description,'')), '', lower(coalesce(t.payer_email,'')), lower(coalesce(m.email,''))
  from paypal_transactions t left join merchants m on m.id = t.merchant_id
  where t.status = 'completed' and t.currency = 'USD' and coalesce(t.captured_at, t.created_at) >= current_date - ${Number(days)}
  union all
  select 'card', s.created_at::date::text, s.amount / 100.0, '', '', '', lower(coalesce(m.email,''))
  from stripe_transactions s left join merchants m on m.id = s.merchant_id
  where s.status = 'completed' and s.currency ilike 'usd' and s.created_at >= current_date - ${Number(days)}
) z;`;

export const COINPAY_DB_CONTAINER = process.env.CP_DB_CONTAINER || 'coinpayportal-com-supabase-db';

/** Whether a CoinPay payment row was for `site` (metadata property, or the business / description names it). */
export function paymentIsFor(p, site) {
  return p.prop === site || String(p.biz || '').includes(site);
}
