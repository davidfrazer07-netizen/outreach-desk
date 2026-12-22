// Campaigns group sequences. Lists stay separate, so one list can feed sequences in any campaign.
import { html, icon, $, $$, fmt, pct, toast, dialog, confirmDialog } from '../ui.js';
import { state, update, newId } from '../store.js';
import { campaignStats, campaignSequences, sequenceStats, listContacts } from '../core/stats.js';
import { blankSequence } from './sequences.js';

const statusTag = (s) => html`<span class="tag"><span class="dot ${s.status === 'active' ? 'ok' : ''}"></span>${s.status === 'active' ? 'Active' : 'Paused'}</span>`;
export const campaignStatus = (st) => (st.live ? html`<span class="tag"><span class="dot ok"></span>${st.live === st.sequences ? 'Active' : `${st.live} of ${st.sequences} active`}</span>`
  : html`<span class="tag"><span class="dot"></span>${st.sequences ? 'Paused' : 'Empty'}</span>`);

/** Ask for a name and create a campaign. Resolves with it, or null. */
export async function newCampaign() {
  const name = await dialog({
    title: 'New campaign', submit: 'Create campaign',
    body: html`<div class="stack"><label class="field"><span>Name</span><input class="input" name="name" maxlength="80" placeholder="Bengaluru brokerages, January" required></label>
      <p class="sec" style="margin:0">A campaign holds several sequences, say one per city or segment. Its results add up on the Overview.</p></div>`.s,
    onSubmit: (f) => f.name.value.trim() || false,
  });
  if (!name) return null;
  const c = { id: newId(), name: name.slice(0, 80), createdAt: new Date().toISOString() };
  update((cfg) => { (cfg.campaigns ||= []).push(c); }, { silent: true });
  return c;
}

