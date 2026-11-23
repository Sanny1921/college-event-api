// Validation hardening + edge tests - run against the dedicated
// college_events_test database. Covers: blank/oversized/invalid fields on
// account and event creation, malformed JSON and unknown-route handling,
// and the reduce-vs-join race (capacity PUT racing a simultaneous register).

require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const { app, connect, User, Event, Registration } = require('../index.js');

let server;
let base;
let admin, organizer, student;

const inDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};

const eventSpec = (over = {}) => ({
  title: 'Edge Event',
  description: 'Edge case test event.',
  category: 'General',
  venue: 'Hall 4',
  date: inDays(7).toISOString(),
  registrationDeadline: inDays(5).toISOString(),
  maxCapacity: 10,
  ...over,
});

async function api(path, { method = 'GET', token, body, raw } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* non-JSON body */ }
  return { status: res.status, json, text };
}

async function makeUser(name, email, role) {
  const passwordHash = await bcrypt.hash('pass123', 10);
  const u = await User.create({ name, email, passwordHash, role });
  const login = await api('/api/auth/login', { method: 'POST', body: { email, password: 'pass123' } });
  assert.equal(login.status, 200);
  return { id: String(u._id), token: login.json.token };
}

before(async () => {
  await connect(process.env.TEST_MONGO_URI);
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  admin = await makeUser('Edge Admin', 'edge-admin@test.dev', 'admin');
  organizer = await makeUser('Edge Org', 'edge-org@test.dev', 'organizer');
  student = await makeUser('Edge Student', 'edge-stu@test.dev', 'student');
});

after(async () => {
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  server.close();
  await mongoose.disconnect();
});

test('register rejects blank names and malformed emails', async () => {
  const blank = await api('/api/auth/register', { method: 'POST', body: { name: '   ', email: 'blank@test.dev', password: 'pass123' } });
  assert.equal(blank.status, 400);

  const badEmail = await api('/api/auth/register', { method: 'POST', body: { name: 'Bad', email: 'not-an-email', password: 'pass123' } });
  assert.equal(badEmail.status, 400);

  const longName = await api('/api/auth/register', { method: 'POST', body: { name: 'x'.repeat(200), email: 'long@test.dev', password: 'pass123' } });
  assert.equal(longName.status, 400);
});

test('admin user creation validates email and password too', async () => {
  const bad = await api('/api/users', { method: 'POST', token: admin.token, body: { name: 'Org', email: 'nope', password: 'pass123', role: 'organizer' } });
  assert.equal(bad.status, 400);
  const short = await api('/api/users', { method: 'POST', token: admin.token, body: { name: 'Org', email: 'ok@test.dev', password: '123', role: 'organizer' } });
  assert.equal(short.status, 400);
});

test('event create rejects whitespace-only and oversized fields', async () => {
  const blank = await api('/api/events', { method: 'POST', token: organizer.token, body: eventSpec({ title: '   ' }) });
  assert.equal(blank.status, 400);

  const longTitle = await api('/api/events', { method: 'POST', token: organizer.token, body: eventSpec({ title: 't'.repeat(500) }) });
  assert.equal(longTitle.status, 400);

  const longDesc = await api('/api/events', { method: 'POST', token: organizer.token, body: eventSpec({ description: 'd'.repeat(5000) }) });
  assert.equal(longDesc.status, 400);

  const capString = await api('/api/events', { method: 'POST', token: organizer.token, body: eventSpec({ maxCapacity: '30' }) });
  assert.equal(capString.status, 400);
});

test('event update rejects whitespace fields and non-boolean cancelled', async () => {
  const ev = await Event.create({ ...eventSpec(), date: inDays(7), registrationDeadline: inDays(5), createdBy: organizer.id });
  const blank = await api(`/api/events/${ev._id}`, { method: 'PUT', token: organizer.token, body: { venue: '  ' } });
  assert.equal(blank.status, 400);
  const badCancel = await api(`/api/events/${ev._id}`, { method: 'PUT', token: organizer.token, body: { cancelled: 'yes' } });
  assert.equal(badCancel.status, 400);
});

test('malformed JSON returns a JSON 400, unknown API route a JSON 404', async () => {
  const badJson = await api('/api/auth/login', { method: 'POST', raw: '{not json' });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.json.error.code, 'BAD_JSON');

  const unknown = await api('/api/does-not-exist');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.json.error.code, 'NOT_FOUND');
});

test('reduce-vs-join race: capacity PUT racing a register never oversells', async () => {
  for (let round = 0; round < 5; round++) {
    // 4 seats taken of 5; organizer cuts capacity to 4 while a 5th student registers.
    const ev = await Event.create({ ...eventSpec({ maxCapacity: 5 }), date: inDays(7), registrationDeadline: inDays(5), createdBy: organizer.id });
    const holders = [];
    for (let i = 0; i < 4; i++) holders.push(await makeUser(`race-e${round}-${i}@test.dev`, `race-e${round}-${i}@test.dev`, 'student'));
    for (const h of holders) {
      const r = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: h.token });
      assert.equal(r.status, 201);
    }
    const joiner = await makeUser(`race-e${round}-join@test.dev`, `race-e${round}-join@test.dev`, 'student');

    const [put, join] = await Promise.all([
      api(`/api/events/${ev._id}`, { method: 'PUT', token: organizer.token, body: { maxCapacity: 4 } }),
      api(`/api/events/${ev._id}/register`, { method: 'POST', token: joiner.token }),
    ]);

    const after = await Event.findById(ev._id);
    const active = await Registration.countDocuments({ event: ev._id, status: 'registered' });

    // Exactly one of the two wins the last-seat race:
    // - PUT first: capacity now 4, join sees full -> 400.
    // - Join first: counter hits 5, PUT's atomic guard rejects the cut -> 400.
    const putOk = put.status === 200;
    const joinOk = join.status === 201;
    assert.notEqual(putOk, joinOk, `round ${round}: expected exactly one winner, got put=${put.status} join=${join.status}`);
    if (putOk) assert.equal(join.json.error.code, 'EVENT_FULL');

    // Hard invariant: active registrations never exceed the final capacity,
    // and the counter matches the live rows.
    assert.ok(active <= after.maxCapacity, `round ${round}: active ${active} > capacity ${after.maxCapacity}`);
    assert.equal(after.registeredCount, active, `round ${round}: counter drift`);
    console.log(`round ${round}: put=${put.status} join=${join.status} active=${active} cap=${after.maxCapacity}`);
  }
});
