// Read-only derivations for the dashboard.
import { zoned } from './schedule.js';

const DAY = 86400000;

export function dayKeys(n, end = new Date(), tz = 'UTC') {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(zoned(new Date(end.getTime() - i * DAY), tz).date);
  return out;
}

export function series(activity, days, tz) {
  return dayKeys(days, new Date(), tz).map((d) => ({ day: d, ...{ sent: 0, opened: 0, replied: 0, bounced: 0 }, ...(activity.daily[d] || {}) }));
}

export function totals(rows) {
  return rows.reduce((t, r) => ({ sent: t.sent + r.sent, opened: t.opened + r.opened, replied: t.replied + r.replied, bounced: t.bounced + r.bounced }),
    { sent: 0, opened: 0, replied: 0, bounced: 0 });
}

/** Totals for the `days` before the current window, for "vs previous period" deltas. */
export function previousTotals(activity, days, tz) {
  const end = new Date(Date.now() - days * DAY);
  return totals(dayKeys(days, end, tz).map((d) => ({ sent: 0, opened: 0, replied: 0, bounced: 0, ...(activity.daily[d] || {}) })));
}

/** Status of one enrollment: label + tone for display. */
export function enrollmentStatus(e, p) {
  if (e.status === 'removed') return { key: 'removed', label: 'Removed', tone: '' };
  if (!p || p.sent === 0) return e.status === 'paused' ? { key: 'paused', label: 'Paused', tone: '' } : { key: 'queued', label: 'Queued', tone: '' };
  if (p.replied) return { key: 'replied', label: 'Replied', tone: 'accent' };
  if (p.bounced) return { key: 'bounced', label: 'Bounced', tone: 'err' };
  if (p.unsubscribed) return { key: 'unsubscribed', label: 'Unsubscribed', tone: 'err' };
  if (p.done) return { key: 'finished', label: 'Finished', tone: '' };
  if (e.status === 'paused') return { key: 'paused', label: 'Paused', tone: '' };
  return { key: 'active', label: p.opened ? `Opened · email ${p.sent}` : `Sent · email ${p.sent}`, tone: p.opened ? 'ok' : '' };
}

export function contactIndex(config, activity) {
  const byContact = new Map();
  const seqName = new Map(config.sequences.map((s) => [s.id, s.name]));
  for (const e of config.enrollments) {
    if (e.status === 'removed') continue;
    const st = enrollmentStatus(e, activity.progress[e.id]);
    byContact.set(e.contactId, { enrollment: e, status: st, sequence: seqName.get(e.sequenceId) || 'Deleted sequence' });
  }
  return byContact;
}

export function sequenceStats(seq, config, activity) {
  const es = config.enrollments.filter((e) => e.sequenceId === seq.id && e.status !== 'removed');
  const s = { contacts: es.length, active: 0, sent: 0, opened: 0, replied: 0, bounced: 0, finished: 0 };
  for (const e of es) {
    const p = activity.progress[e.id];
    if (!p) { if (e.status === 'active') s.active++; continue; }
    s.sent += p.sent;
    if (p.sent > 0 && p.opened) s.opened++;
    if (p.replied) s.replied++;
    if (p.bounced) s.bounced++;
    if (p.done) s.finished++;
    else if (e.status === 'active') s.active++;
  }
  s.reached = es.filter((e) => (activity.progress[e.id]?.sent || 0) > 0).length;
  return s;
}

/** A sequence is left off the Overview when it, or its campaign, is hidden there. */
export function isHidden(seq, config) {
  if (seq.hideOnOverview) return true;
  return !!(seq.campaignId && (config.campaigns || []).find((c) => c.id === seq.campaignId)?.hideOnOverview);
}

export const campaignSequences = (camp, config) => config.sequences.filter((s) => (camp ? s.campaignId === camp.id : !(config.campaigns || []).some((c) => c.id === s.campaignId)));

