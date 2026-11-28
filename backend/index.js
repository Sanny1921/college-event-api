// CSP201 Assignment 3 - College Event & Registration Management System
// Single-file backend (same convention as Assignment 1): app setup, models, routes all live here.

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const app = express();
app.use(express.json());
app.use(cors({ origin: process.env.FRONTEND_URL || true }));

// The frontend is a build-free React app (CDN React + Babel standalone) served
// straight from this same server, so local runs and the deployed demo need no
// separate hosting or CORS setup.
const path = require('path');
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// ---------- Mongoose models ----------

// Roles from the brief: student, organizer and admin.
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['student', 'organizer', 'admin'], default: 'student' },
  },
  { timestamps: true }
);

// An event created by an organizer (or admin).
const eventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true },
    venue: { type: String, required: true, trim: true },
    date: { type: Date, required: true },
    registrationDeadline: { type: Date, required: true },
    maxCapacity: { type: Number, required: true, min: 1 },
    // Seats currently taken. Maintained atomically by the register/cancel
    // routes ($inc guarded by capacity / zero) so concurrent registrations
    // cannot oversell; read endpoints recompute from Registration rows.
    // Known limitation: seat reservation and the Registration write are two
    // operations, not a transaction - a process crash exactly between them can
    // leak one seat in the counter (never oversell; enforcement drifts
    // conservative). Reconcile with a Registration count if drift is suspected.
    registeredCount: { type: Number, default: 0, min: 0 },
    cancelled: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

// One registration = one student booked into one event.
// The partial unique index blocks two ACTIVE registrations for the same
// student+event while still allowing re-registration after a cancellation.
const registrationSchema = new mongoose.Schema(
  {
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['registered', 'cancelled'], default: 'registered' },
  },
  { timestamps: true }
);
registrationSchema.index(
  { event: 1, student: 1 },
  { unique: true, partialFilterExpression: { status: 'registered' } }
);

const User = mongoose.model('User', userSchema);
const Event = mongoose.model('Event', eventSchema);
const Registration = mongoose.model('Registration', registrationSchema);

// ---------- Routes ----------

// Health check: reports API and database status.
app.get('/health', (req, res) => {
  const dbState = mongoose.connection.readyState; // 1 = connected
  res.json({ status: 'ok', database: dbState === 1 ? 'connected' : 'disconnected' });
});

// ---------- Auth helpers ----------

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

// Sign a token carrying the user's id and role.
function signToken(user) {
  return jwt.sign({ id: user._id, role: user.role, name: user.name }, JWT_SECRET, { expiresIn: '7d' });
}

// Require a valid Bearer token; attaches req.user.
function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Missing auth token' } });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (err) {
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token' } });
  }
}

// Require one of the given roles.
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this resource' } });
    }
    next();
  };
}

// ---------- Auth routes ----------

// Public registration creates STUDENT accounts only. Organizer accounts are
// created by an admin (see POST /api/users) so event management stays restricted.
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'name, email and password are required' } });
    }
    if (isBlank(name) || name.length > FIELD_LIMITS.name) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: `name must be a non-empty string of at most ${FIELD_LIMITS.name} characters` } });
    }
    if (!isEmail(email)) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'email must be a valid email address' } });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Password must be at least 6 characters' } });
    }
    const exists = await User.findOne({ email: String(email).toLowerCase() });
    if (exists) {
      return res.status(409).json({ error: { code: 'EMAIL_IN_USE', message: 'An account with this email already exists' } });
    }
    const passwordHash = await bcrypt.hash(String(password), 10);
    const user = await User.create({ name, email, passwordHash, role: 'student' });
    res.status(201).json({ token: signToken(user), user: { id: user._id, name: user.name, email: user.email, role: user.role } });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});

// Login for all roles.
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'email and password are required' } });
    }
    const user = await User.findOne({ email: String(email).toLowerCase() });
    if (!user || !(await bcrypt.compare(String(password), user.passwordHash))) {
      return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
    }
    res.json({ token: signToken(user), user: { id: user._id, name: user.name, email: user.email, role: user.role } });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});

