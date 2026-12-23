import { html, icon, $, $$, fmt, toast, dialog, confirmDialog, download, fullName } from '../ui.js';
import { state, update, newId } from '../store.js';
import { contactsFromCSV, FIELDS, isEmail } from '../core/csv.js';
import { contactIndex } from '../core/stats.js';

const PAGE = 50;
const ui = { q: '', industry: '', status: '', list: '', page: 0, selected: new Set() };
const listName = (file) => file.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Imported contacts';
const listsOf = (c) => (c.listIds || []).map((id) => state.config.lists?.find((l) => l.id === id)?.name).filter(Boolean);

/** Put contacts in a list, creating it from `newName` when listId is 'new'. Returns the list id. */
function addToList(cfg, contactIds, listId, newName) {
  cfg.lists ||= [];
  if (listId === 'new') {
    const name = newName.trim().slice(0, 60);
    const same = cfg.lists.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (same) listId = same.id;
    else { listId = newId(); cfg.lists.push({ id: listId, name, createdAt: new Date().toISOString() }); }
  }
  const ids = new Set(contactIds);
  for (const c of cfg.contacts) if (ids.has(c.id)) c.listIds = [...new Set([...(c.listIds || []), listId])];
  return listId;
}

function listPicker(defaultNew) {
  const lists = state.config.lists || [];
  return html`<div class="grid-2">
    <label class="field"><span>Save to list</span><select class="input" name="list" data-list-pick>
      <option value="new">New list</option>${lists.map((l) => html`<option value="${l.id}">${l.name}</option>`)}<option value="">No list</option></select></label>
    <label class="field" data-new-list><span>List name</span><input class="input" name="listName" maxlength="60" value="${defaultNew}"></label></div>`;
}
document.addEventListener('change', (e) => {
  if (!e.target.matches('[data-list-pick]')) return;
  const box = e.target.form?.querySelector('[data-new-list]');
  if (box) box.style.visibility = e.target.value === 'new' ? '' : 'hidden';
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-del-list]');
  if (b) { b.form.dataset.del = '1'; b.form.requestSubmit(); }
});
const pickedList = (f) => {
  const v = f.list?.value ?? '';
  if (v === 'new' && !f.listName.value.trim()) return null;
  return { list: v, listName: f.listName?.value || '' };
};
const FIELD_LABEL = { firstName: 'First name', lastName: 'Last name', company: 'Company', email: 'Email', industry: 'Industry', phone: 'Phone num' };

function filtered(index) {
  const q = ui.q.toLowerCase();
  return state.config.contacts.filter((c) => {
    if (ui.list === 'none' ? (c.listIds || []).length : ui.list && !(c.listIds || []).includes(ui.list)) return false;
    if (ui.industry && c.industry !== ui.industry) return false;
    const st = index.get(c.id);
    const sup = state.activity.suppressed[c.email];
    if (ui.status === 'none' && st) return false;
    if (ui.status && ui.status !== 'none' && (st?.status.key || (sup ? 'unsubscribed' : '')) !== ui.status) return false;
    if (!q) return true;
    return `${c.firstName} ${c.lastName} ${c.company} ${c.email}`.toLowerCase().includes(q);
  });
}

/**
 * Enroll contacts in a sequence, spreading them across its mailboxes. Skipped: anyone already
 * in this sequence, still mid-way through another one, who replied before, or who unsubscribed
 * or bounced. A contact who finished another sequence can join a new one, so lists can be reused.
 */
export function enroll(contactIds, seq) {
  const { config, activity } = state;
  const busy = new Set();
  const replied = new Set();
  const here = new Set();
  for (const e of config.enrollments) {
    if (e.status === 'removed') continue;
    const p = activity.progress[e.id];
    if (p?.replied) replied.add(e.contactId);
    if (e.sequenceId === seq.id) here.add(e.contactId);
    else if ((e.status === 'active' || e.status === 'paused') && !p?.done) busy.add(e.contactId);
  }
  const byId = new Map(config.contacts.map((c) => [c.id, c]));
  const r = { added: 0, skipped: 0, inOther: 0 };
  const boxes = seq.mailboxIds.length ? seq.mailboxIds : [];
  if (!boxes.length) return { ...r, skipped: contactIds.length };
  update((cfg) => {
    let rr = cfg.enrollments.filter((e) => e.sequenceId === seq.id).length;
    for (const id of new Set(contactIds)) {
      const c = byId.get(id);
      if (!c || here.has(id) || replied.has(id) || activity.suppressed[c.email]) { r.skipped++; continue; }
      if (busy.has(id)) { r.skipped++; r.inOther++; continue; }
      cfg.enrollments.push({ id: newId(), contactId: id, sequenceId: seq.id, mailboxId: boxes[rr++ % boxes.length], status: 'active', createdAt: new Date().toISOString() });
      here.add(id);
      r.added++;
    }
  });
  return r;
}

