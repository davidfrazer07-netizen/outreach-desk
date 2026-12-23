// One contact: who they are, and a journey chart of every campaign and sequence they have been in.
// Each campaign is a station on a vertical line; each sequence runs across from it, email by email,
// with what happened (sent, opened, branch taken, reply) and what is still to come (dashed).
import { html, icon, fmt, ago, fullName } from '../ui.js';
import { state } from '../store.js';
import { enrollmentStatus } from '../core/stats.js';
import { nextStep, stepAt } from '../core/schedule.js';
import { editContact } from './contacts.js';

const DAY = 86400000;
const when = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const whenTime = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const stepTitle = (key) => (key === 'first' ? 'Email 1' : `Follow-up ${Number(key.split('.')[1]) + 1}`);

function tplName(seq, key, templateId) {
  const tpls = state.config.templates;
  const id = templateId || stepAt(seq || {}, key)?.variants?.find((v) => v.templateId)?.templateId;
  return tpls.find((t) => t.id === id)?.name || '';
}

/** Everything one enrollment did, as chart pieces in order. */
function pieces(e, seq) {
  const p = state.activity.progress[e.id];
  const out = [];
  const msgs = p?.messages || [];
  const firstSent = msgs.find((m) => m.stepKey === 'first');

  // Email 1
  if (firstSent) out.push({ kind: 'node', state: 'done', key: 'first', msg: firstSent, subject: p.threadSubject });
  else out.push({ kind: 'node', state: e.status === 'active' && seq?.status === 'active' ? 'next' : 'planned', key: 'first', note: e.status === 'active' ? (seq?.status === 'active' ? 'Goes out next send window' : 'Sequence is paused') : 'Not sent' });

  // The branch: opened or not
  if (firstSent && seq) {
    if (p.track) {
      const opened = p.track === 'opened';
      const days = (seq.notOpened || [])[0]?.delayDays;
      out.push({ kind: 'fork', taken: opened ? 'yes' : 'no', label: opened ? 'Opened' : 'Not opened', sub: opened ? (p.openedAt ? when(p.openedAt) : '') : `${days ?? ''} days, no open` });
    } else if (!(p.replied || p.bounced || p.unsubscribed || p.done)) {
      out.push({ kind: 'fork', taken: 'pending', label: 'Opened?', sub: 'Waiting to see' });
    }
  }

  // Follow-ups already sent
  for (const m of msgs.filter((x) => x.stepKey !== 'first')) out.push({ kind: 'node', state: 'done', key: m.stepKey, msg: m });

  // What is still to come (up to two steps)
  const stopped = !p || p.replied || p.bounced || p.unsubscribed || p.done || e.status !== 'active';
  if (seq && p?.sent > 0 && !stopped) {
    const probe = JSON.parse(JSON.stringify(p));
    const nx = nextStep(seq, probe, Date.now());
    const track = probe.track || (p.opened ? 'opened' : 'notOpened');
    const rest = (seq[track] || []).slice(probe.track ? probe.trackIndex : 0, (probe.track ? probe.trackIndex : 0) + 2);
    rest.forEach((st, i) => {
      const key = `${track}.${(probe.track ? probe.trackIndex : 0) + i}`;
      let note = '';
      if (i === 0 && nx.dueAt && Number.isFinite(nx.dueAt)) note = nx.dueAt <= Date.now() ? 'Due now' : `Due ${when(new Date(nx.dueAt).toISOString())}`;
      else if (i === 0 && nx.dueAt === Infinity) note = 'Only if they open';
      else if (!probe.track && track === 'notOpened') note = `If no open in ${st.delayDays} days`;
      else note = `${st.delayDays} days later`;
      out.push({ kind: 'node', state: i === 0 ? 'next' : 'planned', key, note });
    });
  }

  // How it ended
  const evs = state.activity.events.filter((x) => x.enrollmentId === e.id);
  const at = (type) => evs.find((x) => x.type === type)?.t;
  const reply = state.activity.replies.find((r) => r.enrollmentId === e.id && !r.auto);
  if (p?.replied) out.push({ kind: 'end', tone: 'reply', icon: 'reply', label: 'Replied', sub: reply?.date || at('replied') ? when(reply?.date || at('replied')) : '' });
  else if (p?.bounced) out.push({ kind: 'end', tone: 'bad', icon: 'alert', label: 'Bounced', sub: at('bounced') ? when(at('bounced')) : '' });
  else if (p?.unsubscribed) out.push({ kind: 'end', tone: 'bad', icon: 'ban', label: 'Unsubscribed', sub: at('unsubscribed') ? when(at('unsubscribed')) : '' });
  else if (p?.done) out.push({ kind: 'end', tone: 'done', icon: 'check', label: 'Finished', sub: p.lastSentAt ? `Last email ${when(p.lastSentAt)}` : '' });
  else if (e.status === 'removed') out.push({ kind: 'end', tone: 'done', icon: 'x', label: 'Taken out', sub: '' });
  else if (e.status === 'paused') out.push({ kind: 'end', tone: 'done', icon: 'pause', label: 'Paused', sub: '' });
  else if (seq && p?.sent > 0) out.push({ kind: 'end', tone: 'open', icon: 'flag', label: 'Sequence ends', sub: '' });
  return out;
}

