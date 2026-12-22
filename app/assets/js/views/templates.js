import { html, icon, $, $$, fmt, pct, toast, confirmDialog, fullName } from '../ui.js';
import { state, update, newId, uploadAttachment, deleteAttachment } from '../store.js';
import { TAGS, render as merge, unknownTags } from '../core/merge.js';
import { templateStats } from '../core/stats.js';
import { aiWrite, aiEdit } from './template-ai.js';

let previewContact = 0;
let showHidden = false; // list hidden templates too, to unhide them
let query = ''; // search box on the template list
let previewMailbox = ''; // mailbox id the preview sends from; the first mailbox until one is picked
const previewBox = () => state.config.mailboxes.find((m) => m.id === previewMailbox) || state.config.mailboxes[0];
const ACCEPT = '.pdf,application/pdf,image/png,image/jpeg,image/gif,image/webp,.mp4,video/mp4,.mov,video/quicktime,.webm,video/webm';
const MAX_FILE = 5 * 1024 * 1024;
const MAX_TOTAL = 10 * 1024 * 1024;
const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Delete stored files no template points to any more. */
function dropUnused(ids) {
  const used = new Set(state.config.templates.flatMap((t) => (t.attachments || []).map((a) => a.id)));
  for (const id of ids) if (!used.has(id)) deleteAttachment(id).catch(() => {});
}

function usedIn(id) {
  return state.config.sequences.filter((s) => [s.first, ...s.opened, ...s.notOpened].some((st) => st.variants.some((v) => v.templateId === id)));
}

function previewHTML(t) {
  const cs = state.config.contacts;
  const c = cs[previewContact % Math.max(1, cs.length)] || { firstName: 'Asha', lastName: 'Rao', company: 'Rao & Sons', industry: 'Retail', email: 'asha@raoandsons.in' };
  const mb = previewBox();
  const extra = { senderName: mb?.fromName || '' };
  const subject = merge(t.subject, c, extra);
  const body = merge(t.body, c, extra) + (mb?.signature ? `\n\n${mb.signature}` : '');
  return html`<div class="meta"><span class="muted">From</span><span>${mb ? `${mb.fromName || ''} <${mb.email}>` : 'Your mailbox'}</span>
    <span class="muted">To</span><span>${fullName(c)} &lt;${c.email}&gt;</span>
    <span class="muted">Subject</span><span>${subject || html`<span class="muted">Re: the previous email’s subject (same thread)</span>`}</span></div>
    <div class="body">${body}</div>
    ${(t.attachments || []).length ? html`<div class="att-list">${t.attachments.map((a) => html`<span class="att">${icon('file')}${a.name}<span class="muted">${size(a.size)}</span></span>`)}</div>` : ''}`;
}