/** Short note on what enroll() skipped. */
export const skipNote = (r) => (r.skipped ? `, ${fmt(r.skipped)} skipped${r.inOther ? ` (${fmt(r.inOther)} still in another sequence)` : ''}` : '');

/** Use a list in a sequence: everyone in it now is added, and anyone added to it later joins too. */
export function attachList(seq, listId) {
  update(() => { seq.listIds = [...new Set([...(seq.listIds || []), listId])]; }, { silent: true });
  return enroll(state.config.contacts.filter((c) => (c.listIds || []).includes(listId)).map((c) => c.id), seq);
}

/** New people in these lists join every sequence that uses the list. */
function syncLists(listIds, contactIds) {
  if (!listIds.length || !contactIds.length) return;
  for (const seq of state.config.sequences) {
    if (!(seq.listIds || []).some((id) => listIds.includes(id)) || !seq.mailboxIds.length) continue;
    const r = enroll(contactIds, seq);
    if (r.added) toast(`${fmt(r.added)} also added to ${seq.name}, which uses this list`);
  }
}

async function chooseSequence(ids) {
  if (!state.config.sequences.length) { toast('Create a sequence first'); location.hash = '#/sequences'; return; }
  const res = await dialog({
    title: `Add ${fmt(ids.length)} ${ids.length === 1 ? 'contact' : 'contacts'} to a sequence`,
    submit: 'Add to sequence',
    body: html`<div class="stack">
      <label class="field"><span>Sequence</span><select class="input" name="seq">${state.config.sequences.map((s) => html`<option value="${s.id}">${s.name}${s.status !== 'active' ? ` (${s.status})` : ''}</option>`)}</select></label>
      <p class="sec" style="margin:0">Contacts still in another sequence, who replied before, or who unsubscribed or bounced, are skipped. Each contact is assigned one of the sequence’s mailboxes in turn, and every step goes out from that mailbox.</p></div>`.s,
    onSubmit: (f) => f.seq.value,
  });
  if (!res) return;
  const seq = state.config.sequences.find((s) => s.id === res);
  if (!seq.mailboxIds.length) { toast('Pick at least one mailbox for this sequence first'); location.hash = `#/sequences/${seq.id}`; return; }
  const r = enroll(ids, seq);
  ui.selected.clear();
  toast(`${fmt(r.added)} added to ${seq.name}${skipNote(r)}`);
}

