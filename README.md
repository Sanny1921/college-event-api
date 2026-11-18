# College Event & Registration Management System

**Submitted by:** Sunny Tiwari
**College:** Quad ai
**Assignment:** CSP201 Full Stack Web Development, Assignment 3 - backend platform where college administrators create events and students register to participate.

## Stack

- `backend/`: Node.js, Express, MongoDB Atlas, Mongoose, bcrypt, JWT, dotenv, CORS (single `index.js`).

## Status

Work in progress, built in daily milestones:

1. Project scaffold + Mongoose models (this commit)
2. Authentication (bcrypt + JWT) and role middleware (student / organizer / admin)
3. Event CRUD with organizer-only writes, upcoming/past listing, search
4. Registration rules (duplicates, deadline, capacity, cancel) + own registrations
5. Organizer dashboard APIs + ownership checks
6. Validation polish + automated tests
7. Seed data + full README with endpoint table

Full API documentation will be added with the final milestone.