// Admin creates organizer (or further admin) accounts.
app.post('/api/users', authRequired, requireRole('admin'), async (req, res) => {
  try {
    const { name, email, password, role } = req.body || {};
    if (!name || !email || !password || !['organizer', 'admin'].includes(role)) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'name, email, password and role (organizer|admin) are required' } });
    }
    if (isBlank(name) || name.length > FIELD_LIMITS.name || !isEmail(email) || String(password).length < 6) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'name must be non-empty, email must be valid and password must be at least 6 characters' } });
    }
    const exists = await User.findOne({ email: String(email).toLowerCase() });
    if (exists) {
      return res.status(409).json({ error: { code: 'EMAIL_IN_USE', message: 'An account with this email already exists' } });
    }
    const passwordHash = await bcrypt.hash(String(password), 10);
    const user = await User.create({ name, email, passwordHash, role });
    res.status(201).json({ user: { id: user._id, name: user.name, email: user.email, role: user.role } });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});
// Escape regex metacharacters so query-string search/category values are
// treated as literal text (prevents regex injection and accidental ReDoS).
function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isValidId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

// Basic email shape check for account creation.
function isEmail(s) {
  return typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

// True for missing or whitespace-only strings.
function isBlank(s) {
  return typeof s !== 'string' || s.trim() === '';
}

// Field length caps (keep junk payloads out of the database).
const FIELD_LIMITS = { title: 120, description: 2000, category: 60, venue: 120, name: 80 };

// Validate the text fields of an event payload. Returns an error message or null.
function validateEventText(fields) {
  for (const f of ['title', 'description', 'category', 'venue']) {
    if (fields[f] !== undefined) {
      if (isBlank(fields[f])) return `${f} must be a non-empty string`;
      if (fields[f].length > FIELD_LIMITS[f]) return `${f} must be at most ${FIELD_LIMITS[f]} characters`;
    }
  }
  return null;
}

// Validate event date fields: deadline must be before the event date, and a new
// event cannot be dated in the past (brief: validate event dates and capacity).
function validateEventDates({ date, registrationDeadline }, { allowPast = false } = {}) {
  const d = new Date(date);
  const dl = new Date(registrationDeadline);
  if (isNaN(d) || isNaN(dl)) return 'date and registrationDeadline must be valid dates';
  if (dl >= d) return 'registrationDeadline must be before the event date';
  if (!allowPast && d <= new Date()) return 'Event date must be in the future';
  return null;
}

// Shape an event for API responses, including live seats + registration status.
async function eventJson(ev) {
  const registered = await Registration.countDocuments({ event: ev._id, status: 'registered' });
  const seatsAvailable = Math.max(0, ev.maxCapacity - registered);
  const now = new Date();
  let registrationStatus;
  if (ev.cancelled) registrationStatus = 'cancelled';
  else if (ev.date <= now) registrationStatus = 'closed';
  else if (ev.registrationDeadline <= now) registrationStatus = 'deadline_passed';
  else if (seatsAvailable === 0) registrationStatus = 'full';
  else registrationStatus = 'open';
  return {
    id: ev._id,
    title: ev.title,
    description: ev.description,
    category: ev.category,
    venue: ev.venue,
    date: ev.date,
    registrationDeadline: ev.registrationDeadline,
    maxCapacity: ev.maxCapacity,
    cancelled: ev.cancelled,
    createdBy: ev.createdBy,
    totalRegistrations: registered,
    seatsAvailable,
    registrationStatus,
  };
}

// ---------- Event routes ----------

// Create an event - organizers and admins only.
app.post('/api/events', authRequired, requireRole('organizer', 'admin'), async (req, res) => {
  try {
    const { title, description, category, venue, date, registrationDeadline, maxCapacity } = req.body || {};
    if (!title || !description || !category || !venue || !date || !registrationDeadline || maxCapacity == null) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'title, description, category, venue, date, registrationDeadline and maxCapacity are required' } });
    }
    const textError = validateEventText({ title, description, category, venue });
    if (textError) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: textError } });
    }
    if (!Number.isInteger(maxCapacity) || maxCapacity < 1) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'maxCapacity must be a positive integer' } });
    }
    const dateError = validateEventDates({ date, registrationDeadline });
    if (dateError) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: dateError } });
    }
    const ev = await Event.create({ title, description, category, venue, date, registrationDeadline, maxCapacity, createdBy: req.user.id });
    res.status(201).json({ event: await eventJson(ev) });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});