async function importFile(file) {
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) { toast('That file is over 10 MB. Split it into smaller files'); return; }
  const text = await file.text();
  // Parse against an empty set so people already in EVA can still join the new list.
  const { contacts: parsed, skipped, missing } = contactsFromCSV(text);
  if (missing.includes('email')) {
    await dialog({ title: 'No email column found', cancel: null, submit: 'OK',
      body: html`<p class="sec" style="margin:0">The first row should be headers: ${FIELDS.map((f) => FIELD_LABEL[f]).join(', ')}.</p>`.s });
    return;
  }
  const byEmail = new Map(state.config.contacts.map((c) => [c.email, c]));
  const contacts = parsed.filter((c) => !byEmail.has(c.email));
  const known = parsed.filter((c) => byEmail.has(c.email)).map((c) => byEmail.get(c.email));
  const seqs = state.config.sequences;
  const total = contacts.length + known.length;
  const res = await dialog({
    title: `Import ${file.name}`,
    submit: total ? (contacts.length ? `Import ${fmt(contacts.length)} contacts` : 'Add to list') : 'Close',
    body: html`<div class="stack">
      <div class="grid-2"><div><div class="sec">New contacts</div><div class="figure num" style="font-size:24px;margin-top:4px">${fmt(contacts.length)}</div></div>
        <div><div class="sec">Skipped</div><div class="figure num" style="font-size:24px;margin-top:4px">${fmt(skipped.length)}</div></div></div>
      ${known.length ? html`<div class="note">${fmt(known.length)} ${known.length === 1 ? 'is' : 'are'} already in EVA. They aren’t added twice, but they join the list</div>` : ''}
      ${missing.length ? html`<div class="note">Columns not found, left blank: ${missing.map((f) => FIELD_LABEL[f]).join(', ')}</div>` : ''}
      ${skipped.length ? html`<details><summary class="sec" style="cursor:pointer">Show skipped rows</summary><ul class="mono muted" style="max-height:160px;overflow:auto;padding-left:16px">${skipped.slice(0, 200).map((s) => html`<li>Line ${s.line}: ${s.reason}</li>`)}</ul></details>` : ''}
      ${total ? listPicker(listName(file.name)) : ''}
      ${contacts.length && seqs.length ? html`<label class="field"><span>Then add them to</span><select class="input" name="seq"><option value="">Don’t add to a sequence yet</option>${seqs.map((s) => html`<option value="${s.id}">${s.name}</option>`)}</select></label>` : ''}
      <div data-err></div>
    </div>`.s,
    onSubmit: (f) => {
      if (!total) return {};
      const l = pickedList(f);
      if (!l) { f.querySelector('[data-err]').innerHTML = html`<div class="note err">Give the new list a name</div>`.s; return false; }
      return { seq: f.seq?.value || '', ...l };
    },
  });
  if (!res || !total) return;
  const now = new Date().toISOString();
  const added = contacts.map((c) => ({ ...c, id: newId(), createdAt: now, source: file.name }));
  let listId = '';
  update((cfg) => {
    cfg.contacts.push(...added);
    if (res.list) listId = addToList(cfg, [...added, ...known].map((c) => c.id), res.list, res.listName);
    if (listId) { ui.list = listId; ui.page = 0; } // show the new list once the page redraws
  });
  const ln = state.config.lists?.find((l) => l.id === listId)?.name;
  toast(`${fmt(added.length)} contacts imported${ln ? ` to ${ln}` : ''}`);
  if (listId) syncLists([listId], [...added, ...known].map((c) => c.id));
  if (res.seq) {
    const seq = seqs.find((s) => s.id === res.seq);
    if (seq.mailboxIds.length) { const r = enroll(added.map((c) => c.id), seq); toast(`${fmt(r.added)} added to ${seq.name}${skipNote(r)}`); }
    else toast('That sequence has no mailbox yet, so contacts were not added');
  }
}

async function chooseList(ids) {
  const res = await dialog({
    title: `Add ${fmt(ids.length)} contacts to a list`, submit: 'Add to list',
    body: html`<div class="stack">${listPicker('')}<div data-err></div></div>`.s,
    onSubmit: (f) => {
      const l = pickedList(f);
      if (!l || !l.list) { f.querySelector('[data-err]').innerHTML = html`<div class="note err">${l ? 'Pick a list' : 'Give the new list a name'}</div>`.s; return false; }
      return l;
    },
  });
  if (!res) return;
  let id = '';
  update((cfg) => { id = addToList(cfg, ids, res.list, res.listName); });
  toast(`Added to ${state.config.lists.find((l) => l.id === id)?.name}`);
  syncLists([id], ids);
}

