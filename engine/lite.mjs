// No-JavaScript, read-only snapshot of the dashboard, rebuilt by GitHub Actions.
// The pages are public to anyone with the link, so contact emails are masked and
// phone numbers, reply text and reply addresses are never written.
import { series, totals, sequenceStats, campaignStats, campaignSequences, templateStats, mailboxToday, contactIndex, withoutHidden } from '../app/assets/js/core/stats.js';
import { zoned } from '../app/assets/js/core/schedule.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const num = (n) => Number(n || 0).toLocaleString('en-IN');
const pct = (n, d) => (d ? `${((n / d) * 100).toFixed(1)}%` : '—');
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const fmtDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fullName = (c) => [c.firstName, c.lastName].filter(Boolean).join(' ');

function fmtRel(iso, now) {
  const mins = Math.max(0, Math.round((now - new Date(iso)) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

export function maskEmail(e) {
  const [local = '', domain = ''] = String(e || '').split('@');
  return domain ? `${local.slice(0, 1)}•••@${domain}` : '—';
}

const STYLE = `
:root{--bg:#fff;--card:#fff;--text:#0e0e0e;--text-2:#4a4a4a;--muted:#6b6b6b;--line:#e3e3e3;--accent:#e4002b;--c-sent:#d9d9d9}
@media(prefers-color-scheme:dark){:root{--bg:#0e0e0e;--card:#141414;--text:#f3f3f3;--text-2:#c4c4c4;--muted:#a3a3a3;--line:#2c2c2c;--accent:#ff1f4b;--c-sent:#3a3a3a}}
*{box-sizing:border-box}body{font:14px/20px Archivo,system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--text);margin:0}
header{border-bottom:1px solid var(--line)}
.bar{max-width:1100px;margin:0 auto;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;gap:8px 16px;flex-wrap:wrap}
h1{font-size:18px;font-weight:800;font-stretch:112%;letter-spacing:-.02em;margin:0}.sub{font-size:12px;color:var(--muted)}
nav{display:flex;flex-wrap:wrap;gap:4px 16px}nav a{color:var(--text-2);text-decoration:none}nav a:hover{color:var(--text);text-decoration:underline}
main{max-width:1100px;margin:0 auto;padding:24px 16px 48px}
section{margin-bottom:32px}h2{font-size:16px;font-weight:800;font-stretch:112%;letter-spacing:-.02em;margin:0 0 12px}h3{font-size:14px;font-weight:500;margin:24px 0 8px;color:var(--text-2)}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:0;padding:16px}
.label{font-size:12px;color:var(--muted)}.value{font-size:28px;line-height:36px;font-weight:500;font-variant-numeric:tabular-nums}
.chart svg{display:block;width:100%;height:auto}.legend{display:flex;gap:16px;font-size:12px;color:var(--muted);margin-top:8px}
.legend i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px}
.table-wrap{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:0}
table{width:100%;border-collapse:collapse}th,td{padding:10px 12px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}
th{font-weight:500;color:var(--muted);font-size:12px}tr:last-child td{border-bottom:0}
.num{text-align:right;font-variant-numeric:tabular-nums}.muted{color:var(--muted)}
.replies{list-style:none;margin:0;padding:0}.replies li{padding:10px 16px;border-bottom:1px solid var(--line)}.replies li:last-child{border-bottom:0}
`;

function page(title, updated, body, here) {
  const link = (href, label) => `<a href="${href}"${here === label ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">
<title>${esc(title)}</title><style>${STYLE}</style></head>
<body><header><div class="bar"><div><h1>EVA</h1><div class="sub">Read-only snapshot · updated ${esc(updated)}</div></div>
<nav>${link('index.html#overview', 'Overview')}${link('index.html#sequences', 'Sequences')}${link('index.html#templates', 'Templates')}${link('index.html#mailboxes', 'Mailboxes')}${link('contacts.html', 'Contacts')}</nav></div></header>
<main>${body}</main></body></html>`;
}

function chart(rows) {
  const max = Math.max(4, ...rows.map((r) => r.sent));
  const step = Math.ceil(max / 4);
  const top = step * 4;
  const [x0, x1, y0, y1] = [44, 690, 16, 190];
  const y = (v) => y1 - ((y1 - y0) * v) / top;
  const bw = (x1 - x0) / rows.length;
  const w = Math.min(28, bw * 0.6);
  let s = `<svg viewBox="0 0 700 220" role="img" aria-label="Emails sent and replies per day, last ${rows.length} days">`;
  for (let v = 0; v <= top; v += step) {
    s += `<line x1="${x0}" x2="${x1}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${x0 - 8}" y="${y(v) + 4}" font-size="11" fill="var(--muted)" text-anchor="end">${v}</text>`;
  }
  rows.forEach((r, i) => {
    const bx = x0 + bw * i + (bw - w) / 2;
    if (r.sent) s += `<rect x="${bx}" y="${y(r.sent)}" width="${w}" height="${y1 - y(r.sent)}" rx="3" fill="var(--c-sent)"/>`;
    if (r.replied) s += `<rect x="${bx}" y="${y(r.replied)}" width="${w}" height="${y1 - y(r.replied)}" rx="3" fill="var(--accent)"/>`;
    if ((rows.length - 1 - i) % 2 === 0) s += `<text x="${bx + w / 2}" y="${y1 + 18}" font-size="11" fill="var(--muted)" text-anchor="middle">${esc(fmtDay(r.day))}</text>`;
  });
  return `${s}</svg>`;
}

function renderIndex(config, activity, now, updated) {
  const tz = config.settings?.timezone || 'UTC';
  const today = zoned(now, tz).date;
  const { config: shown, activity: act } = withoutHidden(config, activity);
  const rows = series(act, 14, tz);
  const t = totals(rows);
  const seqName = new Map(config.sequences.map((s) => [s.id, s.name]));
  const seqOf = new Map(config.enrollments.map((e) => [e.id, e.sequenceId]));

  const card = (label, value) => `<div class="card"><div class="label">${label}</div><div class="value">${value}</div></div>`;
  const replies = (act.replies || []).filter((r) => !r.auto).slice(0, 10).map((r) => {
    const first = String(r.fromName || '').trim().split(/\s+/)[0] || 'Someone';
    return `<li>${esc(first)} <span class="muted">· ${esc(seqName.get(seqOf.get(r.enrollmentId)) || 'Deleted sequence')} · ${esc(fmtRel(r.date, now))}</span></li>`;
  }).join('');

  const campRows = [...(config.campaigns || []), ...(campaignSequences(null, config).length ? [null] : [])].map((c) => {
    const st = campaignStats(c, config, activity);
    return `<tr><td>${c ? esc(c.name) : '<span class="muted">Not in a campaign</span>'}${c?.hideOnOverview ? ' <span class="muted">· hidden on Overview</span>' : ''}</td><td class="num">${num(st.sequences)}</td>
      <td class="num">${num(st.contacts)}</td><td class="num">${num(st.sent)}</td><td class="num">${pct(st.opened, st.reached)}</td><td class="num">${pct(st.replied, st.reached)}</td></tr>`;
  }).join('');
  const seqRows = config.sequences.map((s) => {
    const st = sequenceStats(s, config, activity);
    return `<tr><td>${esc(s.name)}${s.hideOnOverview ? ' <span class="muted">· hidden on Overview</span>' : ''}</td><td>${esc(cap(s.status))}</td>
      <td class="num">${num(st.contacts)}</td><td class="num">${num(st.sent)}</td><td class="num">${pct(st.opened, st.reached)}</td><td class="num">${pct(st.replied, st.reached)}</td></tr>`;
  }).join('');
  const tplRows = config.templates.filter((x) => !x.hidden).map((x) => {
    const st = templateStats(activity, x.id);
    return `<tr><td>${esc(x.name)}</td><td class="num">${num(st.sent)}</td><td class="num">${pct(st.opened, st.sent)}</td><td class="num">${pct(st.replied, st.sent)}</td></tr>`;
  }).join('');
  const mbRows = config.mailboxes.map((m) => `<tr><td>${esc(m.fromName || '')} <span class="muted">${esc(m.email)}</span></td>
      <td class="num">${num(mailboxToday(activity, m, today))}${m.dailyLimit ? ` / ${num(m.dailyLimit)}` : ''}</td></tr>`).join('');
  const table = (head, body, empty) => (body ? `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>` : `<p class="muted">${empty}</p>`);

  return page('EVA overview', updated, `
<section id="overview"><h2>Last 14 days</h2>
<div class="cards">${card('Sent', num(t.sent))}${card('Open rate', pct(t.opened, t.sent))}${card('Reply rate', pct(t.replied, t.sent))}${card('Bounced', num(t.bounced))}</div>
<div class="card chart">${chart(rows)}<div class="legend"><span><i style="background:var(--c-sent)"></i>Sent</span><span><i style="background:var(--accent)"></i>Replied</span></div></div></section>
<section id="replies"><h2>Recent replies</h2>${replies ? `<div class="table-wrap"><ul class="replies">${replies}</ul></div>` : '<p class="muted">No replies yet</p>'}</section>
<section id="campaigns"><h2>Campaigns</h2>${table('<th>Name</th><th class="num">Sequences</th><th class="num">Contacts</th><th class="num">Sent</th><th class="num">Open rate</th><th class="num">Reply rate</th>', campRows, 'No campaigns yet')}</section>
<section id="sequences"><h2>Sequences</h2>${table('<th>Name</th><th>Status</th><th class="num">Contacts</th><th class="num">Sent</th><th class="num">Open rate</th><th class="num">Reply rate</th>', seqRows, 'No sequences yet')}</section>
<section id="templates"><h2>Templates</h2>${table('<th>Name</th><th class="num">Sent</th><th class="num">Open rate</th><th class="num">Reply rate</th>', tplRows, 'No templates yet')}</section>
<section id="mailboxes"><h2>Mailboxes</h2>${table('<th>Sender</th><th class="num">Sent today</th>', mbRows, 'No mailboxes yet')}</section>`, 'Overview');
}

function renderContacts(config, activity, updated) {
  const idx = contactIndex(config, activity);
  const sup = activity.suppressed || {};
  const row = (c) => {
    const st = idx.get(c.id);
    const status = st ? st.status.label : sup[c.email] === 'bounced' ? 'Bounced' : sup[c.email] ? 'Unsubscribed' : 'Not in a sequence';
    return `<tr><td>${esc(fullName(c) || '—')}</td><td>${esc(c.company || '—')}</td><td>${esc(maskEmail(c.email))}</td><td>${esc(c.industry || '—')}</td><td>${esc(st?.sequence || '—')}</td><td>${esc(status)}</td></tr>`;
  };
  const head = '<tr><th>Name</th><th>Company</th><th>Email</th><th>Industry</th><th>Sequence</th><th>Status</th></tr>';
  const byName = (a, b) => (fullName(a) || a.email).localeCompare(fullName(b) || b.email);
  const group = (title, cs) => (cs.length ? `<h3>${esc(title)} <span class="muted">· ${num(cs.length)}</span></h3><div class="table-wrap"><table><thead>${head}</thead><tbody>${[...cs].sort(byName).map(row).join('')}</tbody></table></div>` : '');
  const lists = config.lists || [];
  const known = new Set(lists.map((l) => l.id));
  const groups = lists.map((l) => group(l.name, config.contacts.filter((c) => (c.listIds || []).includes(l.id)))).join('')
    + group('Not in a list', config.contacts.filter((c) => !(c.listIds || []).some((id) => known.has(id))));
  return page('EVA contacts', updated, `<section><h2>Contacts <span class="muted">· ${num(config.contacts.length)}</span></h2>
<p class="muted">Emails are partly hidden because this page is public to anyone with the link</p>${groups || '<p class="muted">No contacts yet</p>'}</section>`, 'Contacts');
}

export function renderLite(config, activity, now = new Date()) {
  const tz = config.settings?.timezone || 'UTC';
  const updated = now.toLocaleString('en-GB', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  return { 'index.html': renderIndex(config, activity, now, updated), 'contacts.html': renderContacts(config, activity, updated) };
}
