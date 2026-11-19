// Auth milestone tests - run against the dedicated college_events_test database.
// Covers: register/login happy paths, input validation, role-escalation denial,
// token enforcement, and admin-only organizer creation.

require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const { app, connect, User, Event, Registration } = require('../index.js');

let server;
let base;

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

before(async () => {
  await connect(process.env.TEST_MONGO_URI);
  // Clean slate in the TEST database only.
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await Promise.all([User.deleteMany({}), Event.deleteMany({}), Registration.deleteMany({})]);
  server.close();
  await mongoose.disconnect();
});

test('register creates a student and returns a usable token', async () => {
  const { status, json } = await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Test Student', email: 'student1@test.dev', password: 'pass123' },
  });
  assert.equal(status, 201);
  assert.equal(json.user.role, 'student');
  assert.ok(json.token);
});

test('register with role:"admin" in body is NOT escalated (role locked to student)', async () => {
  const { status, json } = await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Sneaky', email: 'sneaky@test.dev', password: 'pass123', role: 'admin' },
  });
  assert.equal(status, 201);
  assert.equal(json.user.role, 'student', 'public registration must never create admin/organizer');
  const inDb = await User.findOne({ email: 'sneaky@test.dev' });
  assert.equal(inDb.role, 'student');
});

test('duplicate email is rejected with 409 EMAIL_IN_USE', async () => {
  const { status, json } = await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Dup', email: 'student1@test.dev', password: 'pass123' },
  });
  assert.equal(status, 409);
  assert.equal(json.error.code, 'EMAIL_IN_USE');
});

test('register validates required fields and password length', async () => {
  let r = await api('/api/auth/register', { method: 'POST', body: { name: 'NoMail' } });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, 'VALIDATION_ERROR');

  r = await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Short', email: 'short@test.dev', password: '123' },
  });
  assert.equal(r.status, 400);
  assert.match(r.json.error.message, /at least 6/);
});

test('passwords are stored hashed with bcrypt, never in plain text', async () => {
  const u = await User.findOne({ email: 'student1@test.dev' });
  assert.ok(u.passwordHash.startsWith('$2'), 'bcrypt hash expected');
  assert.notEqual(u.passwordHash, 'pass123');
  assert.equal(u.password, undefined);
});

test('login succeeds with correct credentials and returns role', async () => {
  const { status, json } = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'student1@test.dev', password: 'pass123' },
  });
  assert.equal(status, 200);
  assert.ok(json.token);
  assert.equal(json.user.role, 'student');
});

test('login rejects wrong password and unknown email with 401', async () => {
  let r = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'student1@test.dev', password: 'wrong-pass' },
  });
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, 'INVALID_CREDENTIALS');

  r = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'ghost@test.dev', password: 'pass123' },
  });
  assert.equal(r.status, 401);
});

test('admin-only organizer creation: admin can, student cannot, anon cannot', async () => {
  // Seed an admin directly (register never creates one).
  const passwordHash = await bcrypt.hash('admin-pass', 10);
  await User.create({ name: 'Admin', email: 'admin@test.dev', passwordHash, role: 'admin' });
  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@test.dev', password: 'admin-pass' },
  });
  const adminToken = adminLogin.json.token;

  // Admin creates an organizer.
  let r = await api('/api/users', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Org One', email: 'org1@test.dev', password: 'org-pass', role: 'organizer' },
  });
  assert.equal(r.status, 201);
  assert.equal(r.json.user.role, 'organizer');

  // Admin cannot create a student through this route.
  r = await api('/api/users', {
    method: 'POST',
    token: adminToken,
    body: { name: 'S', email: 's2@test.dev', password: 'pass123', role: 'student' },
  });
  assert.equal(r.status, 400);

  // Student token is forbidden.
  const studentLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'student1@test.dev', password: 'pass123' },
  });
  r = await api('/api/users', {
    method: 'POST',
    token: studentLogin.json.token,
    body: { name: 'Org Two', email: 'org2@test.dev', password: 'org-pass', role: 'organizer' },
  });
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, 'FORBIDDEN');

  // No token at all.
  r = await api('/api/users', {
    method: 'POST',
    body: { name: 'Org Three', email: 'org3@test.dev', password: 'org-pass', role: 'organizer' },
  });
  assert.equal(r.status, 401);

  // The organizer the admin created can log in with the organizer role.
  r = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'org1@test.dev', password: 'org-pass' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.user.role, 'organizer');
});

test('invalid or expired tokens are rejected with 401', async () => {
  const r = await api('/api/users', {
    method: 'POST',
    token: 'not-a-real-token',
    body: { name: 'X', email: 'x@test.dev', password: 'pass123', role: 'organizer' },
  });
  assert.equal(r.status, 401);
});