async function manageList(id) {
  const l = state.config.lists.find((x) => x.id === id);
  if (!l) return;
  const n = state.config.contacts.filter((c) => (c.listIds || []).includes(id)).length;
  const usedBy = state.config.sequences.filter((q) => (q.listIds || []).includes(id)).map((q) => q.name).join(', ');
  const res = await dialog({
    title: 'Edit list', submit: 'Save',
    body: html`<div class="stack"><label class="field"><span>Name</span><input class="input" name="name" maxlength="60" value="${l.name}"></label>
      <p class="sec" style="margin:0">${fmt(n)} contacts. ${usedBy ? `Used in ${usedBy}. ` : ''}Deleting the list keeps the contacts and their sequences.</p>
      <button type="button" class="btn danger sm" data-del-list style="align-self:flex-start">${icon('trash')}Delete list</button></div>`.s,
    onSubmit: (f) => (f.dataset.del ? { del: true } : { name: f.name.value.trim() || l.name }),
  });
  if (!res) return;
  update((cfg) => {
    if (res.del) {
      cfg.lists = cfg.lists.filter((x) => x.id !== id);
      for (const q of cfg.sequences) if (q.listIds?.includes(id)) q.listIds = q.listIds.filter((x) => x !== id);
      for (const c of cfg.contacts) if (c.listIds?.includes(id)) c.listIds = c.listIds.filter((x) => x !== id);
    } else cfg.lists.find((x) => x.id === id).name = res.name;
  });
  if (res.del) { ui.list = ''; toast(`${l.name} deleted, contacts kept`); } else toast('List saved');
}

/** Fix a contact's details. Changes apply from the next email the engine sends. */
export async function editContact(id) {
  const contact = state.config.contacts.find((c) => c.id === id);
  if (!contact) return;
  const flagged = state.activity.suppressed?.[contact.email];
  const result = await dialog({
    title: `Edit ${fullName(contact) || contact.email}`,
    submit: 'Save',
    body: html`<div class="stack">
      ${flagged ? html`<div class="note">This address ${flagged === 'bounced' ? 'bounced' : 'unsubscribed'}. Fixing the email clears that for the new address only. Add them to a sequence again to resume</div>` : ''}
      <div class="grid-2">${Object.entries(FIELD_LABEL).map(([key, label]) => html`<label class="field"><span>${label}</span><input class="input" name="${key}" type="${key === 'email' ? 'email' : 'text'}" maxlength="200" value="${contact[key] ?? ''}" ${key === 'email' ? 'required' : ''}></label>`)}</div>
      <div data-err></div></div>`.s,
    onSubmit(form) {
      const data = Object.fromEntries(new FormData(form));
      for (const k of Object.keys(data)) data[k] = String(data[k]).trim().replace(/\s+/g, ' ').slice(0, 200);
      data.email = data.email.toLowerCase();
      const err = form.querySelector('[data-err]');
      if (!isEmail(data.email)) { err.innerHTML = html`<div class="note err">That email doesn’t look right</div>`.s; return false; }
      if (state.config.contacts.some((c) => c.id !== id && c.email === data.email)) { err.innerHTML = html`<div class="note err">${data.email} is already a contact</div>`.s; return false; }
      return data;
    },
  });
  if (!result) return;
  update((cfg) => { const c = cfg.contacts.find((x) => x.id === id); if (c) Object.assign(c, result); });
  toast('Contact updated');
}

function exportCSV(list) {
  const index = contactIndex(state.config, state.activity);
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['First name', 'Last name', 'Company', 'Email', 'Industry', 'Phone num', 'Lists', 'Sequence', 'Status'].map(q).join(',')];
  for (const c of list) {
    const st = index.get(c.id);
    rows.push([c.firstName, c.lastName, c.company, c.email, c.industry, c.phone, listsOf(c).join('; '), st?.sequence || '', st?.status.label || ''].map(q).join(','));
  }
  download('contacts.csv', rows.join('\n'));
}