/** Totals across a campaign's sequences. Pass null for sequences that aren't in a campaign. */
export function campaignStats(camp, config, activity) {
  const seqs = campaignSequences(camp, config);
  const t = { sequences: seqs.length, live: 0, contacts: 0, active: 0, sent: 0, opened: 0, replied: 0, bounced: 0, reached: 0 };
  for (const s of seqs) {
    const st = sequenceStats(s, config, activity);
    if (s.status === 'active') t.live++;
    for (const k of ['contacts', 'active', 'sent', 'opened', 'replied', 'bounced', 'reached']) t[k] += st[k];
  }
  return t;
}

/** Contacts in a list. */
export const listContacts = (listId, config) => config.contacts.filter((c) => (c.listIds || []).includes(listId));

export function variantStats(activity, seqId, stepKey, templateId) {
  return activity.variantStats[`${seqId}|${stepKey}|${templateId}`] || { sent: 0, opened: 0, replied: 0 };
}

export function templateStats(activity, templateId) {
  const t = { sent: 0, opened: 0, replied: 0 };
  for (const [k, v] of Object.entries(activity.variantStats)) {
    if (k.endsWith(`|${templateId}`)) { t.sent += v.sent; t.opened += v.opened; t.replied += v.replied; }
  }
  return t;
}

export function mailboxToday(activity, mailbox, today) {
  const d = activity.mailboxDaily[mailbox.id];
  return d && d.date === today ? d.sent : 0;
}

/**
 * The Overview's view of the data with hidden sequences (or sequences in a hidden campaign) taken out: their
 * enrollments, contacts only they reach, events, replies, and their share of the daily totals.
 * Daily totals are stored for all sequences together, so the hidden share is rebuilt from the
 * timestamps on each contact's sends, opens and reply, then subtracted.
 */
export function withoutHidden(config, activity) {
  const hidden = new Set(config.sequences.filter((s) => isHidden(s, config)).map((s) => s.id));
  if (!hidden.size) return { config, activity };
  const tz = config.settings.timezone || 'UTC';
  const hiddenE = new Set(config.enrollments.filter((e) => hidden.has(e.sequenceId)).map((e) => e.id));
  const enrollments = config.enrollments.filter((e) => !hiddenE.has(e.id));
  const shown = new Set(enrollments.map((e) => e.contactId));
  const onlyHidden = new Set(config.enrollments.filter((e) => hiddenE.has(e.id) && !shown.has(e.contactId)).map((e) => e.contactId));

  const daily = {};
  for (const [d, v] of Object.entries(activity.daily || {})) daily[d] = { sent: 0, opened: 0, replied: 0, bounced: 0, ...v };
  const take = (iso, field) => {
    const d = daily[zoned(new Date(iso), tz).date];
    if (d) d[field] = Math.max(0, d[field] - 1);
  };
  // Each send keeps its own time, open time and reply time, so the hidden share is exact.
  // Bounces only carry a time from now on; older ones come from the event log.
  const evBounce = new Map((activity.events || []).filter((ev) => ev.type === 'bounced').map((ev) => [ev.enrollmentId, ev.t]));
  for (const id of hiddenE) {
    const p = activity.progress[id];
    if (!p) continue;
    for (const m of p.messages || []) { take(m.at, 'sent'); if (m.openedAt) take(m.openedAt, 'opened'); }
    if (p.replied && p.repliedAt) take(p.repliedAt, 'replied');
    const bAt = p.bouncedAt || evBounce.get(id);
    if (p.bounced && bAt) take(bAt, 'bounced');
  }
  return {
    config: { ...config, enrollments, contacts: config.contacts.filter((c) => !onlyHidden.has(c.id)) },
    activity: {
      ...activity,
      daily,
      events: (activity.events || []).filter((ev) => !hiddenE.has(ev.enrollmentId)),
      replies: (activity.replies || []).filter((r) => !hiddenE.has(r.enrollmentId)),
    },
  };
}
