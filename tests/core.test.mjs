import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptJSON, decryptJSON } from '../app/assets/js/core/crypto.js';
import { contactsFromCSV } from '../app/assets/js/core/csv.js';
import { render, textToHtml, unknownTags } from '../app/assets/js/core/merge.js';
import { planRun, nextStep, newProgress, recordSend, emptyActivity, emptyConfig, pickVariant, windowMinutesLeft } from '../app/assets/js/core/schedule.js';

const DAY = 86400000;

test('encrypt/decrypt round trip and wrong passphrase', async () => {
  const box = await encryptJSON({ a: 1, name: 'Zoë' }, 'correct horse battery');
  assert.deepEqual(await decryptJSON(box, 'correct horse battery'), { a: 1, name: 'Zoë' });
  await assert.rejects(decryptJSON(box, 'nope'), /Wrong passphrase/);
});

test('CSV with the expected headers, quotes, duplicates and bad emails', () => {
  const csv = '﻿First name,Last name,company,email,Industry,Phone num\r\n'
    + 'Asha,Rao,"Rao, Sons & Co",ASHA@rao.in,Retail,+91 98200 11111\r\n'
    + 'Ben,Ng,Acme,ben@acme.com,SaaS,\r\n'
    + 'Dup,Ng,Acme,ben@acme.com,SaaS,\r\n'
    + 'Bad,Row,X,not-an-email,,\r\n';
  const r = contactsFromCSV(csv);
  assert.equal(r.contacts.length, 2);
  assert.equal(r.contacts[0].company, 'Rao, Sons & Co');
  assert.equal(r.contacts[0].email, 'asha@rao.in');
  assert.equal(r.contacts[0].phone, '+91 98200 11111');
  assert.equal(r.skipped.length, 2);
  assert.deepEqual(r.missing, []);
});

test('CSV with semicolons and existing emails', () => {
  const r = contactsFromCSV('Email;First name\nold@x.com;A\nnew@x.com;B\n', new Set(['old@x.com']));
  assert.equal(r.contacts.length, 1);
  assert.equal(r.contacts[0].firstName, 'B');
});

test('merge tags with fallbacks', () => {
  const c = { firstName: 'Asha', company: '' };
  assert.equal(render('Hi {{first_name}}, how is {{company|your team}}?', c), 'Hi Asha, how is your team?');
  assert.deepEqual(unknownTags('{{first_name}} {{title}}'), ['title']);
  assert.match(textToHtml('a <b>\n\nsee https://x.com.'), /&lt;b&gt;.*href="https:\/\/x.com"/s);
});

test('A/B pick is deterministic and roughly follows weights', () => {
  const v = [{ templateId: 'A', weight: 50 }, { templateId: 'B', weight: 50 }];
  assert.equal(pickVariant(v, 'e1:first').templateId, pickVariant(v, 'e1:first').templateId);
  let a = 0;
  for (let i = 0; i < 2000; i++) if (pickVariant(v, `e${i}:first`).templateId === 'A') a++;
  assert.ok(a > 850 && a < 1150, `A got ${a}`);
});

const seq = {
  id: 's1', status: 'active', mailboxIds: ['m1'],
  first: { variants: [{ templateId: 't1', weight: 1 }] },
  opened: [{ delayDays: 2, variants: [{ templateId: 't2', weight: 1 }] }],
  notOpened: [{ delayDays: 4, variants: [{ templateId: 't3', weight: 1 }] }, { delayDays: 3, variants: [{ templateId: 't4', weight: 1 }] }],
};

test('branching: opened goes to opened track after its delay', () => {
  const t0 = Date.UTC(2026, 10, 16, 5);
  const p = { ...newProgress(), sent: 1, lastSentAt: new Date(t0).toISOString(), opened: true };
  assert.equal(nextStep(seq, p, t0 + 1 * DAY).wait, true);
  assert.equal(p.track, 'opened');
  assert.equal(nextStep(seq, p, t0 + 2 * DAY).stepKey, 'opened.0');
});

