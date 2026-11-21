// Targeted concurrency probe for capacity enforcement - run against the
// dedicated college_events_test database. Not a fairness proof: asserts the
// hard invariant (active registrations never exceed capacity, responses match
// final state) under simultaneous last-seat contention and cancel/rejoin
// interaction, and reports the observed success distribution.

require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const { app, connect, User, Event, Registration } = require('../index.js');

let server;
let base;
let organizerId;

const inDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function makeUser(email, role = 'student') {
  const passwordHash = await bcrypt.hash('pass123', 10);
  const u = await User.create({ name: email.split('@')[0], email, passwordHash, role });
  const login = await api('/api/auth/login', { method: 'POST', body: { email, password: 'pass123' } });
  assert.equal(login.status, 200);
  return { id: String(u._id), token: login.json.token };
}

async function makeEvent(capacity) {
  return Event.create({
    title: 'Race Event',
    description: 'Capacity race probe.',
    category: 'General',
    venue: 'Hall 9',
    date: inDays(7),
    registrationDeadline: inDays(5),
    maxCapacity: capacity,
    createdBy: organizerId,
  });
}

before(async () => {
  await connect(process.env.TEST_MONGO_URI);
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const org = await makeUser('race-org@test.dev', 'organizer');
  organizerId = org.id;
});

after(async () => {
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  server.close();
  await mongoose.disconnect();
});

test('eight simultaneous registrations for three seats never oversell', async () => {
  const students = [];
  for (let i = 0; i < 8; i++) students.push(await makeUser(`race-s${i}@test.dev`));

  for (let round = 0; round < 5; round++) {
    const ev = await makeEvent(3);
    const results = await Promise.all(
      students.map((s) => api(`/api/events/${ev._id}/register`, { method: 'POST', token: s.token }))
    );
    const successes = results.filter((r) => r.status === 201);
    const rejected = results.filter((r) => r.status === 400 && r.json.error && r.json.error.code === 'EVENT_FULL');

    // Invariant: never more active registrations than capacity.
    const active = await Registration.countDocuments({ event: ev._id, status: 'registered' });
    assert.ok(active <= 3, `round ${round}: active ${active} exceeds capacity 3`);
    // Responses match final state: every 201 is active, active count equals successes.
    assert.equal(active, successes.length, `round ${round}: ${successes.length} successes but ${active} active`);
    for (const s of successes) {
      const reg = await Registration.findById(s.json.registration.id);
      assert.equal(reg.status, 'registered');
    }
    // Every non-success is a clean EVENT_FULL, never a 500 or duplicate.
    assert.equal(successes.length + rejected.length, results.length);
    console.log(`round ${round}: ${successes.length} succeeded, ${rejected.length} rejected, final active ${active}`);
  }
});

test('cancel/rejoin racing a new registrant for the last seat never oversells', async () => {
  const a = await makeUser('race-rejoin-a@test.dev');
  const b = await makeUser('race-rejoin-b@test.dev');

  for (let round = 0; round < 5; round++) {
    const ev = await makeEvent(1);
    // A holds then cancels a registration, leaving a cancelled row to reactivate.
    await Registration.create({ event: ev._id, student: a.id, status: 'cancelled' });

    const [rejoin, fresh] = await Promise.all([
      api(`/api/events/${ev._id}/register`, { method: 'POST', token: a.token }),
      api(`/api/events/${ev._id}/register`, { method: 'POST', token: b.token }),
    ]);

    const active = await Registration.countDocuments({ event: ev._id, status: 'registered' });
    assert.ok(active <= 1, `round ${round}: active ${active} exceeds capacity 1`);
    const successes = [rejoin, fresh].filter((r) => r.status === 201).length;
    assert.equal(active, successes, `round ${round}: ${successes} successes but ${active} active`);
    console.log(`round ${round}: rejoin=${rejoin.status}, fresh=${fresh.status}, final active ${active}`);
  }
});

test('double concurrent cancel releases the seat exactly once', async () => {
  const s = await makeUser('race-dblcancel@test.dev');

  for (let round = 0; round < 5; round++) {
    const ev = await makeEvent(2);
    const reg = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: s.token });
    assert.equal(reg.status, 201);
    const regId = reg.json.registration.id;

    const [c1, c2] = await Promise.all([
      api(`/api/registrations/${regId}`, { method: 'DELETE', token: s.token }),
      api(`/api/registrations/${regId}`, { method: 'DELETE', token: s.token }),
    ]);
    const statuses = [c1.status, c2.status].sort();
    assert.deepEqual(statuses, [200, 400], `round ${round}: expected one 200 and one 400, got ${statuses}`);
    const loser = c1.status === 400 ? c1 : c2;
    assert.equal(loser.json.error.code, 'ALREADY_CANCELLED');

    // The seat was released exactly once: counter back to 0, no active rows.
    const active = await Registration.countDocuments({ event: ev._id, status: 'registered' });
    assert.equal(active, 0);
    const after = await Event.findById(ev._id);
    assert.equal(after.registeredCount, 0, `round ${round}: counter ${after.registeredCount} after double cancel`);
    console.log(`round ${round}: statuses ${statuses}, counter ${after.registeredCount}`);
  }
});

test('concurrent cancels and registrations leave a consistent final state', async () => {
  const ev = await makeEvent(2);
  const holders = [await makeUser('race-h0@test.dev'), await makeUser('race-h1@test.dev')];
  const regs = [];
  for (const h of holders) {
    const r = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: h.token });
    assert.equal(r.status, 201);
    regs.push(r.json.registration.id);
  }
  const newcomers = [await makeUser('race-n0@test.dev'), await makeUser('race-n1@test.dev')];

  // Two cancels and two new registrations at once.
  const results = await Promise.all([
    api(`/api/registrations/${regs[0]}`, { method: 'DELETE', token: holders[0].token }),
    api(`/api/registrations/${regs[1]}`, { method: 'DELETE', token: holders[1].token }),
    ...newcomers.map((s) => api(`/api/events/${ev._id}/register`, { method: 'POST', token: s.token })),
  ]);

  const cancels = results.slice(0, 2);
  const joins = results.slice(2);
  // Both cancels succeed (they raced nothing).
  assert.deepEqual(cancels.map((r) => r.status), [200, 200]);
  // A join either linearized after a cancel (201, seat taken) or before it
  // (400 EVENT_FULL - legitimate: at that instant the event was still full).
  // Invariant: final state never exceeds capacity and matches the responses.
  const active = await Registration.countDocuments({ event: ev._id, status: 'registered' });
  assert.ok(active <= 2, `active ${active} exceeds capacity 2`);
  for (const j of joins) {
    assert.ok([201, 400].includes(j.status), `unexpected join status ${j.status}`);
    if (j.status === 201) {
      const reg = await Registration.findById(j.json.registration.id);
      assert.equal(reg.status, 'registered');
    }
  }
  assert.equal(active, joins.filter((j) => j.status === 201).length);
  const after = await Event.findById(ev._id);
  assert.equal(after.registeredCount, active);
  console.log(`joins: ${joins.map((j) => j.status).join(',')}, final active ${active}`);
});