// Start/end of the calendar day (Asia/Kolkata, UTC+05:30, no DST) containing `at`.
// The server runs in UTC, so day bounds are computed explicitly.
function istDayBounds(at = new Date()) {
  const IST_MS = 5.5 * 3600 * 1000, DAY_MS = 86400000;
  const startMs = Math.floor((at.getTime() + IST_MS) / DAY_MS) * DAY_MS - IST_MS;
  return { start: new Date(startMs), end: new Date(startMs + DAY_MS) };
}

// List events. Query: filter=upcoming|today|past (today = event starts on the current IST calendar day), search (title), category, date (YYYY-MM-DD).
app.get('/api/events', async (req, res) => {
  try {
    const { filter, search, category, date } = req.query;
    const query = {};
    const now = new Date();
    if (filter === 'upcoming') { query.date = { $gt: now }; query.cancelled = false; }
    else if (filter === 'past') { query.date = { $lte: now }; }
    else if (filter === 'today') {
      const { start, end } = istDayBounds(now);
      query.date = { $gte: start, $lt: end };
    }
    if (search) query.title = { $regex: escapeRegExp(search), $options: 'i' };
    if (category) query.category = { $regex: `^${escapeRegExp(category)}$`, $options: 'i' };
    if (date) {
      const day = new Date(date);
      if (isNaN(day)) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'date must be a valid date (YYYY-MM-DD)' } });
      const next = new Date(day); next.setDate(next.getDate() + 1);
      query.date = Object.assign(query.date || {}, { $gte: day, $lt: next });
    }
    const events = await Event.find(query).sort({ date: 1 });
    res.json({ events: await Promise.all(events.map(eventJson)) });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});

// Event details.
app.get('/api/events/:id', async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid event id' } });
    }
    const ev = await Event.findById(req.params.id);
    if (!ev) return res.status(404).json({ error: { code: 'EVENT_NOT_FOUND', message: 'Event not found' } });
    res.json({ event: await eventJson(ev) });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});

// Update an event - the organizer who created it, or an admin. Also used to cancel
// an event by sending { "cancelled": true }.
app.put('/api/events/:id', authRequired, requireRole('organizer', 'admin'), async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid event id' } });
    }
    const ev = await Event.findById(req.params.id);
    if (!ev) return res.status(404).json({ error: { code: 'EVENT_NOT_FOUND', message: 'Event not found' } });
    // Ownership check: organizers manage only their own events.
    if (req.user.role !== 'admin' && String(ev.createdBy) !== req.user.id) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You can manage only events you created' } });
    }
    const updates = {};
    for (const field of ['title', 'description', 'category', 'venue', 'date', 'registrationDeadline', 'maxCapacity', 'cancelled']) {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    }
    const textError = validateEventText(updates);
    if (textError) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: textError } });
    }
    if (updates.cancelled !== undefined && typeof updates.cancelled !== 'boolean') {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'cancelled must be a boolean' } });
    }
    const next = { ...ev.toObject(), ...updates };
    if (!Number.isInteger(next.maxCapacity) || next.maxCapacity < 1) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'maxCapacity must be a positive integer' } });
    }
    // Capacity cannot drop below seats already taken.
    const registered = await Registration.countDocuments({ event: ev._id, status: 'registered' });
    if (next.maxCapacity < registered) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: `maxCapacity cannot be below the ${registered} students already registered` } });
    }
    const dateError = validateEventDates(next, { allowPast: true });
    if (dateError) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: dateError } });
    }
    // Apply atomically, guarded by the live seat counter: if a registration
    // took a seat between the check above and this write, the counter exceeds
    // the new capacity and the update fails instead of overselling. This
    // linearizes capacity reductions against concurrent registrations on the
    // event document (within the counter's documented accuracy).
    const updated = await Event.findOneAndUpdate(
      { _id: ev._id, registeredCount: { $lte: next.maxCapacity } },
      { $set: updates },
      { new: true }
    );
    if (!updated) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'maxCapacity cannot be below the seats already registered' } });
    }
    res.json({ event: await eventJson(updated) });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});

