// Today filter tests: GET /api/events?filter=today returns events starting on the
// current IST calendar day (server runs in UTC, so bounds are explicit).
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { app, connect, User, Event, Registration, istDayBounds } = require('../index.js');

let server, base, organizerId;
const ms = (n) => new Date(Date.now() + n);

before(async () => {
  await connect(process.env.TEST_MONGO_URI);
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  const u = await User.create({ name: 'org', email: 'org@today.dev', passwordHash: 'x', role: 'organizer' });
  organizerId = u._id;
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  server.close();
  await mongoose.disconnect();
});

test('istDayBounds: day window is 00:00-24:00 IST for early, mid and late IST times', () => {
  const expectStart = '2026-11-27T18:30:00.000Z', expectEnd = '2026-11-28T18:30:00.000Z';
  for (const t of ['2026-11-28T00:00:00+05:30', '2026-11-28T12:00:00+05:30', '2026-11-28T23:59:59+05:30']) {
    const { start, end } = istDayBounds(new Date(t));
    assert.equal(start.toISOString(), expectStart, t);
    assert.equal(end.toISOString(), expectEnd, t);
  }
  // 23:30 UTC on the 27th is already 05:00 IST on the 28th.
  assert.equal(istDayBounds(new Date('2026-11-27T23:30:00Z')).start.toISOString(), expectStart);
  // 18:29 UTC on the 27th is still the 27th in IST.
  assert.equal(istDayBounds(new Date('2026-11-27T18:29:00Z')).end.toISOString(), expectStart);
});

test('filter=today returns only events starting today (IST); boundaries and other filters hold', async () => {
  await Event.deleteMany({});
  const { start, end } = istDayBounds();
  const mk = (title, date, over = {}) => Event.create({
    title, description: 'd', category: 'Technical', venue: 'v', date,
    registrationDeadline: new Date(date.getTime() - 86400000), maxCapacity: 10, createdBy: organizerId, ...over,
  });
  await mk('Starts at midnight IST', start);
  await mk('Ends day edge', new Date(end.getTime() - 1000), { category: 'Cultural' });
  await mk('Tomorrow midnight', end);
  await mk('Just before today', new Date(start.getTime() - 1000));
  await mk('Next week', ms(7 * 86400000));
  await mk('Cancelled today', new Date(start.getTime() + 3600000), { cancelled: true });

  const get = async (q) => (await (await fetch(`${base}/api/events${q}`)).json()).events.map((e) => e.title).sort();
  assert.deepEqual(await get('?filter=today'), ['Cancelled today', 'Ends day edge', 'Starts at midnight IST']);
  assert.deepEqual(await get('?filter=today&category=cultural'), ['Ends day edge']);
  assert.deepEqual(await get('?filter=today&search=midnight'), ['Starts at midnight IST']);
  // existing filters unchanged (late-today event is still upcoming; cancelled never is)
  assert.deepEqual(await get('?filter=upcoming'), ['Ends day edge', 'Next week', 'Tomorrow midnight']);
  assert.ok((await get('?filter=past')).includes('Just before today'));
  assert.equal((await get('')).length, 6);
  // no events today -> empty list
  await Event.deleteMany({ title: { $in: ['Starts at midnight IST', 'Ends day edge', 'Cancelled today'] } });
  assert.deepEqual(await get('?filter=today'), []);
});
