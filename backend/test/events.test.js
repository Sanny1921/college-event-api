// Event milestone tests - run against the dedicated college_events_test database.
// Covers: organizer/admin-only creation, validation, upcoming/past listing,
// search by title/category/date, details, ownership on update, capacity floor,
// and cancellation via PUT.

require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');

const { app, connect, User, Event, Registration } = require('../index.js');

let server;
let base;
let adminToken, organizerToken, otherOrganizerToken, studentToken;
let organizerId;

const inDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};

const validEvent = () => ({
  title: 'Robotics Workshop',
  description: 'Hands-on robotics session.',
  category: 'Technical',
  venue: 'Lab 3',
  date: inDays(7).toISOString(),
  registrationDeadline: inDays(5).toISOString(),
  maxCapacity: 30,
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
  const passwordHash = await require('bcrypt').hash('pass123', 10);
  const u = await User.create({ name: email.split('@')[0], email, passwordHash, role });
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

  ({ token: adminToken } = await makeUser('admin@test.dev', 'admin'));
  const org = await makeUser('org@test.dev', 'organizer');
  organizerToken = org.token;
  organizerId = org.id;
  ({ token: otherOrganizerToken } = await makeUser('org2@test.dev', 'organizer'));
  ({ token: studentToken } = await makeUser('stu@test.dev', 'student'));
});

after(async () => {
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  server.close();
  await mongoose.disconnect();
});

test('organizer can create an event; response includes seats and status', async () => {
  const { status, json } = await api('/api/events', { method: 'POST', token: organizerToken, body: validEvent() });
  assert.equal(status, 201);
  assert.equal(json.event.title, 'Robotics Workshop');
  assert.equal(json.event.maxCapacity, 30);
  assert.equal(json.event.seatsAvailable, 30);
  assert.equal(json.event.registrationStatus, 'open');
  assert.equal(String(json.event.createdBy), organizerId);
});

test('student and anonymous callers cannot create events', async () => {
  const asStudent = await api('/api/events', { method: 'POST', token: studentToken, body: validEvent() });
  assert.equal(asStudent.status, 403);
  const anon = await api('/api/events', { method: 'POST', body: validEvent() });
  assert.equal(anon.status, 401);
});

test('create validates required fields, capacity and dates', async () => {
  const missing = await api('/api/events', { method: 'POST', token: organizerToken, body: { title: 'X' } });
  assert.equal(missing.status, 400);

  const badCap = await api('/api/events', { method: 'POST', token: organizerToken, body: { ...validEvent(), maxCapacity: 0 } });
  assert.equal(badCap.status, 400);

  const lateDeadline = await api('/api/events', {
    method: 'POST', token: organizerToken,
    body: { ...validEvent(), registrationDeadline: inDays(9).toISOString() }, // after event date
  });
  assert.equal(lateDeadline.status, 400);

  const past = await api('/api/events', {
    method: 'POST', token: organizerToken,
    body: { ...validEvent(), date: inDays(-2).toISOString(), registrationDeadline: inDays(-3).toISOString() },
  });
  assert.equal(past.status, 400);
});

test('list filters upcoming/past and searches by title and category', async () => {
  await Event.deleteMany({});
  const mk = (over) => Event.create({ ...validEvent(), createdBy: organizerId, ...over });
  await mk({ title: 'Tech Fest', category: 'Technical', date: inDays(10), registrationDeadline: inDays(8) });
  await mk({ title: 'Poetry Evening', category: 'Cultural', date: inDays(4), registrationDeadline: inDays(2) });
  await mk({ title: 'Old Seminar', category: 'Technical', date: inDays(-5), registrationDeadline: inDays(-7) });
  await mk({ title: 'Cancelled Meet', category: 'Sports', cancelled: true, date: inDays(6), registrationDeadline: inDays(4) });

  const all = await api('/api/events');
  assert.equal(all.status, 200);
  assert.equal(all.json.events.length, 4);

  const upcoming = await api('/api/events?filter=upcoming');
  assert.deepEqual(upcoming.json.events.map((e) => e.title).sort(), ['Poetry Evening', 'Tech Fest']);

  const past = await api('/api/events?filter=past');
  assert.deepEqual(past.json.events.map((e) => e.title), ['Old Seminar']);

  const search = await api('/api/events?search=poetry');
  assert.deepEqual(search.json.events.map((e) => e.title), ['Poetry Evening']);

  const cat = await api('/api/events?category=technical');
  assert.deepEqual(cat.json.events.map((e) => e.title).sort(), ['Old Seminar', 'Tech Fest']);

  // Regex metacharacters in the search string are treated literally.
  const regexy = await api('/api/events?search=' + encodeURIComponent('Tech.*'));
  assert.equal(regexy.json.events.length, 0);
});