function nodeHTML(pc, seq, i) {
  if (pc.kind === 'fork') {
    return html`<div class="jr-fork ${pc.taken}" style="--i:${i}">
      <span class="jr-diamond">${icon(pc.taken === 'yes' ? 'eye' : pc.taken === 'no' ? 'eyeOff' : 'clock')}</span>
      <span class="jr-fork-label">${pc.label}</span>${pc.sub ? html`<span class="jr-fork-sub">${pc.sub}</span>` : ''}</div>`;
  }
  if (pc.kind === 'end') {
    return html`<div class="jr-end ${pc.tone}" style="--i:${i}">${icon(pc.icon)}<span><b>${pc.label}</b>${pc.sub ? html`<small>${pc.sub}</small>` : ''}</span></div>`;
  }
  const m = pc.msg;
  const name = tplName(seq, pc.key, m?.templateId);
  return html`<div class="jr-node ${pc.state} ${m?.openedAt ? 'opened' : ''}" style="--i:${i}" title="${pc.subject || name}">
    <div class="jr-node-head"><span class="jr-step">${stepTitle(pc.key)}</span>${pc.state === 'done' ? icon('send') : pc.state === 'next' ? icon('clock') : ''}</div>
    <div class="jr-tpl">${pc.subject || name || 'No template'}</div>
    ${m ? html`<div class="jr-when">Sent ${whenTime(m.at)}</div>
      ${m.openedAt ? html`<div class="jr-chip">${icon('eye')}Opened ${when(m.openedAt)}</div>` : html`<div class="jr-chip none">Not opened</div>`}`
      : html`<div class="jr-when">${pc.note || 'Planned'}</div>`}
  </div>`;
}

function track(list, seq) {
  const out = [];
  list.forEach((pc, i) => {
    if (i) {
      const prev = list[i - 1];
      const future = pc.kind === 'node' && pc.state !== 'done' || (pc.kind === 'end' && pc.tone === 'open') || (pc.kind === 'fork' && pc.taken === 'pending');
      const hot = pc.kind === 'end' && pc.tone === 'reply';
      out.push(html`<span class="jr-link ${future ? 'future' : ''} ${hot ? 'hot' : ''} ${prev.kind === 'fork' && prev.taken === 'yes' ? 'yes' : ''}" style="--i:${i}"></span>`);
    }
    out.push(nodeHTML(pc, seq, i));
  });
  return out;
}

