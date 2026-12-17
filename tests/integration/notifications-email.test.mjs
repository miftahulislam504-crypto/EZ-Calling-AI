import test from 'node:test';
import assert from 'node:assert/strict';
import { setupConnectors, startConnectorApp } from '../helpers/connector-fixtures.mjs';

test('email is a third copy channel: addresses are validated, shown masked, and a notice at or above the chosen severity is mailed', async () => {
  const t = await startConnectorApp();
  try {
    const s = await setupConnectors(t);
    const path = `${s.base}/notification-settings`;
    const before = await s.owner.client.get(path);
    assert.deepEqual(before.json.settings.email, { enabled: false, addresses: [], count: 0 });
    assert.equal((await s.owner.client.patch(path, { email: { enabled: true, addresses: [] } })).status, 422, 'copies need an address');
    assert.equal((await s.owner.client.patch(path, { email: { addresses: ['not-an-address'] } })).status, 422);
    assert.equal((await s.owner.client.patch(path, { email: { addresses: Array.from({ length: 6 }, (_, i) => `a${i}@acme.test`) } })).status, 422, 'at most five');
    const saved = await s.owner.client.patch(path, { minSeverityForCopies: 'critical', email: { enabled: true, addresses: ['Ops.Lead@Acme.test', 'ops.lead@acme.test', 'night@acme.test'] } });
    assert.equal(saved.status, 200, saved.text);
    assert.deepEqual(saved.json.settings.email.addresses, ['o***@acme.test', 'n***@acme.test'], 'lower-cased, de-duplicated and masked');
    assert.equal(saved.json.settings.liveEmailAvailable, false, 'only the sandbox mail adapter exists in this build');

    await t.services.notifications.notify({ businessId: s.businessId, kind: 'alert', severity: 'warning', title: 'Queue is growing', roles: ['business_owner'] });
    assert.equal(t.services.mail.sandboxInbox({ to: 'ops.lead@acme.test' }).length, 0, 'a warning is below the chosen level');
    await t.services.notifications.notify({ businessId: s.businessId, kind: 'alert', severity: 'critical', title: 'Provider outage', body: 'Calls are failing', roles: ['business_owner'] });
    const mail = t.services.mail.sandboxInbox({ to: 'ops.lead@acme.test' });
    assert.equal(mail.length, 1); assert.equal(mail[0].kind, 'staff_notice'); assert.match(mail[0].subject, /^EZ Calling AI: Provider outage/);
    assert.equal(t.services.mail.sandboxInbox({ to: 'night@acme.test' }).length, 1);
    await t.services.notifications.notify({ businessId: s.businessId, kind: 'alert', severity: 'info', title: 'Forced copy', roles: ['business_owner'], alsoSend: true });
    assert.equal(t.services.mail.sandboxInbox({ to: 'ops.lead@acme.test' }).length, 2);
    assert.equal((await s.owner.client.patch(path, { email: { enabled: false } })).status, 200);
    await t.services.notifications.notify({ businessId: s.businessId, kind: 'alert', severity: 'critical', title: 'Another outage', roles: ['business_owner'] });
    assert.equal(t.services.mail.sandboxInbox({ to: 'ops.lead@acme.test' }).length, 2, 'switched off');
  } finally { await t.close(); }
});