test('list filters by a single date', async () => {
  await Event.deleteMany({});
  const day = inDays(12);
  day.setHours(15, 30, 0, 0);
  const deadline = inDays(10);
  await Event.create({ ...validEvent(), title: 'Dated Event', createdBy: organizerId, date: day, registrationDeadline: deadline });
  await Event.create({ ...validEvent(), title: 'Other Day', createdBy: organizerId, date: inDays(14), registrationDeadline: inDays(12) });

  const dayStr = day.toISOString().slice(0, 10);
  const { status, json } = await api(`/api/events?date=${dayStr}`);
  assert.equal(status, 200);
  assert.deepEqual(json.events.map((e) => e.title), ['Dated Event']);

  const bad = await api('/api/events?date=not-a-date');
  assert.equal(bad.status, 400);
});

test('event details by id; 404 and invalid id handled', async () => {
  const ev = await Event.create({ ...validEvent(), createdBy: organizerId });
  const ok = await api(`/api/events/${ev._id}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.event.title, 'Robotics Workshop');

  const missing = await api(`/api/events/${new mongoose.Types.ObjectId()}`);
  assert.equal(missing.status, 404);
  const invalid = await api('/api/events/not-an-id');
  assert.equal(invalid.status, 400);
});

test('update: owner organizer and admin can, other organizer cannot', async () => {
  const ev = await Event.create({ ...validEvent(), createdBy: organizerId });

  const stranger = await api(`/api/events/${ev._id}`, { method: 'PUT', token: otherOrganizerToken, body: { venue: 'Hall B' } });
  assert.equal(stranger.status, 403);

  const owner = await api(`/api/events/${ev._id}`, { method: 'PUT', token: organizerToken, body: { venue: 'Hall B' } });
  assert.equal(owner.status, 200);
  assert.equal(owner.json.event.venue, 'Hall B');

  const admin = await api(`/api/events/${ev._id}`, { method: 'PUT', token: adminToken, body: { venue: 'Hall C' } });
  assert.equal(admin.status, 200);
  assert.equal(admin.json.event.venue, 'Hall C');

  const student = await api(`/api/events/${ev._id}`, { method: 'PUT', token: studentToken, body: { venue: 'Hall D' } });
  assert.equal(student.status, 403);
});

test('capacity cannot drop below seats already registered', async () => {
  const ev = await Event.create({ ...validEvent(), maxCapacity: 5, createdBy: organizerId });
  const stu = await User.findOne({ email: 'stu@test.dev' });
  await Registration.create({ event: ev._id, student: stu._id });
  await Registration.create({ event: ev._id, student: (await makeUser('stu2@test.dev', 'student')).id });

  const low = await api(`/api/events/${ev._id}`, { method: 'PUT', token: organizerToken, body: { maxCapacity: 1 } });
  assert.equal(low.status, 400);

  const ok = await api(`/api/events/${ev._id}`, { method: 'PUT', token: organizerToken, body: { maxCapacity: 2 } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.event.seatsAvailable, 0);
  assert.equal(ok.json.event.registrationStatus, 'full');
});

test('cancelling an event via PUT marks it cancelled', async () => {
  const ev = await Event.create({ ...validEvent(), createdBy: organizerId });
  const { status, json } = await api(`/api/events/${ev._id}`, { method: 'PUT', token: organizerToken, body: { cancelled: true } });
  assert.equal(status, 200);
  assert.equal(json.event.cancelled, true);
  assert.equal(json.event.registrationStatus, 'cancelled');

  const upcoming = await api('/api/events?filter=upcoming');
  assert.ok(!upcoming.json.events.some((e) => String(e.id) === String(ev._id)));
});