export default {
  rerenderOn: ['activity', 'config'],
  render(root, { param }) {
    const { config, activity } = state;
    const c = config.contacts.find((x) => x.id === param);
    if (!c) {
      root.innerHTML = html`<div class="empty"><h3>Contact not found</h3><a class="btn" href="#/contacts">Back to contacts</a></div>`.s;
      return;
    }
    const seqs = new Map(config.sequences.map((s) => [s.id, s]));
    const camps = new Map((config.campaigns || []).map((x) => [x.id, x]));
    const start = (e) => activity.progress[e.id]?.messages?.[0]?.at || e.createdAt || '';
    const ens = config.enrollments.filter((e) => e.contactId === c.id).sort((a, b) => String(start(a)).localeCompare(String(start(b))));

    // Group by campaign, in the order the contact first met each one
    const groups = [];
    for (const e of ens) {
      const seq = seqs.get(e.sequenceId);
      const cid = seq?.campaignId && camps.has(seq.campaignId) ? seq.campaignId : null;
      let g = groups.find((x) => x.id === cid);
      if (!g) { g = { id: cid, camp: cid ? camps.get(cid) : null, rows: [] }; groups.push(g); }
      g.rows.push({ e, seq });
    }

    const all = ens.map((e) => activity.progress[e.id]).filter(Boolean);
    const sent = all.reduce((a, p) => a + (p.sent || 0), 0);
    const opened = all.reduce((a, p) => a + (p.messages || []).filter((m) => m.openedAt).length, 0);
    const replies = activity.replies.filter((r) => ens.some((e) => e.id === r.enrollmentId) && !r.auto);
    const lists = (c.listIds || []).map((id) => config.lists?.find((l) => l.id === id)?.name).filter(Boolean);
    const sup = activity.suppressed?.[c.email];
    const box = (id) => config.mailboxes.find((m) => m.id === id)?.email || '';
    let n = 0;

    root.innerHTML = html`
      <button class="jr-back" id="back">${icon('left')}Back</button>
      <div class="page-head jr-head">
        <div><div class="jr-kicker">Contact</div><h1 class="jr-name">${fullName(c)}</h1>
          <div class="sub">${[c.company, c.industry].filter(Boolean).join(' · ')}</div>
          <div class="jr-facts"><span>${icon('mail')}${c.email}</span>${c.phone ? html`<span class="num">${c.phone}</span>` : ''}
            ${lists.map((l) => html`<span class="jr-list">${icon('list')}${l}</span>`)}
            ${sup ? html`<span class="tag"><span class="dot err"></span>${sup === 'bounced' ? 'Bounced' : 'Unsubscribed'}</span>` : ''}</div></div>
        <div class="actions"><button class="btn" id="edit">${icon('pen')}Edit contact</button></div>
      </div>
      <div class="jr-stats">
        <div><b class="num">${fmt(groups.filter((g) => g.id).length)}</b><span>Campaigns</span></div>
        <div><b class="num">${fmt(ens.length)}</b><span>Sequences</span></div>
        <div><b class="num">${fmt(sent)}</b><span>Emails sent</span></div>
        <div><b class="num">${fmt(opened)}</b><span>Opened</span></div>
        <div class="${replies.length ? 'hot' : ''}"><b class="num">${fmt(replies.length)}</b><span>Replies</span></div>
      </div>
      <section class="card jr-card">
        <div class="card-head"><h2>Journey</h2>
          <div class="right legend jr-legend"><span><i class="l-done"></i>Happened</span><span><i class="l-future"></i>Still to come</span><span><i class="l-reply"></i>Reply</span></div></div>
        ${groups.length ? html`<div class="jr">
          ${groups.map((g) => html`<div class="jr-camp ${g.id ? '' : 'loose'}">
            <div class="jr-station"><span class="jr-dot"></span>
              <div><div class="jr-kicker">${g.id ? 'Campaign' : 'No campaign'}</div>
              ${g.id ? html`<a class="jr-camp-name" href="#/campaigns/${g.id}">${g.camp.name}</a>` : html`<span class="jr-camp-name">Not in a campaign</span>`}</div></div>
            ${g.rows.map(({ e, seq }) => {
              const st = enrollmentStatus(e, activity.progress[e.id]);
              const list = pieces(e, seq);
              const row = html`<div class="jr-seq" style="--r:${n}">
                <div class="jr-seq-head">${icon('split')}
                  ${seq ? html`<a href="#/sequences/${seq.id}">${seq.name}</a>` : html`<span>Deleted sequence</span>`}
                  <span class="muted">${box(e.mailboxId) ? `from ${box(e.mailboxId)}` : ''}${activity.progress[e.id]?.messages?.[0] ? ` · started ${when(activity.progress[e.id].messages[0].at)}` : ''}</span>
                  <span class="tag right"><span class="dot ${({ err: 'err', ok: 'ok', accent: 'acc' })[st.tone] || ''}"></span>${st.label}</span></div>
                <div class="jr-track">${track(list, seq)}</div></div>`;
              n++;
              return row;
            })}
          </div>`)}
          <div class="jr-now"><span class="jr-dot"></span><span>Now</span></div>
        </div>` : html`<div class="empty"><p>Not in any sequence yet</p><a class="btn sm" href="#/contacts">Add from Contacts</a></div>`}
      </section>
      ${replies.length ? html`<section class="card" style="margin-top:16px"><div class="card-head"><h2>Replies</h2><a class="right btn ghost sm" href="#/replies">All replies</a></div>
        <ul class="jr-replies">${replies.map((r) => html`<li>${icon('reply')}<div><div><b>${r.subject || '(no subject)'}</b> <span class="muted">· ${seqs.get(config.enrollments.find((e) => e.id === r.enrollmentId)?.sequenceId)?.name || ''}</span></div>
          <p class="sec">${r.snippet}</p></div><span class="when">${ago(r.date)}</span></li>`)}</ul></section>` : ''}`.s;

    document.title = `${fullName(c)} · EVA`;
    root.querySelector('#back').addEventListener('click', () => { if (history.length > 1) history.back(); else location.hash = '#/contacts'; });
    root.querySelector('#edit')?.addEventListener('click', () => editContact(c.id));
    // Keep each track scrolled to its latest step
    root.querySelectorAll('.jr-track').forEach((t) => { t.scrollLeft = t.scrollWidth; });
  },
};
