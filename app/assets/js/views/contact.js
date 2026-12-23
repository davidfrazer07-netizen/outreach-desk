// One contact: who they are, and a journey chart of every campaign and sequence they have been in.
// Each campaign is a station on a vertical line; each sequence runs across from it, email by email,
// with what happened (sent, opened, branch taken, reply) and what is still to come (dashed).
import { html, icon, fmt, ago, fullName } from '../ui.js';
import { state } from '../store.js';
import { enrollmentStatus } from '../core/stats.js';
import { nextStep, stepAt } from '../core/schedule.js';
import { render as merge } from '../core/merge.js';
import { editContact } from './contacts.js';

let openMail = null; // 'enrollmentId|pieceIndex' of the email shown under its sequence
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

function nodeHTML(pc, seq, i, eid) {
  if (pc.kind === 'fork') {
    return html`<div class="jr-fork ${pc.taken}" style="--i:${i}">
      <span class="jr-diamond">${icon(pc.taken === 'yes' ? 'eye' : pc.taken === 'no' ? 'eyeOff' : 'clock')}</span>
      <span class="jr-fork-label">${pc.label}</span>${pc.sub ? html`<span class="jr-fork-sub">${pc.sub}</span>` : ''}</div>`;
  }
  if (pc.kind === 'end') {
    const inner = html`${icon(pc.icon)}<span><b>${pc.label}</b>${pc.sub ? html`<small>${pc.sub}</small>` : ''}</span>`;
    if (pc.tone !== 'reply') return html`<div class="jr-end ${pc.tone}" style="--i:${i}">${inner}</div>`;
    const key = `${eid}|${i}`;
    return html`<button type="button" class="jr-end reply ${openMail === key ? 'is-open' : ''}" style="--i:${i}" data-mail="${key}" aria-expanded="${openMail === key}" title="Show the email thread">${inner}<span class="jr-caret">${icon('down')}</span></button>`;
  }
  const m = pc.msg;
  const name = tplName(seq, pc.key, m?.templateId);
  const key = `${eid}|${i}`;
  return html`<button type="button" class="jr-node ${pc.state} ${m?.openedAt ? 'opened' : ''} ${openMail === key ? 'is-open' : ''}" style="--i:${i}" data-mail="${key}" aria-expanded="${openMail === key}" title="Show this email">
    <div class="jr-node-head"><span class="jr-step">${stepTitle(pc.key)}</span>${pc.state === 'done' ? icon('send') : pc.state === 'next' ? icon('clock') : ''}</div>
    <div class="jr-tpl">${pc.subject || name || 'No template'}</div>
    ${m ? html`<div class="jr-when">Sent ${whenTime(m.at)}</div>
      ${m.openedAt ? html`<div class="jr-chip">${icon('eye')}Opened ${when(m.openedAt)}</div>` : html`<div class="jr-chip none">Not opened</div>`}`
      : html`<div class="jr-when">${pc.note || 'Planned'}</div>`}
    <span class="jr-caret">${icon('down')}</span>
  </button>`;
}

/** One email as this contact got it (or will get it): same subject and body rules as the engine. */
function emailParts(c, e, seq, key, msg) {
  const { config, activity } = state;
  const mb = config.mailboxes.find((x) => x.id === e.mailboxId);
  const p = activity.progress[e.id];
  const tplOf = (k) => config.templates.find((x) => x.id === stepAt(seq || {}, k)?.variants?.find((v) => v.templateId)?.templateId);
  const t = config.templates.find((x) => x.id === msg?.templateId) || tplOf(key);
  const extra = { senderName: mb?.fromName || '' };
  const firstSubject = p?.threadSubject || merge(tplOf('first')?.subject, c, extra);
  const subject = key === 'first' ? firstSubject
    : String(t?.subject || '').trim() ? merge(t.subject, c, extra) : `Re: ${firstSubject}`;
  const body = t ? merge(t.body, c, extra).trim() + (mb?.signature ? `\n\n${mb.signature.trim()}` : '') : '';
  return { mb, t, subject: subject || '(no subject)', body };
}

const NOTE_SENT = 'Rebuilt from the template with this contact’s details. If the template was edited after sending, you see the new wording.';

function mailHTML(c, e, seq, pc) {
  if (!pc) return '';
  if (pc.kind === 'end' && pc.tone === 'reply') return threadHTML(c, e, seq);
  if (pc.kind !== 'node') return '';
  const { mb, t, subject, body } = emailParts(c, e, seq, pc.key, pc.msg);
  const m = pc.msg;
  return html`<div class="jr-mail" role="region" aria-label="${stepTitle(pc.key)} email">
    <div class="jr-mail-head">
      <span class="jr-step">${stepTitle(pc.key)}</span>
      <span class="jr-mail-state">${m ? html`Sent ${whenTime(m.at)}${m.openedAt ? html` · <b>Opened ${whenTime(m.openedAt)}</b>` : ' · Not opened yet'}` : pc.note || 'Not sent yet'}</span>
      <button type="button" class="btn ghost icon sm" data-close-mail aria-label="Close">${icon('x')}</button></div>
    <div class="jr-mail-meta">
      <span>From</span><span>${mb ? `${mb.fromName || ''} <${mb.email}>` : 'Mailbox removed'}</span>
      <span>To</span><span>${fullName(c)} &lt;${c.email}&gt;</span>
      <span>Subject</span><span class="jr-mail-subj">${subject}</span></div>
    ${t ? html`<div class="jr-mail-body">${body}</div>
      ${(t.attachments || []).length ? html`<div class="jr-mail-att">${t.attachments.map((a) => html`<span>${icon('file')}${a.name}</span>`)}</div>` : ''}
      <div class="jr-mail-foot">${m ? NOTE_SENT : 'Preview with this contact’s details.'}<a href="#/templates/${t.id}">Open template</a></div>`
      : html`<p class="muted" style="margin:0;padding:16px">The template for this email was deleted.</p>`}
  </div>`;
}