test('branching: no open → notOpened track after its delay, then done', () => {
  const t0 = Date.UTC(2026, 10, 16, 5);
  const p = { ...newProgress(), sent: 1, lastSentAt: new Date(t0).toISOString() };
  assert.equal(nextStep(seq, p, t0 + 3 * DAY).wait, true);
  assert.equal(p.track, null);
  assert.equal(nextStep(seq, p, t0 + 4 * DAY).stepKey, 'notOpened.0');
  p.trackIndex = 2;
  assert.equal(nextStep(seq, p, t0 + 30 * DAY).done, true);
  const replied = { ...newProgress(), sent: 1, replied: true };
  assert.equal(nextStep(seq, replied, t0).done, true);
});

function fixture(n, limit) {
  const config = emptyConfig();
  config.settings.timezone = 'UTC';
  config.mailboxes = [{ id: 'm1', email: 'a@x.com', dailyLimit: limit }, { id: 'm2', email: 'b@x.com', dailyLimit: 2 }];
  config.sequences = [seq];
  for (let i = 0; i < n; i++) {
    config.contacts.push({ id: `c${i}`, email: `c${i}@y.com` });
    config.enrollments.push({ id: `e${i}`, contactId: `c${i}`, sequenceId: 's1', mailboxId: i % 2 ? 'm2' : 'm1', status: 'active', createdAt: `2026-11-0${(i % 9) + 1}` });
  }
  return config;
}

test('sends are spread evenly across the window, not front-loaded', () => {
  const config = fixture(20, 10); // 09:00-18:00 = 540 min; m1 10/day → one every 54 min, m2 2/day → every 270
  const act = emptyActivity();
  const at = (h, m = 0) => Date.UTC(2026, 10, 16, h, m);
  const send = (now) => {
    const plan = planRun(config, act, now);
    for (const item of plan) recordSend(act, item, { messageId: `<${now}${item.enrollment.id}@x>`, token: 't', subject: 'Hi', at: new Date(now).toISOString(), today: '2026-11-16' });
    return plan;
  };
  const times = { m1: [], m2: [] };
  for (let t = at(9); t < at(18); t += 15 * 60000) for (const p of send(t)) times[p.mailbox.id].push(new Date(t).toISOString().slice(11, 16));
  assert.equal(times.m1.length, 10);
  assert.equal(times.m2.length, 2);
  assert.equal(times.m1[0], '09:00');
  assert.ok(times.m1[9] >= '17:00', `last send ${times.m1[9]} should be late in the day`);
  assert.ok(times.m1.slice(0, 5).every((x) => x < '13:00') && times.m1.slice(5).every((x) => x >= '13:00'), times.m1.join(' '));
  assert.deepEqual(times.m2, ['09:00', '13:30']);
  assert.equal(planRun(config, act, Date.UTC(2026, 10, 15, 12)).length, 0); // Sunday
  assert.equal(planRun(config, act, Date.UTC(2026, 10, 16, 20)).length, 0); // after hours
  assert.equal(windowMinutesLeft(new Date(at(17, 30)), config.settings), 30);
});

test('a mailbox gap setting paces sends, and a late run does not burst', () => {
  const config = fixture(20, 10);
  config.mailboxes[0].gapMinutes = 30;
  const act = emptyActivity();
  const at = (h, m = 0) => Date.UTC(2026, 10, 16, h, m);
  const per = (plan) => plan.filter((p) => p.mailbox.id === 'm1');
  // No runs all morning: the first run at noon sends 1, not the 6 that were "due"
  const noon = per(planRun(config, act, at(12)));
  assert.equal(noon.length, 1);
  for (const item of noon) recordSend(act, item, { messageId: '<a@x>', token: 't', subject: 'Hi', at: new Date(at(12)).toISOString(), today: '2026-11-16' });
  assert.equal(per(planRun(config, act, at(12, 15))).length, 0); // 15 min < 30 min gap
  assert.equal(per(planRun(config, act, at(12, 30))).length, 1);
});

