// CSP201 Assignment 3 - College Event & Registration Management System
// Single-file backend (same convention as Assignment 1): app setup, models, routes all live here.

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');

const app = express();
app.use(express.json());
app.use(cors({ origin: process.env.FRONTEND_URL || true }));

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

// TODO (day 2): auth routes - student register/login with bcrypt + JWT, role middleware
// TODO (day 3): event CRUD (organizer/admin writes), upcoming/past listing, search
// TODO (day 4): registration rules - duplicates, deadline, capacity, cancel
// TODO (day 5): organizer dashboard APIs + ownership checks
// TODO (day 6): validation polish + automated tests

// ---------- Start ----------

const PORT = process.env.PORT || 4000;

async function start() {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('MongoDB connected');
    app.listen(PORT, () => console.log(`API listening on port ${PORT}`));
  } catch (err) {
    console.error('Failed to start:', err.message);
    process.exit(1);
  }
}

start();

module.exports = { app, User, Event, Registration };