// Register the logged-in STUDENT for an upcoming event.
// Blocks: cancelled/past events, deadline passed, duplicates, full events.
app.post('/api/events/:id/register', authRequired, requireRole('student'), async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid event id' } });
    }
    const ev = await Event.findById(req.params.id);
    if (!ev) return res.status(404).json({ error: { code: 'EVENT_NOT_FOUND', message: 'Event not found' } });
    const now = new Date();
    if (ev.cancelled) {
      return res.status(400).json({ error: { code: 'EVENT_CANCELLED', message: 'This event has been cancelled' } });
    }
    if (ev.date <= now) {
      return res.status(400).json({ error: { code: 'EVENT_NOT_UPCOMING', message: 'Registration is only open for upcoming events' } });
    }
    if (ev.registrationDeadline <= now) {
      return res.status(400).json({ error: { code: 'DEADLINE_PASSED', message: 'The registration deadline for this event has passed' } });
    }
    const existing = await Registration.findOne({ event: ev._id, student: req.user.id, status: 'registered' });
    if (existing) {
      return res.status(409).json({ error: { code: 'DUPLICATE_REGISTRATION', message: 'You are already registered for this event' } });
    }
    // Atomically take a seat: the counter increments only while below the
    // event's CURRENT capacity. The comparison must happen server-side with
    // $expr - a literal baked in from the earlier findById would go stale if
    // a concurrent PUT cuts capacity between the read and this write.
    const seat = await Event.findOneAndUpdate(
      { _id: ev._id, $expr: { $lt: ['$registeredCount', '$maxCapacity'] } },
      { $inc: { registeredCount: 1 } },
      { new: true }
    );
    if (!seat) {
      return res.status(400).json({ error: { code: 'EVENT_FULL', message: 'This event is full' } });
    }
    // Seat reserved; attach the registration. Any failure releases the seat.
    let reg;
    try {
      // A previous cancelled registration (if any) is reactivated. The
      // conditional filter makes concurrent reactivations safe: only one can
      // win the cancelled -> registered flip, the other falls through to
      // create, hits the unique index and returns 409 after releasing its seat.
      reg = await Registration.findOneAndUpdate(
        { event: ev._id, student: req.user.id, status: 'cancelled' },
        { status: 'registered' },
        { new: true }
      );
      if (!reg) {
        reg = await Registration.create({ event: ev._id, student: req.user.id });
      }
    } catch (err) {
      await Event.updateOne({ _id: ev._id, registeredCount: { $gt: 0 } }, { $inc: { registeredCount: -1 } });
      // The partial unique index converts a race-condition duplicate into a clean 409.
      if (err.code === 11000) {
        return res.status(409).json({ error: { code: 'DUPLICATE_REGISTRATION', message: 'You are already registered for this event' } });
      }
      throw err;
    }
    res.status(201).json({ registration: { id: reg._id, event: reg.event, student: reg.student, status: reg.status } });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});