test('recordSend counts toward the limit; suppressed contacts are skipped', () => {
  const config = fixture(10, 3);
  const act = emptyActivity();
  const start = Date.UTC(2026, 10, 16, 9);
  for (let t = start; t < Date.UTC(2026, 10, 16, 18); t += 15 * 60000) {
    for (const item of planRun(config, act, t)) recordSend(act, item, { messageId: `<${t}${item.enrollment.id}@x>`, token: 't', subject: 'Hi', at: new Date(t).toISOString(), today: '2026-11-16' });
  }
  assert.equal(act.daily['2026-11-16'].sent, 5); // 3 + 2, never more
  assert.equal(planRun(config, act, Date.UTC(2026, 10, 16, 17, 59)).length, 0);
  const now = start;
  act.suppressed['c9@y.com'] = 'unsubscribed';
  assert.ok(!planRun(config, act, now + DAY).some((p) => p.contact.email === 'c9@y.com'));
});

test('withoutHidden removes a hidden sequence from totals, events, replies and contacts', async () => {
  const { withoutHidden } = await import('../app/assets/js/core/stats.js');
  const config = emptyConfig();
  config.settings.timezone = 'UTC';
  config.sequences = [{ id: 'a' }, { id: 'b', hideOnOverview: true }];
  config.contacts = [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }];
  config.enrollments = [{ id: 'e1', contactId: 'c1', sequenceId: 'a' }, { id: 'e2', contactId: 'c2', sequenceId: 'b' }, { id: 'e3', contactId: 'c1', sequenceId: 'b' }];
  const act = emptyActivity();
  const at = '2026-11-16T10:00:00.000Z';
  act.daily['2026-11-16'] = { sent: 3, opened: 2, replied: 1, bounced: 0 };
  for (const id of ['e1', 'e2', 'e3']) act.progress[id] = { ...newProgress(), sent: 1, messages: [{ at, openedAt: id === 'e3' ? null : at }] };
  Object.assign(act.progress.e2, { replied: true, repliedAt: at });
  act.events = [{ t: at, type: 'opened', enrollmentId: 'e1' }, { t: at, type: 'opened', enrollmentId: 'e2' }, { t: at, type: 'replied', enrollmentId: 'e2' }];
  act.replies = [{ id: 'r', enrollmentId: 'e2' }];
  const v = withoutHidden(config, act);
  assert.deepEqual(v.activity.daily['2026-11-16'], { sent: 1, opened: 1, replied: 0, bounced: 0 });
  assert.equal(v.activity.events.length, 1);
  assert.equal(v.activity.replies.length, 0);
  assert.deepEqual(v.config.contacts.map((c) => c.id), ['c1', 'c3']); // c1 is still in a shown sequence
  assert.equal(act.daily['2026-11-16'].sent, 3); // the original is untouched
});

test('campaignStats adds up its sequences, and hiding a campaign hides its sequences', async () => {
  const { campaignStats, campaignSequences, withoutHidden } = await import('../app/assets/js/core/stats.js');
  const { emptyConfig, emptyActivity } = await import('../app/assets/js/core/schedule.js');
  const config = emptyConfig();
  config.campaigns = [{ id: 'k1', name: 'K1' }];
  config.sequences = [{ id: 'a', status: 'active', campaignId: 'k1' }, { id: 'b', status: 'paused', campaignId: 'k1' }, { id: 'c', status: 'active' }];
  config.contacts = [{ id: 'x' }, { id: 'y' }, { id: 'z' }];
  config.enrollments = [
    { id: 'e1', contactId: 'x', sequenceId: 'a', status: 'active' },
    { id: 'e2', contactId: 'y', sequenceId: 'b', status: 'active' },
    { id: 'e3', contactId: 'z', sequenceId: 'c', status: 'active' },
  ];
  const act = emptyActivity();
  act.progress.e1 = { sent: 2, opened: true, replied: true, done: true, messages: [] };
  act.progress.e2 = { sent: 1, opened: false, messages: [] };
  const st = campaignStats(config.campaigns[0], config, act);
  assert.equal(st.sequences, 2); assert.equal(st.live, 1); assert.equal(st.contacts, 2);
  assert.equal(st.sent, 3); assert.equal(st.replied, 1); assert.equal(st.reached, 2);
  assert.deepEqual(campaignSequences(null, config).map((s) => s.id), ['c']);
  config.campaigns[0].hideOnOverview = true;
  const v = withoutHidden(config, act);
  assert.deepEqual(v.config.enrollments.map((e) => e.id), ['e3']);
});
