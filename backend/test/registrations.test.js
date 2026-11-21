// Registration milestone tests - run against the dedicated college_events_test database.
// Covers: upcoming-only registration, duplicates, deadline, capacity, cancel
// rules, ownership, and the student's own registrations list.

require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const { app, connect, User, Event, Registration } = require('../index.js');

let server;
let base;
let studentA, studentB, organizerToken, organizerId;

const inDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};

const eventSpec = (over = {}) => ({
  title: 'Sample Event',
  description: 'A test event.',
  category: 'General',
  venue: 'Hall 1',
  date: inDays(7),
  registrationDeadline: inDays(5),
  maxCapacity: 10,
  ...over,
});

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

async function makeUser(email, role) {
  const passwordHash = await bcrypt.hash('pass123', 10);
  const u = await User.create({ name: email.split('@')[0], email, passwordHash, role });
  const login = await api('/api/auth/login', { method: 'POST', body: { email, password: 'pass123' } });
  assert.equal(login.status, 200);
  return { id: String(u._id), token: login.json.token };
}

async function makeEvent(over = {}) {
  return Event.create({ ...eventSpec(over), createdBy: organizerId });
}

before(async () => {
  await connect(process.env.TEST_MONGO_URI);
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  const org = await makeUser('reg-org@test.dev', 'organizer');
  organizerToken = org.token;
  organizerId = org.id;
  studentA = await makeUser('reg-stu-a@test.dev', 'student');
  studentB = await makeUser('reg-stu-b@test.dev', 'student');
});

after(async () => {
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  server.close();
  await mongoose.disconnect();
});

test('student registers for an upcoming event (201)', async () => {
  const ev = await makeEvent({ title: 'Open Event' });
  const { status, json } = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: studentA.token });
  assert.equal(status, 201);
  assert.equal(json.registration.status, 'registered');
  assert.equal(String(json.registration.student), studentA.id);

  const detail = await api(`/api/events/${ev._id}`);
  assert.equal(detail.json.event.totalRegistrations, 1);
  assert.equal(detail.json.event.seatsAvailable, 9);
});

test('duplicate active registration returns 409', async () => {
  const ev = await makeEvent({ title: 'Dup Event' });
  await api(`/api/events/${ev._id}/register`, { method: 'POST', token: studentA.token });
  const dup = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: studentA.token });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error.code, 'DUPLICATE_REGISTRATION');
});

test('organizer and anonymous callers cannot register', async () => {
  const ev = await makeEvent({ title: 'Role Event' });
  const asOrg = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: organizerToken });
  assert.equal(asOrg.status, 403);
  const anon = await api(`/api/events/${ev._id}/register`, { method: 'POST' });
  assert.equal(anon.status, 401);
});

test('registration blocked for past, cancelled and deadline-passed events', async () => {
  const past = await makeEvent({ title: 'Past Event', date: inDays(-1), registrationDeadline: inDays(-3) });
  const r1 = await api(`/api/events/${past._id}/register`, { method: 'POST', token: studentA.token });
  assert.equal(r1.status, 400);
  assert.equal(r1.json.error.code, 'EVENT_NOT_UPCOMING');

  const cancelled = await makeEvent({ title: 'Cancelled Event', cancelled: true });
  const r2 = await api(`/api/events/${cancelled._id}/register`, { method: 'POST', token: studentA.token });
  assert.equal(r2.status, 400);
  assert.equal(r2.json.error.code, 'EVENT_CANCELLED');

  const late = await makeEvent({ title: 'Late Event', registrationDeadline: inDays(-1) });
  const r3 = await api(`/api/events/${late._id}/register`, { method: 'POST', token: studentA.token });
  assert.equal(r3.status, 400);
  assert.equal(r3.json.error.code, 'DEADLINE_PASSED');
});

test('capacity enforced: full event rejects new registrations', async () => {
  const ev = await makeEvent({ title: 'Tiny Event', maxCapacity: 1 });
  const first = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: studentA.token });
  assert.equal(first.status, 201);
  const second = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: studentB.token });
  assert.equal(second.status, 400);
  assert.equal(second.json.error.code, 'EVENT_FULL');

  const detail = await api(`/api/events/${ev._id}`);
  assert.equal(detail.json.event.registrationStatus, 'full');
});