export default {
  rerenderOn: ['activity'],
  render(root, { param }) {
    const { config, activity } = state;
    const tpl = config.templates.find((t) => t.id === param) || (!param && (config.templates.find((t) => !t.hidden) || config.templates[0])) || null;
    const hiddenCount = config.templates.filter((t) => t.hidden).length;
    if (!hiddenCount) showHidden = false;
    const q = query.trim().toLowerCase();
    const listed = config.templates.filter((t) => (showHidden || !t.hidden || t === tpl) && (!q || `${t.name} ${t.subject}`.toLowerCase().includes(q)));
    // Group by where each template is used: campaign, then sequence. Unused ones go last.
    const camps = config.campaigns || [];
    const order = [...camps.flatMap((c) => config.sequences.filter((x) => x.campaignId === c.id).map((x) => [x, c])),
      ...config.sequences.filter((x) => !camps.some((c) => c.id === x.campaignId)).map((x) => [x, null])];
    const seen = new Set();
    const groups = [];
    for (const [seq, camp] of order) {
      const ids = new Set([seq.first, ...seq.opened, ...seq.notOpened].flatMap((st) => st.variants.map((v) => v.templateId)));
      const items = listed.filter((t) => ids.has(t.id) && !seen.has(t.id));
      items.forEach((t) => seen.add(t.id));
      if (items.length) groups.push({ title: seq.name, sub: camp?.name || '', items });
    }
    const rest = listed.filter((t) => !seen.has(t.id));
    if (rest.length) groups.push({ title: 'Not in a sequence', sub: '', items: rest });
    const pickBtn = (t) => {
      const s = templateStats(activity, t.id);
      return html`<button data-id="${t.id}" aria-current="${t.id === tpl?.id}" class="${t.hidden ? 'is-hidden' : ''}"><span class="t">${t.name}${t.hidden ? html` <span class="muted">· Hidden</span>` : ''}</span>
        <span class="m">${s.sent ? `${fmt(s.sent)} sent · ${pct(s.opened, s.sent)} open · ${pct(s.replied, s.sent)} reply` : 'Not sent yet'}</span></button>`;
    };

    root.innerHTML = html`
      <div class="page-head"><div><h1>Templates</h1><div class="sub">Write once, reuse across sequences. Put two templates on one step to A/B test them</div></div>
        <div class="actions"><button class="btn primary" id="new">${icon('plus')}New template</button></div></div>
      ${config.templates.length === 0 ? html`<div class="card empty"><h3>No templates yet</h3><p>Use merge tags like {{first_name}} and {{company}}. Add a fallback with a pipe: {{first_name|there}}</p>
        <button class="btn primary" id="new2">${icon('plus')}New template</button></div>` : html`
      <div class="split">
        <section class="card"><div class="tpl-search">${icon('search')}<input class="input sm" id="tq" placeholder="Search templates" value="${query}" aria-label="Search templates"></div>
          <div class="list-pick">${groups.map((g) => html`<div class="tpl-group"><span>${g.title}</span>${g.sub ? html`<span class="muted">${g.sub}</span>` : ''}</div>${g.items.map(pickBtn)}`)}
          ${!listed.length ? html`<p class="muted" style="padding:8px 12px;margin:0">No templates match</p>` : ''}
          ${hiddenCount ? html`<button class="btn ghost sm muted show-hidden" id="show-hidden" aria-pressed="${showHidden}">${icon(showHidden ? 'eyeOff' : 'eye')}${showHidden ? 'Hide hidden templates' : `${hiddenCount} hidden`}</button>` : ''}</div></section>
        ${tpl ? html`<section class="card">
          <div class="card-head"><input class="input" id="tname" value="${tpl.name}" aria-label="Template name" style="font-weight:500;border-color:transparent;padding:0 8px;margin-left:-8px;flex:1;background:transparent">
            <div class="right"><button class="btn sm" id="ai-write">${icon('pen')}Write with AI</button><button class="btn sm" id="ai-edit">${icon('pen')}Edit with AI</button><button class="btn sm" id="dup">${icon('copy')}Duplicate</button><button class="btn ghost sm icon" id="hide" title="${tpl.hidden ? 'Unhide template' : 'Hide template'}" aria-label="${tpl.hidden ? 'Unhide' : 'Hide'} template">${icon(tpl.hidden ? 'eye' : 'eyeOff')}</button><button class="btn ghost sm icon danger" id="del" aria-label="Delete template">${icon('trash')}</button></div></div>
          <div class="card-pad grid-2" style="align-items:start">
            <div class="stack">
              <label class="field"><span>Subject</span><input class="input" id="subj" value="${tpl.subject}" placeholder="Leave blank on follow-ups to reply in the same thread"></label>
              <label class="field"><span>Body</span><textarea class="input" id="body" rows="14">${tpl.body}</textarea></label>
              <div class="field"><span>Attachments</span>
                <div class="att-list">${(tpl.attachments || []).map((a) => html`<span class="att">${icon('file')}${a.name}<span class="muted">${size(a.size)}</span><button class="btn ghost icon sm" data-rm-att="${a.id}" aria-label="Remove ${a.name}">${icon('x')}</button></span>`)}
                  <label class="btn sm" id="att-add" style="cursor:pointer">${icon('plus')}Add PDF, image or video<input type="file" id="att-file" accept="${ACCEPT}" multiple hidden></label></div>
                <span class="hint">Up to 5 MB a file and 10 MB in all. Attachments on a first cold email often land in spam, so they work best on follow-ups. Some inboxes won’t play video inline, so mention it in the email</span></div>
              <div class="field"><span>Insert</span><div class="chips">${TAGS.map(([t]) => html`<button class="chip" data-tag="${t}">{{${t}}}</button>`)}</div>
                <span class="hint">Fallback after a pipe, like {{first_name|there}}. Your mailbox signature and the unsubscribe line are added when sending</span></div>
              <div id="warn"></div>
            </div>
            <div class="stack tight">
              <div class="row prev-head"><span class="sec">Preview</span>
                <span class="row">
                  ${config.mailboxes.length > 1 ? html`<select class="input sm" id="prev-mb" aria-label="Preview from mailbox" style="height:32px">${config.mailboxes.map((m) => html`<option value="${m.id}" ${m.id === previewBox()?.id ? 'selected' : ''}>From ${m.email}</option>`)}</select>` : ''}
                  ${config.contacts.length > 1 ? html`<button class="btn ghost sm" id="next-c">Another contact</button>` : ''}</span></div>
              <div class="preview" id="prev">${previewHTML(tpl)}</div>
              <div class="muted" style="font-size:12px">Used in ${usedIn(tpl.id).map((s) => s.name).join(', ') || 'no sequences yet'}</div>
            </div>
          </div></section>` : html`<div class="card empty"><p>Pick a template</p></div>`}
      </div>`}`.s;

    const create = (base) => {
      const t = { id: newId(), name: base ? `${base.name} (B)` : 'New template', subject: base?.subject || '', body: base?.body || 'Hi {{first_name}},\n\n', attachments: [...(base?.attachments || [])] };
      update((cfg) => cfg.templates.push(t), { silent: true });
      location.hash = `#/templates/${t.id}`;
    };
    $('#new', root)?.addEventListener('click', () => create());
    $('#new2', root)?.addEventListener('click', () => create());
    let qTimer;
    $('#tq', root)?.addEventListener('input', (e) => {
      clearTimeout(qTimer);
      qTimer = setTimeout(() => { query = e.target.value; this.render(root, { param: tpl?.id }); const f = $('#tq', root); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }, 200);
    });
    $('#show-hidden', root)?.addEventListener('click', () => { showHidden = !showHidden; this.render(root, { param: tpl?.id }); });
    $$('[data-id]', root).forEach((b) => b.addEventListener('click', () => { location.hash = `#/templates/${b.dataset.id}`; }));
    if (!tpl) return;

    const refresh = () => {
      $('#prev', root).innerHTML = previewHTML(tpl).s;
      const bad = unknownTags(`${tpl.subject} ${tpl.body}`);
      $('#warn', root).innerHTML = bad.length ? html`<div class="note err">Unknown merge tag ${bad.map((b) => `{{${b}}}`).join(', ')}. It would be sent as written</div>`.s : '';
    };
    const edit = (fn) => { update(() => fn(), { silent: true }); refresh(); };
    $('#tname', root).addEventListener('input', (e) => edit(() => { tpl.name = e.target.value.slice(0, 80) || 'Untitled'; }));
    $('#tname', root).addEventListener('change', () => this.render(root, { param: tpl.id }));
    $('#subj', root).addEventListener('input', (e) => edit(() => { tpl.subject = e.target.value.slice(0, 200); }));
    $('#body', root).addEventListener('input', (e) => edit(() => { tpl.body = e.target.value.slice(0, 20000); }));
    let lastField = $('#body', root);
    $('#subj', root).addEventListener('focus', (e) => { lastField = e.target; });
    $('#body', root).addEventListener('focus', (e) => { lastField = e.target; });
    $$('[data-tag]', root).forEach((b) => b.addEventListener('click', () => {
      const f = lastField; const tag = `{{${b.dataset.tag}}}`;
      const s = f.selectionStart ?? f.value.length;
      f.value = f.value.slice(0, s) + tag + f.value.slice(f.selectionEnd ?? s);
      f.focus(); f.setSelectionRange(s + tag.length, s + tag.length);
      f.dispatchEvent(new Event('input'));
    }));
    $('#next-c', root)?.addEventListener('click', () => { previewContact++; refresh(); });
    $('#prev-mb', root)?.addEventListener('change', (e) => { previewMailbox = e.target.value; refresh(); });
    $('#dup', root).addEventListener('click', () => create(tpl));
    $('#hide', root).addEventListener('click', () => {
      const hide = !tpl.hidden;
      update(() => { if (hide) tpl.hidden = true; else delete tpl.hidden; }, { silent: true });
      if (hide) {
        const next = state.config.templates.find((t) => !t.hidden);
        toast(`${tpl.name} hidden${usedIn(tpl.id).length ? '. Sequences using it keep sending it' : ''}`);
        location.hash = next ? `#/templates/${next.id}` : '#/templates';
        if (!next) this.render(root, { param: tpl.id });
      } else { toast(`${tpl.name} is back in the list`); this.render(root, { param: tpl.id }); }
    });
    const sender = previewBox()?.fromName || '';
    const apply = (d) => {
      if (!d) return;
      update(() => { tpl.subject = d.subject; tpl.body = d.body; }, { silent: true });
      this.render(root, { param: tpl.id });
      toast('Template updated');
    };
    $('#ai-write', root).addEventListener('click', () => aiWrite(tpl, sender).then(apply));
    $('#ai-edit', root).addEventListener('click', async () => {
      const d = await aiEdit(tpl, usedIn(tpl.id).map((s) => s.name));
      if (!d?.asNew) { apply(d); return; }
      const t = { id: newId(), name: `${tpl.name} (B)`.slice(0, 80), subject: d.subject, body: d.body, attachments: [...(tpl.attachments || [])] };
      update((cfg) => {
        cfg.templates.push(t);
        for (const seq of cfg.sequences) {
          for (const st of [seq.first, ...seq.opened, ...seq.notOpened]) {
            const v = st.variants.find((x) => x.templateId === tpl.id);
            if (v) st.variants.push({ templateId: t.id, weight: v.weight });
          }
        }
      }, { silent: true });
      location.hash = `#/templates/${t.id}`;
      toast('B variant saved');
    });
    $('#del', root).addEventListener('click', async () => {
      const seqs = usedIn(tpl.id);
      if (seqs.length) { toast(`Used in ${seqs.map((s) => s.name).join(', ')}. Swap it out there first`); return; }
      if (!(await confirmDialog(`Delete ${tpl.name}`, 'This can’t be undone.'))) return;
      update((cfg) => { cfg.templates = cfg.templates.filter((t) => t !== tpl); }, { silent: true });
      dropUnused((tpl.attachments || []).map((a) => a.id));
      location.hash = '#/templates';
      this.render(root, {});
    });
    $('#att-file', root).addEventListener('change', async (e) => {
      const picked = [...e.target.files];
      e.target.value = '';
      const ok = /^(application\/pdf|image\/(png|jpeg|gif|webp)|video\/(mp4|quicktime|webm))$/;
      let total = (tpl.attachments || []).reduce((n, a) => n + a.size, 0);
      $('#att-add', root).classList.add('busy');
      for (const f of picked) {
        if (!ok.test(f.type) && !/\.(pdf|png|jpe?g|gif|webp|mp4|mov|webm)$/i.test(f.name)) { toast(`${f.name}: only PDF, PNG, JPG, GIF, WebP, MP4, MOV or WebM`); continue; }
        if (f.size > MAX_FILE) { toast(`${f.name} is ${size(f.size)}. Keep each file under 5 MB`); continue; }
        if (total + f.size > MAX_TOTAL) { toast(`${f.name} would take this template over 10 MB`); continue; }
        try {
          const meta = await uploadAttachment(f);
          total += f.size;
          update(() => { (tpl.attachments ||= []).push(meta); }, { silent: true });
          toast(`${f.name} attached`);
        } catch (err) { toast(`Couldn’t upload ${f.name}: ${err.message}`); }
      }
      this.render(root, { param: tpl.id });
    });
    $$('[data-rm-att]', root).forEach((b) => b.addEventListener('click', () => {
      const id = b.dataset.rmAtt;
      update(() => { tpl.attachments = (tpl.attachments || []).filter((a) => a.id !== id); }, { silent: true });
      dropUnused([id]);
      this.render(root, { param: tpl.id });
    }));
    refresh();
  },
};
