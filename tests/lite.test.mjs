import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo } from '../app/assets/js/demo.js';
import { renderLite, maskEmail } from '../engine/lite.mjs';
import { liteSlug } from '../app/assets/js/core/crypto.js';

test('no-JavaScript snapshot has no scripts and leaks no private contact data', () => {
  const { config, activity } = makeDemo();
  activity.replies.unshift({ id: 'r', enrollmentId: config.enrollments[0].id, fromName: 'Zoya Iyer', from: 'secret.sender@reply.test', subject: 'Private subject line', snippet: 'Private reply body', date: new Date().toISOString(), auto: false });
  const pages = renderLite(config, activity);
  assert.deepEqual(Object.keys(pages), ['index.html', 'contacts.html']);
  for (const [name, html] of Object.entries(pages)) {
    assert.doesNotMatch(html, /<script|\son[a-z]+=/i, `${name} has JavaScript`);
    assert.match(html, /noindex/);
    for (const c of config.contacts) {
      assert.ok(!html.includes(c.email), `${name} shows ${c.email}`);
      if (c.phone) assert.ok(!html.includes(c.phone), `${name} shows a phone number`);
    }
    assert.ok(!/secret\.sender|Private subject|Private reply/.test(html), `${name} shows reply details`);
  }
  assert.ok(pages['contacts.html'].includes(maskEmail(config.contacts[0].email)));
  assert.match(pages['index.html'], /Zoya/);
  assert.equal(maskEmail('pooja@brightdesk.in'), 'p•••@brightdesk.in');
});

test('snapshot folder is stable for a passphrase and differs between passphrases', async () => {
  const a = await liteSlug('correct horse battery');
  assert.equal(a, await liteSlug('correct horse battery'));
  assert.notEqual(a, await liteSlug('correct horse battery!'));
  assert.match(a, /^[0-9a-f]{24}$/);
});