function listView(root) {
  const { config, activity } = state;
  const camps = config.campaigns || [];
  const loose = campaignSequences(null, config);
  const row = (c) => {
    const st = campaignStats(c, config, activity);
    return html`<tr class="link" data-href="${c ? `#/campaigns/${c.id}` : '#/sequences'}"><td>${c ? c.name : html`<span class="sec">Not in a campaign</span>`}</td>
      <td>${campaignStatus(st)}</td><td class="num">${fmt(st.sequences)}</td><td class="num">${fmt(st.contacts)}</td><td class="num">${fmt(st.sent)}</td>
      <td class="num">${pct(st.opened, st.reached)}</td><td class="num">${pct(st.replied, st.reached)}</td></tr>`;
  };
  root.innerHTML = html`
    <div class="page-head"><div><h1>Campaigns</h1><div class="sub">A campaign groups sequences. Any list can be used in sequences across campaigns</div></div>
      <div class="actions"><button class="btn primary" id="new">${icon('plus')}New campaign</button></div></div>
    ${camps.length || loose.length ? html`<section class="card"><div class="table-wrap"><table class="table">
      <thead><tr><th>Name</th><th>Status</th><th class="num">Sequences</th><th class="num">Contacts</th><th class="num">Sent</th><th class="num">Opened</th><th class="num">Replied</th></tr></thead>
      <tbody>${camps.map(row)}${loose.length ? row(null) : ''}</tbody></table></div></section>`
    : html`<div class="card empty"><h3>No campaigns yet</h3><p>Create a campaign, then add sequences to it. Each sequence can pull contacts from any of your lists.</p>
      <button class="btn primary" id="new2">${icon('plus')}New campaign</button></div>`}`.s;
  const create = async () => { const c = await newCampaign(); if (c) location.hash = `#/campaigns/${c.id}`; };
  $('#new', root)?.addEventListener('click', create);
  $('#new2', root)?.addEventListener('click', create);
  $$('tr[data-href]', root).forEach((tr) => tr.addEventListener('click', () => { location.hash = tr.dataset.href; }));
}

function detail(root, camp) {
  const { config, activity } = state;
  const seqs = campaignSequences(camp, config);
  const st = campaignStats(camp, config, activity);
  const others = config.sequences.filter((s) => s.campaignId !== camp.id);
  // Lists feeding this campaign, and which of its sequences use each.
  const lists = (config.lists || []).map((l) => ({ ...l, n: listContacts(l.id, config).length, by: seqs.filter((s) => (s.listIds || []).includes(l.id)) })).filter((l) => l.by.length);

  root.innerHTML = html`
    <div class="page-head">
      <div style="flex:1;min-width:0"><a href="#/campaigns" class="btn ghost sm" style="margin:0 0 8px -10px">${icon('left')}Campaigns</a>
        <input class="input title-input" id="name" value="${camp.name}" aria-label="Campaign name"></div>
      <div class="actions">
        ${seqs.length ? html`<button class="btn" id="pause-all">${icon(st.live ? 'pause' : 'play')}${st.live ? 'Pause all' : 'Activate all'}</button>` : ''}
        <button class="btn primary" id="new-seq">${icon('plus')}New sequence</button>
        <button class="btn ghost icon danger" id="del" aria-label="Delete campaign">${icon('trash')}</button>
      </div>
    </div>
    <div class="stats">
      <div class="card stat"><div class="label">Contacts</div><div class="figure num">${fmt(st.contacts)}</div><div class="delta">${fmt(st.active)} in progress</div></div>
      <div class="card stat"><div class="label">Emails sent</div><div class="figure num">${fmt(st.sent)}</div><div class="delta">${fmt(st.bounced)} bounced</div></div>
      <div class="card stat"><div class="label">Open rate</div><div class="figure num">${pct(st.opened, st.reached)}</div><div class="delta">${fmt(st.opened)} of ${fmt(st.reached)} emailed</div></div>
      <div class="card stat lead"><div class="label">Reply rate</div><div class="figure num">${pct(st.replied, st.reached)}</div><div class="delta">${fmt(st.replied)} replies</div></div>
    </div>
    <div class="split aside-right">
      <section class="card"><div class="card-head"><h2>Sequences</h2>
        ${others.length ? html`<select class="input sm right" id="move" style="width:auto;height:32px"><option value="">Move a sequence here</option>${others.map((s) => html`<option value="${s.id}">${s.name}</option>`)}</select>` : ''}</div>
        ${seqs.length ? html`<div class="table-wrap"><table class="table">
          <thead><tr><th>Name</th><th>Status</th><th>Lists</th><th class="num">Contacts</th><th class="num">Sent</th><th class="num">Opened</th><th class="num">Replied</th></tr></thead>
          <tbody>${seqs.map((s) => {
            const q = sequenceStats(s, config, activity);
            const ln = (s.listIds || []).map((id) => config.lists?.find((l) => l.id === id)?.name).filter(Boolean);
            return html`<tr class="link" data-href="#/sequences/${s.id}"><td>${s.name}</td><td>${statusTag(s)}</td>
              <td class="sec">${ln.length ? (ln.length > 1 ? `${ln[0]} +${ln.length - 1}` : ln[0]) : '—'}</td>
              <td class="num">${fmt(q.contacts)}</td><td class="num">${fmt(q.sent)}</td><td class="num">${pct(q.opened, q.reached)}</td><td class="num">${pct(q.replied, q.reached)}</td></tr>`;
          })}</tbody></table></div>`
        : html`<div class="empty"><p>No sequences in this campaign yet</p><button class="btn sm" id="new-seq2">${icon('plus')}New sequence</button></div>`}
      </section>
      <aside class="stack">
        <section class="card"><div class="card-head"><h2>Lists used</h2><a class="right btn ghost sm" href="#/contacts">Contacts</a></div>
          <div class="card-pad stack tight">
            ${lists.length ? lists.map((l) => html`<div class="list-row"><span>${icon('list')}${l.name}</span><span class="mono muted">${fmt(l.n)}</span>
              <span class="muted" style="font-size:12px;grid-column:1/-1">In ${l.by.map((s) => s.name).join(', ')}</span></div>`)
            : html`<p class="sec" style="margin:0">No lists yet. Open a sequence and pick lists under Contacts from lists. The same list can be used in other sequences and campaigns.</p>`}
          </div></section>
        <label class="check card card-pad"><input type="checkbox" id="hide" ${camp.hideOnOverview ? 'checked' : ''}><span>Hide from the Overview</span></label>
      </aside>
    </div>`.s;

  $('#name', root).addEventListener('input', (e) => update(() => { camp.name = e.target.value.slice(0, 80) || 'Untitled campaign'; }, { silent: true }));
  const addSeq = () => {
    const s = { ...blankSequence(), campaignId: camp.id, name: `${camp.name}: sequence ${seqs.length + 1}`.slice(0, 80) };
    update((cfg) => cfg.sequences.push(s), { silent: true });
    location.hash = `#/sequences/${s.id}`;
  };
  $('#new-seq', root).addEventListener('click', addSeq);
  $('#new-seq2', root)?.addEventListener('click', addSeq);
  $('#move', root)?.addEventListener('change', (e) => {
    const s = config.sequences.find((x) => x.id === e.target.value);
    if (!s) return;
    update(() => { s.campaignId = camp.id; }, { silent: true });
    toast(`${s.name} moved to ${camp.name}`);
    detail(root, camp);
  });
  $('#pause-all', root)?.addEventListener('click', () => {
    const to = st.live ? 'paused' : 'active';
    // Only sequences that are ready to send are switched on.
    const ready = (s) => s.mailboxIds.length && [s.first, ...s.opened, ...s.notOpened].every((x) => x.variants.every((v) => v.templateId));
    let skipped = 0;
    update(() => { for (const s of seqs) { if (to === 'active' && !ready(s)) { skipped++; continue; } s.status = to; } }, { silent: true });
    toast(to === 'paused' ? 'All sequences paused' : `Sequences activated${skipped ? `, ${skipped} not ready yet (mailbox or templates missing)` : ''}`);
    detail(root, camp);
  });
  $('#hide', root).addEventListener('change', (e) => update(() => { camp.hideOnOverview = e.target.checked; }, { silent: true }));
  $('#del', root).addEventListener('click', async () => {
    if (!(await confirmDialog(`Delete ${camp.name}`, `Its ${seqs.length} ${seqs.length === 1 ? 'sequence keeps' : 'sequences keep'} running, outside any campaign. Lists and contacts aren’t touched.`))) return;
    update((cfg) => { cfg.campaigns = cfg.campaigns.filter((c) => c.id !== camp.id); cfg.sequences.forEach((s) => { if (s.campaignId === camp.id) delete s.campaignId; }); }, { silent: true });
    location.hash = '#/campaigns';
  });
  $$('tr[data-href]', root).forEach((tr) => tr.addEventListener('click', () => { location.hash = tr.dataset.href; }));
}

export default {
  rerenderOn: ['activity'],
  render(root, { param }) {
    const camp = param && (state.config.campaigns || []).find((c) => c.id === param);
    if (param && !camp) { root.innerHTML = html`<div class="empty"><h3>Campaign not found</h3><a class="btn" href="#/campaigns">Back to campaigns</a></div>`.s; return; }
    if (camp) detail(root, camp); else listView(root);
  },
};