test('register validates the event id and existence', async () => {
  const invalid = await api('/api/events/nope/register', { method: 'POST', token: studentA.token });
  assert.equal(invalid.status, 400);
  const missing = await api(`/api/events/${new mongoose.Types.ObjectId()}/register`, { method: 'POST', token: studentA.token });
  assert.equal(missing.status, 404);
});

test('my registrations lists only the caller\'s own, with event details', async () => {
  const ev = await makeEvent({ title: 'My List Event', category: 'Cultural' });
  await api(`/api/events/${ev._id}/register`, { method: 'POST', token: studentA.token });

  const mine = await api('/api/registrations/my', { token: studentA.token });
  assert.equal(mine.status, 200);
  const row = mine.json.registrations.find((r) => r.event && r.event.title === 'My List Event');
  assert.ok(row, 'own registration present');
  assert.equal(row.status, 'registered');
  assert.equal(row.event.category, 'Cultural');
  assert.ok(row.event.date);

  const other = await api('/api/registrations/my', { token: studentB.token });
  assert.ok(!other.json.registrations.some((r) => r.event && r.event.title === 'My List Event'));

  const asOrg = await api('/api/registrations/my', { token: organizerToken });
  assert.equal(asOrg.status, 403);
});

test('student cancels own registration; seat is freed; cancel rules enforced', async () => {
  const ev = await makeEvent({ title: 'Cancel Event', maxCapacity: 1 });
  const reg = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: studentA.token });
  assert.equal(reg.status, 201);
  const regId = reg.json.registration.id;

  // Another student cannot cancel it.
  const stranger = await api(`/api/registrations/${regId}`, { method: 'DELETE', token: studentB.token });
  assert.equal(stranger.status, 403);

  // While full, student B is blocked.
  const blocked = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: studentB.token });
  assert.equal(blocked.status, 400);

  // Owner cancels; seat frees up.
  const cancelled = await api(`/api/registrations/${regId}`, { method: 'DELETE', token: studentA.token });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.json.registration.status, 'cancelled');

  // Cancelling again is a clean 400.
  const again = await api(`/api/registrations/${regId}`, { method: 'DELETE', token: studentA.token });
  assert.equal(again.status, 400);
  assert.equal(again.json.error.code, 'ALREADY_CANCELLED');

  // Student B can now take the freed seat.
  const freed = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: studentB.token });
  assert.equal(freed.status, 201);
});

test('re-registration after cancelling reactivates the same registration', async () => {
  const ev = await makeEvent({ title: 'Rejoin Event' });
  const reg = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: studentA.token });
  const regId = reg.json.registration.id;
  await api(`/api/registrations/${regId}`, { method: 'DELETE', token: studentA.token });

  const rejoined = await api(`/api/events/${ev._id}/register`, { method: 'POST', token: studentA.token });
  assert.equal(rejoined.status, 201);
  assert.equal(rejoined.json.registration.id, regId);
  assert.equal(rejoined.json.registration.status, 'registered');

  // Still exactly one active registration for the pair.
  const count = await Registration.countDocuments({ event: ev._id, student: studentA.id, status: 'registered' });
  assert.equal(count, 1);
});

test('cancel after the event has started is rejected', async () => {
  const ev = await makeEvent({ title: 'Started Event', date: inDays(-1), registrationDeadline: inDays(-3) });
  await Registration.create({ event: ev._id, student: studentA.id });
  const reg = await Registration.findOne({ event: ev._id, student: studentA.id });
  const { status, json } = await api(`/api/registrations/${reg._id}`, { method: 'DELETE', token: studentA.token });
  assert.equal(status, 400);
  assert.equal(json.error.code, 'CANCEL_NOT_PERMITTED');
});

test('cancel validates the registration id and existence', async () => {
  const invalid = await api('/api/registrations/nope', { method: 'DELETE', token: studentA.token });
  assert.equal(invalid.status, 400);
  const missing = await api(`/api/registrations/${new mongoose.Types.ObjectId()}`, { method: 'DELETE', token: studentA.token });
  assert.equal(missing.status, 404);
});
