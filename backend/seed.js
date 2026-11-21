// Seed script: demo data for the College Event & Registration Management System.
// STATUS: DRAFT - not yet exercised against a database. The idempotency claim
// below is the intended design, to be verified (and fixed if needed) in the
// seed milestone before submission. Do not rely on it yet.
// Usage: node seed.js   (reads MONGO_URI from .env)
// Intended to be idempotent: skips accounts/events/registrations that already
// exist, and performs no deletes or drops.
// The demo passwords below are throwaway demo credentials for local/grading
// use only, bcrypt-hashed before storage.

require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const { connect, User, Event, Registration } = require('./index.js');

const inDays = (n, hour = 10) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(hour, 0, 0, 0);
  return d;
};

async function upsertUser(name, email, password, role) {
  const existing = await User.findOne({ email });
  if (existing) return existing;
  const passwordHash = await bcrypt.hash(password, 10);
  return User.create({ name, email, passwordHash, role });
}

async function main() {
  await connect();

  // 1 admin, 1 organizer, 3 students - passwords are demo-only.
  const admin = await upsertUser('Quad Admin', 'admin@quad-ai.example', 'admin-demo-pass', 'admin');
  const organizer = await upsertUser('Event Organizer', 'organizer@quad-ai.example', 'organizer-demo-pass', 'organizer');
  const students = [];
  for (const [name, email] of [
    ['Aarav Sharma', 'aarav@student.quad-ai.example'],
    ['Priya Singh', 'priya@student.quad-ai.example'],
    ['Rahul Verma', 'rahul@student.quad-ai.example'],
  ]) {
    students.push(await upsertUser(name, email, 'student-demo-pass', 'student'));
  }

  // A few events: two upcoming, one past, one cancelled, one nearly full.
  const eventSpecs = [
    { title: 'Tech Fest 2026', description: 'Annual technology festival with coding and robotics contests.', category: 'Technical', venue: 'Main Auditorium', date: inDays(10, 10), registrationDeadline: inDays(8, 23), maxCapacity: 200 },
    { title: 'Inter-College Cricket League', description: 'Knockout cricket tournament between colleges.', category: 'Sports', venue: 'College Ground', date: inDays(15, 9), registrationDeadline: inDays(12, 23), maxCapacity: 60 },
    { title: 'Photography Workshop', description: 'Hands-on workshop on portrait and street photography.', category: 'Cultural', venue: 'Media Lab 2', date: inDays(5, 14), registrationDeadline: inDays(3, 23), maxCapacity: 2 },
    { title: 'Freshers Orientation', description: 'Orientation session for the new batch.', category: 'General', venue: 'Seminar Hall', date: inDays(-7, 10), registrationDeadline: inDays(-9, 23), maxCapacity: 300 },
    { title: 'Music Night', description: 'Evening of student band performances.', category: 'Cultural', venue: 'Open Air Theatre', date: inDays(20, 18), registrationDeadline: inDays(18, 23), maxCapacity: 150, cancelled: true },
  ];

  const events = [];
  for (const spec of eventSpecs) {
    let ev = await Event.findOne({ title: spec.title, createdBy: organizer._id });
    if (!ev) ev = await Event.create({ ...spec, createdBy: organizer._id });
    events.push(ev);
  }

  // Register the demo students into the upcoming events (skips existing rows).
  const registrations = [
    [students[0], events[0]], [students[1], events[0]], [students[2], events[0]],
    [students[0], events[1]], [students[1], events[2]], [students[2], events[2]], // fills the 2-seat workshop
  ];
  for (const [student, event] of registrations) {
    const existing = await Registration.findOne({ event: event._id, student: student._id, status: 'registered' });
    if (!existing) {
      await Registration.create({ event: event._id, student: student._id });
      // Keep the seat counter in sync (the register route maintains it via $inc).
      await Event.updateOne({ _id: event._id }, { $inc: { registeredCount: 1 } });
    }
  }

  console.log('Seed complete:');
  console.log('  admin      admin@quad-ai.example / admin-demo-pass');
  console.log('  organizer  organizer@quad-ai.example / organizer-demo-pass');
  console.log('  students   aarav|priya|rahul @student.quad-ai.example / student-demo-pass');
  console.log(`  ${await Event.countDocuments()} events, ${await Registration.countDocuments({ status: 'registered' })} active registrations`);
}

main()
  .then(() => mongoose.disconnect())
  .catch((err) => {
    console.error('Seed failed:', err.message);
    process.exit(1);
  });