export default {
  rerenderOn: ['activity', 'config'],
  render(root) {
    const { config } = state;
    const lists = config.lists || [];
    if (ui.list && ui.list !== 'none' && !lists.some((l) => l.id === ui.list)) ui.list = ''; // list was deleted
    const index = contactIndex(config, state.activity);
    const list = filtered(index);
    const pages = Math.max(1, Math.ceil(list.length / PAGE));
    ui.page = Math.min(ui.page, pages - 1);
    const rows = list.slice(ui.page * PAGE, ui.page * PAGE + PAGE);
    const industries = [...new Set(config.contacts.map((c) => c.industry).filter(Boolean))].sort();
    const sel = ui.selected;
    for (const id of sel) if (!config.contacts.some((c) => c.id === id)) sel.delete(id);
    const allOnPage = rows.length > 0 && rows.every((c) => sel.has(c.id));

    root.innerHTML = html`
      <div class="page-head">
        <div><h1>Contacts</h1><div class="sub">${fmt(config.contacts.length)} people, ${fmt(index.size)} in a sequence</div></div>
        <div class="actions">
          <button class="btn" id="export">${icon('download')}Export</button>
          <label class="btn primary" style="cursor:pointer">${icon('upload')}Upload CSV<input type="file" accept=".csv,text/csv" id="file" hidden></label>
        </div>
      </div>
      ${config.contacts.length === 0 ? html`
        <label class="drop" id="drop" style="display:block">${icon('upload')}
          <div style="color:var(--text);font-weight:500">Drop a CSV here, or click to choose one</div>
          <div class="muted" style="margin-top:4px">Columns: First name, Last name, Company, Email, Industry, Phone num</div>
          <input type="file" accept=".csv,text/csv" id="file2" hidden></label>` : html`
      <section class="card" id="drop-zone">
        <div class="toolbar">
          <div class="search">${icon('search')}<input class="input sm" id="q" placeholder="Search" value="${ui.q}" style="height:32px"></div>
          <select class="input sm" id="lst" style="height:32px"><option value="">All lists</option>${lists.map((l) => html`<option value="${l.id}" ${l.id === ui.list ? 'selected' : ''}>${l.name}</option>`)}${lists.length ? html`<option value="none" ${ui.list === 'none' ? 'selected' : ''}>Not in a list</option>` : ''}</select>
          ${ui.list && ui.list !== 'none' ? html`<button class="btn ghost icon sm" id="edit-list" title="Rename or delete this list" aria-label="Edit list">${icon('pen')}</button>` : ''}
          <select class="input sm" id="ind" style="height:32px"><option value="">All industries</option>${industries.map((i) => html`<option ${i === ui.industry ? 'selected' : ''}>${i}</option>`)}</select>
          <select class="input sm" id="st" style="height:32px">
            ${[['', 'Any status'], ['none', 'Not in a sequence'], ['queued', 'Queued'], ['active', 'In progress'], ['replied', 'Replied'], ['finished', 'Finished'], ['bounced', 'Bounced'], ['unsubscribed', 'Unsubscribed'], ['paused', 'Paused']]
              .map(([v, l]) => html`<option value="${v}" ${v === ui.status ? 'selected' : ''}>${l}</option>`)}</select>
          <div style="margin-left:auto" class="row">
            ${sel.size ? html`<span class="sec">${fmt(sel.size)} selected</span>
              <button class="btn sm" id="add-list">${icon('plus')}Add to list</button>
              <button class="btn sm" id="add-seq">${icon('split')}Add to sequence</button>
              <button class="btn sm" id="pause-sel">${icon('pause')}Stop sequence</button>
              <button class="btn sm danger" id="del-sel">${icon('trash')}Delete</button>` : html`<button class="btn sm" id="sel-all">Select all ${fmt(list.length)}</button>`}
          </div>
        </div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th style="width:44px"><input type="checkbox" class="check" id="page-all" ${allOnPage ? 'checked' : ''} aria-label="Select page"></th>
            <th>Name</th><th>Company</th><th>Email</th><th>List</th><th>Industry</th><th>Phone</th><th>Sequence</th><th>Status</th><th class="edit-col"><span class="sr">Edit</span></th></tr></thead>
          <tbody>${rows.map((c) => {
            const st = index.get(c.id);
            const sup = state.activity.suppressed[c.email];
            return html`<tr class="link" data-contact="${c.id}"><td><input type="checkbox" data-id="${c.id}" ${sel.has(c.id) ? 'checked' : ''} aria-label="Select ${fullName(c)}"></td>
              <td><a class="linkish" href="#/contact/${c.id}">${fullName(c) || c.email}</a></td><td class="sec">${c.company}</td><td class="sec">${c.email}</td><td class="sec">${listsOf(c).join(', ') || '—'}</td><td class="sec">${c.industry}</td>
              <td class="sec num">${c.phone}</td><td class="sec">${st?.sequence || '—'}</td>
              <td>${st ? html`<span class="tag"><span class="dot ${({ err: 'err', ok: 'ok', accent: 'acc' })[st.status.tone] || ''}"></span>${st.status.label}</span>`
                : sup ? html`<span class="tag"><span class="dot err"></span>${sup === 'bounced' ? 'Bounced' : 'Unsubscribed'}</span>` : html`<span class="muted">Not in a sequence</span>`}</td>
              <td class="edit-col"><button class="btn ghost icon sm" data-edit="${c.id}" title="Edit contact" aria-label="Edit ${fullName(c) || c.email}">${icon('pen')}</button></td></tr>`;
          })}</tbody></table>
          ${rows.length === 0 ? html`<div class="empty"><p>No contacts match these filters</p></div>` : ''}</div>
        <div class="pager"><span>${fmt(list.length ? ui.page * PAGE + 1 : 0)} to ${fmt(Math.min(list.length, (ui.page + 1) * PAGE))} of ${fmt(list.length)}</span>
          <span class="row"><button class="btn sm" id="prev" ${ui.page === 0 ? 'disabled' : ''}>Previous</button><button class="btn sm" id="next" ${ui.page >= pages - 1 ? 'disabled' : ''}>Next</button></span></div>
      </section>`}`.s;

    const rerender = () => this.render(root);
    const onFile = (ev) => { importFile(ev.target.files[0]); ev.target.value = ''; };
    $('#file', root)?.addEventListener('change', onFile);
    $('#file2', root)?.addEventListener('change', onFile);
    const zone = $('#drop', root) || $('#drop-zone', root);
    zone?.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone?.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone?.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); importFile(e.dataTransfer.files[0]); });
    $('#export', root)?.addEventListener('click', () => exportCSV(list));

    let qTimer;
    $('#q', root)?.addEventListener('input', (e) => {
      clearTimeout(qTimer);
      qTimer = setTimeout(() => { ui.q = e.target.value; ui.page = 0; rerender(); const q = $('#q', root); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 200);
    });
    $('#lst', root)?.addEventListener('change', (e) => { ui.list = e.target.value; ui.page = 0; rerender(); });
    $('#edit-list', root)?.addEventListener('click', () => manageList(ui.list));
    $('#add-list', root)?.addEventListener('click', () => chooseList([...sel]));
    $('#ind', root)?.addEventListener('change', (e) => { ui.industry = e.target.value; ui.page = 0; rerender(); });
    $('#st', root)?.addEventListener('change', (e) => { ui.status = e.target.value; ui.page = 0; rerender(); });
    $('#prev', root)?.addEventListener('click', () => { ui.page--; rerender(); });
    $('#next', root)?.addEventListener('click', () => { ui.page++; rerender(); });
    $('#sel-all', root)?.addEventListener('click', () => { list.forEach((c) => sel.add(c.id)); rerender(); });
    $('#page-all', root)?.addEventListener('change', (e) => { rows.forEach((c) => (e.target.checked ? sel.add(c.id) : sel.delete(c.id))); rerender(); });
    $$('input[data-id]', root).forEach((cb) => cb.addEventListener('change', () => { cb.checked ? sel.add(cb.dataset.id) : sel.delete(cb.dataset.id); rerender(); }));
    $$('tr[data-contact]', root).forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('input, button, a, label')) location.hash = `#/contact/${tr.dataset.contact}`; }));
    $$('[data-edit]', root).forEach((b) => b.addEventListener('click', () => editContact(b.dataset.edit)));
    $('#add-seq', root)?.addEventListener('click', () => chooseSequence([...sel]));
    $('#pause-sel', root)?.addEventListener('click', () => {
      let n = 0;
      update((cfg) => { for (const e of cfg.enrollments) if (sel.has(e.contactId) && (e.status === 'active' || e.status === 'paused')) { e.status = 'removed'; n++; } });
      sel.clear(); toast(`${fmt(n)} taken out of their sequence`);
    });
    $('#del-sel', root)?.addEventListener('click', async () => {
      const n = sel.size;
      if (!(await confirmDialog(`Delete ${fmt(n)} contacts`, 'They are removed from every sequence. Sent history stays in the stats.'))) return;
      update((cfg) => {
        cfg.contacts = cfg.contacts.filter((c) => !sel.has(c.id));
        cfg.enrollments = cfg.enrollments.filter((e) => !sel.has(e.contactId));
      });
      sel.clear(); toast(`${fmt(n)} contacts deleted`);
    });
  },
};