/** The whole conversation for one sequence: every email sent, then their reply, in time order. */
function threadHTML(c, e, seq) {
  const { activity } = state;
  const p = activity.progress[e.id];
  const sent = (p?.messages || []).map((m) => ({ at: m.at, kind: 'out', key: m.stepKey, m }));
  const got = activity.replies.filter((r) => r.enrollmentId === e.id).map((r) => ({ at: r.date, kind: 'in', r }));
  const items = [...sent, ...got].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const first = sent[0] && emailParts(c, e, seq, 'first', sent[0].m);
  return html`<div class="jr-mail jr-thread" role="region" aria-label="Email thread">
    <div class="jr-mail-head">
      <span class="jr-step">Thread</span>
      <span class="jr-mail-state">${first ? first.subject : ''} · ${sent.length} sent, ${got.length} ${got.length === 1 ? 'reply' : 'replies'}</span>
      <button type="button" class="btn ghost icon sm" data-close-mail aria-label="Close">${icon('x')}</button></div>
    <ol class="jr-msgs">${items.map((it) => {
      if (it.kind === 'in') {
        const r = it.r;
        return html`<li class="jr-msg in">
          <div class="jr-msg-head"><span class="jr-av">${(fullName(c)[0] || '?').toUpperCase()}</span>
            <div><b>${r.fromName || fullName(c)}</b> <span class="muted">&lt;${r.from}&gt;</span><div class="muted">${r.auto ? 'Automatic reply' : 'Replied'} · ${r.subject || ''}</div></div>
            <span class="jr-msg-when">${whenTime(r.date)}</span></div>
          <div class="jr-msg-body">${r.snippet}${(r.snippet || '').length >= 600 ? html`<span class="muted"> … (first 600 characters)</span>` : ''}</div></li>`;
      }
      const { mb, subject, body } = emailParts(c, e, seq, it.key, it.m);
      return html`<li class="jr-msg out">
        <div class="jr-msg-head"><span class="jr-av">${((mb?.fromName || mb?.email || '?')[0]).toUpperCase()}</span>
          <div><b>${mb?.fromName || mb?.email || 'You'}</b> <span class="muted">to ${fullName(c)}</span><div class="muted">${stepTitle(it.key)} · ${subject}</div></div>
          <span class="jr-msg-when">${whenTime(it.at)}${it.m.openedAt ? html`<br><span class="jr-opened">${icon('eye')}Opened ${when(it.m.openedAt)}</span>` : ''}</span></div>
        <div class="jr-msg-body">${body}</div></li>`;
    })}</ol>
    <div class="jr-mail-foot">Your emails are rebuilt from their templates. Their reply shows the new text only, without the quoted history.<a href="#/replies">Open in Replies</a></div>
  </div>`;
}

function track(list, seq, eid) {
  const out = [];
  list.forEach((pc, i) => {
    if (i) {
      const prev = list[i - 1];
      const future = pc.kind === 'node' && pc.state !== 'done' || (pc.kind === 'end' && pc.tone === 'open') || (pc.kind === 'fork' && pc.taken === 'pending');
      const hot = pc.kind === 'end' && pc.tone === 'reply';
      out.push(html`<span class="jr-link ${future ? 'future' : ''} ${hot ? 'hot' : ''} ${prev.kind === 'fork' && prev.taken === 'yes' ? 'yes' : ''}" style="--i:${i}"></span>`);
    }
    out.push(nodeHTML(pc, seq, i, eid));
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

    const still = root.dataset.jrContact === c.id; // re-render of the same contact: no entrance animation
    root.dataset.jrContact = c.id;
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
      <section class="card jr-card ${still ? 'still' : ''}">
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
                <div class="jr-track">${track(list, seq, e.id)}</div>
                ${openMail?.startsWith(`${e.id}|`) ? mailHTML(c, e, seq, list[Number(openMail.split('|')[1])]) : ''}</div>`;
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
    root.querySelectorAll('[data-mail]').forEach((b) => b.addEventListener('click', () => {
      openMail = openMail === b.dataset.mail ? null : b.dataset.mail;
      this.render(root, { param });
      root.querySelector('.jr-mail')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }));
    root.querySelector('[data-close-mail]')?.addEventListener('click', () => { openMail = null; this.render(root, { param }); });
    // Keep each track scrolled to its latest step
    if (!still) root.querySelectorAll('.jr-track').forEach((t) => { t.scrollLeft = t.scrollWidth; });
    // Leaving this contact: next visit animates again and starts with no email open
    return () => { if (location.hash !== `#/contact/${encodeURIComponent(c.id)}` && location.hash !== `#/contact/${c.id}`) { delete root.dataset.jrContact; openMail = null; } };
  },
};
