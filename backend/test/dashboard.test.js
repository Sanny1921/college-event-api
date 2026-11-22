// Organizer dashboard milestone tests - run against the dedicated
// college_events_test database. Covers: attendee-list ownership and search,
// and the organizer dashboard event summary with per-role scoping.

require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const { app, connect, User, Event, Registration } = require('../index.js');

let server;
let base;
let admin, orgA, orgB, student;

const inDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};

const eventSpec = (over = {}) => ({
  title: 'Dash Event',
  description: 'Dashboard test event.',
  category: 'General',
  venue: 'Hall 2',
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

  admin = await makeUser('Dash Admin', 'dash-admin@test.dev', 'admin');
  orgA = await makeUser('Org Alpha', 'dash-org-a@test.dev', 'organizer');
  orgB = await makeUser('Org Beta', 'dash-org-b@test.dev', 'organizer');
  student = await makeUser('Neha Kulkarni', 'neha@test.dev', 'student');
});

after(async () => {
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  server.close();
  await mongoose.disconnect();
});

test('attendee list: owner organizer sees registrations with student details', async () => {
  const ev = await Event.create({ ...eventSpec({ title: 'Alpha Event' }), createdBy: orgA.id });
  await api(`/api/events/${ev._id}/register`, { method: 'POST', token: student.token });

  const { status, json } = await api(`/api/events/${ev._id}/registrations`, { token: orgA.token });
  assert.equal(status, 200);
  assert.equal(json.event.title, 'Alpha Event');
  assert.equal(json.attendees.length, 1);
  assert.equal(json.attendees[0].student.name, 'Neha Kulkarni');
  assert.equal(json.attendees[0].student.email, 'neha@test.dev');
  assert.equal(json.attendees[0].status, 'registered');
  assert.ok(json.attendees[0].registrationId);
  assert.ok(json.attendees[0].registeredAt);
});

test('attendee list: ownership and role enforcement', async () => {
  const ev = await Event.create({ ...eventSpec({ title: 'Owned Event' }), createdBy: orgA.id });

  const stranger = await api(`/api/events/${ev._id}/registrations`, { token: orgB.token });
  assert.equal(stranger.status, 403);

  const asAdmin = await api(`/api/events/${ev._id}/registrations`, { token: admin.token });
  assert.equal(asAdmin.status, 200);

  const asStudent = await api(`/api/events/${ev._id}/registrations`, { token: student.token });
  assert.equal(asStudent.status, 403);

  const anon = await api(`/api/events/${ev._id}/registrations`);
  assert.equal(anon.status, 401);

  const invalid = await api('/api/events/nope/registrations', { token: orgA.token });
  assert.equal(invalid.status, 400);
  const missing = await api(`/api/events/${new mongoose.Types.ObjectId()}/registrations`, { token: orgA.token });
  assert.equal(missing.status, 404);
});

test('attendee list: search filters by student name or email, cancelled included', async () => {
  const ev = await Event.create({ ...eventSpec({ title: 'Search Event' }), createdBy: orgA.id });
  const s2 = await makeUser('Rohan Mehta', 'rohan@test.dev', 'student');
  await Registration.create({ event: ev._id, student: student.id });
  await Registration.create({ event: ev._id, student: s2.id, status: 'cancelled' });

  const all = await api(`/api/events/${ev._id}/registrations`, { token: orgA.token });
  assert.equal(all.json.attendees.length, 2);
  const cancelledRow = all.json.attendees.find((a) => a.student.email === 'rohan@test.dev');
  assert.equal(cancelledRow.status, 'cancelled');

  const byName = await api(`/api/events/${ev._id}/registrations?search=neha`, { token: orgA.token });
  assert.equal(byName.json.attendees.length, 1);
  assert.equal(byName.json.attendees[0].student.name, 'Neha Kulkarni');

  const byEmail = await api(`/api/events/${ev._id}/registrations?search=rohan@`, { token: orgA.token });
  assert.equal(byEmail.json.attendees.length, 1);

  const noMatch = await api(`/api/events/${ev._id}/registrations?search=zzz`, { token: orgA.token });
  assert.equal(noMatch.json.attendees.length, 0);
});

test('dashboard: organizer sees only own events with seat counts', async () => {
  const mine = await Event.create({ ...eventSpec({ title: 'Mine Event', maxCapacity: 4 }), createdBy: orgA.id });
  await Event.create({ ...eventSpec({ title: 'Theirs Event' }), createdBy: orgB.id });
  await api(`/api/events/${mine._id}/register`, { method: 'POST', token: student.token });

  const { status, json } = await api('/api/dashboard/organizer', { token: orgA.token });
  assert.equal(status, 200);
  const titles = json.events.map((e) => e.title);
  assert.ok(titles.includes('Mine Event'));
  assert.ok(!titles.includes('Theirs Event'), 'other organizer event hidden');

  const row = json.events.find((e) => e.title === 'Mine Event');
  assert.equal(row.totalRegistrations, 1);
  assert.equal(row.seatsAvailable, 3);
  assert.equal(row.registrationStatus, 'open');
});

test('dashboard: admin sees all events; student and anon are rejected', async () => {
  const asAdmin = await api('/api/dashboard/organizer', { token: admin.token });
  assert.equal(asAdmin.status, 200);
  const titles = asAdmin.json.events.map((e) => e.title);
  assert.ok(titles.includes('Mine Event'));
  assert.ok(titles.includes('Theirs Event'));

  const asStudent = await api('/api/dashboard/organizer', { token: student.token });
  assert.equal(asStudent.status, 403);

  const anon = await api('/api/dashboard/organizer');
  assert.equal(anon.status, 401);
});
