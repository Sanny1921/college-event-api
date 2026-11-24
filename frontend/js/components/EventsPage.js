// Events landing page (read-only list for now; search, filters, event detail
// and registration actions are added on top of this scaffold).
window.EventsPage = function EventsPage() {
  const [events, setEvents] = React.useState(null);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    window.api.request('/api/events?filter=upcoming')
      .then((data) => setEvents(data.events))
      .catch((err) => setError(err.message));
  }, []);

  return (
    <main className="page">
      <h1>Upcoming events</h1>
      {error && <p className="form-error">{error}</p>}
      {!events && !error && <p className="muted">Loading events...</p>}
      {events && events.length === 0 && <p className="muted">No upcoming events yet.</p>}
      <div className="event-grid">
        {events && events.map((ev) => (
          <article className="card event-card" key={ev.id}>
            <span className="badge">{ev.category}</span>
            <h2>{ev.title}</h2>
            <p className="muted">{new Date(ev.date).toLocaleString('en-IN')} &middot; {ev.venue}</p>
            <p>{ev.description}</p>
            <p className="muted">{ev.seatsAvailable} of {ev.maxCapacity} seats left &middot; register by {new Date(ev.registrationDeadline).toLocaleDateString('en-IN')}</p>
          </article>
        ))}
      </div>
    </main>
  );
};