// The student's own registrations (brief: students can view only their own).
app.get('/api/registrations/my', authRequired, requireRole('student'), async (req, res) => {
  try {
    const regs = await Registration.find({ student: req.user.id }).populate('event');
    res.json({
      registrations: regs.map((r) => ({
        id: r._id,
        status: r.status,
        event: r.event ? {
          id: r.event._id,
          title: r.event.title,
          category: r.event.category,
          venue: r.event.venue,
          date: r.event.date,
          registrationDeadline: r.event.registrationDeadline,
          cancelled: r.event.cancelled,
        } : null,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});

// Cancel a registration. Students cancel their own; permitted until the event starts.
app.delete('/api/registrations/:id', authRequired, requireRole('student'), async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid registration id' } });
    }
    const reg = await Registration.findById(req.params.id).populate('event');
    if (!reg) return res.status(404).json({ error: { code: 'REGISTRATION_NOT_FOUND', message: 'Registration not found' } });
    if (String(reg.student) !== req.user.id) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You can cancel only your own registrations' } });
    }
    if (reg.status === 'cancelled') {
      return res.status(400).json({ error: { code: 'ALREADY_CANCELLED', message: 'This registration is already cancelled' } });
    }
    if (reg.event && reg.event.date <= new Date()) {
      return res.status(400).json({ error: { code: 'CANCEL_NOT_PERMITTED', message: 'Registrations cannot be cancelled after the event has started' } });
    }
    // Atomically flip registered -> cancelled: only the request that wins the
    // transition releases the seat, so concurrent cancels cannot double-decrement.
    const flipped = await Registration.findOneAndUpdate(
      { _id: reg._id, status: 'registered' },
      { status: 'cancelled' },
      { new: true }
    );
    if (!flipped) {
      return res.status(400).json({ error: { code: 'ALREADY_CANCELLED', message: 'This registration is already cancelled' } });
    }
    // Release the seat atomically (never below zero).
    await Event.updateOne(
      { _id: reg.event ? reg.event._id : reg.event, registeredCount: { $gt: 0 } },
      { $inc: { registeredCount: -1 } }
    );
    res.json({ registration: { id: flipped._id, event: reg.event ? reg.event._id : reg.event, status: flipped.status } });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});

// ---------- Organizer dashboard routes ----------

// Attendee list for one event - the organizer who created it, or an admin.
// Query: search (student name or email).
app.get('/api/events/:id/registrations', authRequired, requireRole('organizer', 'admin'), async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid event id' } });
    }
    const ev = await Event.findById(req.params.id);
    if (!ev) return res.status(404).json({ error: { code: 'EVENT_NOT_FOUND', message: 'Event not found' } });
    if (req.user.role !== 'admin' && String(ev.createdBy) !== req.user.id) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You can view attendees only for events you created' } });
    }
    const regs = await Registration.find({ event: ev._id }).populate('student', 'name email');
    const search = req.query.search ? String(req.query.search).toLowerCase() : null;
    const attendees = regs
      .filter((r) => !search || (r.student && (r.student.name.toLowerCase().includes(search) || r.student.email.toLowerCase().includes(search))))
      .map((r) => ({
        registrationId: r._id,
        status: r.status,
        registeredAt: r.createdAt,
        student: r.student ? { id: r.student._id, name: r.student.name, email: r.student.email } : null,
      }));
    res.json({ event: await eventJson(ev), attendees });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});

// Organizer dashboard: every event the organizer created (all events for an admin)
// with total registrations, available seats and registration status.
app.get('/api/dashboard/organizer', authRequired, requireRole('organizer', 'admin'), async (req, res) => {
  try {
    const query = req.user.role === 'admin' ? {} : { createdBy: req.user.id };
    const events = await Event.find(query).sort({ date: 1 });
    res.json({ events: await Promise.all(events.map(eventJson)) });
  } catch (err) {
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message } });
  }
});

// TODO (day 6): validation polish + automated tests

// ---------- Fallback handlers ----------

// Unknown API routes return the same JSON error shape as everything else.
app.use('/api', (req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

// Malformed JSON bodies (and other body-parse failures) return JSON, not the
// default Express HTML error page.
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err && (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')) {
    return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Request body is not valid JSON' } });
  }
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unexpected server error' } });
});

// ---------- Start ----------

const PORT = process.env.PORT || 4000;

async function connect(uri = process.env.MONGO_URI) {
  await mongoose.connect(uri);
  console.log('MongoDB connected');
}

async function start() {
  try {
    await connect();
    app.listen(PORT, () => console.log(`API listening on port ${PORT}`));
  } catch (err) {
    console.error('Failed to start:', err.message);
    process.exit(1);
  }
}

// Only boot the server when run directly - the test suite imports this file
// for its app/models without starting a listener.
if (require.main === module) start();

module.exports = { app, connect, User, Event, Registration, istDayBounds };
