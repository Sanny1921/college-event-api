// Events browsing page: today (default)/upcoming/past tabs plus title search and
// category/date filters, all wired to GET /api/events query params.
window.EventsPage = function EventsPage({ onNavigate }) {
  const [events, setEvents] = React.useState(null);
  const [error, setError] = React.useState('');
  const [tab, setTab] = React.useState('today');
  const [search, setSearch] = React.useState('');
  const [category, setCategory] = React.useState('');
  const [date, setDate] = React.useState('');

  React.useEffect(() => {
    setEvents(null);
    setError('');
    const params = new URLSearchParams({ filter: tab });
    if (search.trim()) params.set('search', search.trim());
    if (category.trim()) params.set('category', category.trim());
    if (date) params.set('date', date);
    window.api.request('/api/events?' + params.toString())
      .then((data) => setEvents(data.events))
      .catch((err) => { setError(err.message); setEvents([]); });
  }, [tab, search, category, date]);

  function openEvent(id) { onNavigate('/events/' + id); }

  return (
    <main className="page">
      <h1>Events</h1>
      <div className="tabs">
        <button className={'tab' + (tab === 'today' ? ' tab-active' : '')} onClick={() => setTab('today')}>Today</button>
        <button className={'tab' + (tab === 'upcoming' ? ' tab-active' : '')} onClick={() => setTab('upcoming')}>Upcoming</button>
        <button className={'tab' + (tab === 'past' ? ' tab-active' : '')} onClick={() => setTab('past')}>Past</button>
      </div>
      <div className="filters">
        <input
          type="text"
          placeholder="Search by title"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <input
          type="text"
          placeholder="Category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        />
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        {(search || category || date) && (
          <button className="btn btn-secondary" onClick={() => { setSearch(''); setCategory(''); setDate(''); }}>Clear</button>
        )}
      </div>
      {error && <p className="form-error">{error}</p>}
      {!events && !error && <p className="muted">Loading events...</p>}
      {events && events.length === 0 && <p className="muted">{tab === 'today' ? 'No events today.' : `No ${tab} events match.`}</p>}
      <div className="event-grid">
        {events && events.map((ev) => (
          <article className="card event-card event-card-link" key={ev.id} onClick={() => openEvent(ev.id)}>
            <span className="badge">{ev.category}</span>
            {ev.cancelled && <span className="badge badge-cancelled">cancelled</span>}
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
