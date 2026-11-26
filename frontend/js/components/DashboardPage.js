// Organizer dashboard: the organizer's events with seat/registration stats,
// create/edit event form, attendee list with search, and event cancellation.
window.OrganizerDashboardPage = function OrganizerDashboardPage({ user, onNavigate }) {
  const [events, setEvents] = React.useState(null);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const [view, setView] = React.useState('list'); // list | form | attendees
  const [editing, setEditing] = React.useState(null); // event being edited, null = create
  const [attendeeEvent, setAttendeeEvent] = React.useState(null);
  const [busy, setBusy] = React.useState(false);

  function load() {
    setError('');
    window.api.request('/api/dashboard/organizer')
      .then((data) => setEvents(data.events))
      .catch((err) => { setError(err.message); setEvents([]); });
  }

  React.useEffect(() => { if (view === 'list') load(); }, [view]);

  if (!user || (user.role !== 'organizer' && user.role !== 'admin')) {
    return <main className="page"><p className="muted">The dashboard is for organizer accounts.</p></main>;
  }

  function openCreate() { setEditing(null); setView('form'); setNotice(''); setError(''); }
  function openEdit(ev) { setEditing(ev); setView('form'); setNotice(''); setError(''); }
  function openAttendees(ev) { setAttendeeEvent(ev); setView('attendees'); setNotice(''); setError(''); }

  function toggleCancelled(ev) {
    setBusy(true); setNotice(''); setError('');
    window.api.request('/api/events/' + ev.id, { method: 'PUT', body: { cancelled: !ev.cancelled } })
      .then(() => { setNotice(ev.cancelled ? 'Event re-opened.' : 'Event cancelled.'); load(); })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }

  if (view === 'form') {
    return (
      <window.EventForm
        event={editing}
        onDone={(saved) => {
          setView('list');
          setNotice(editing ? 'Event "' + saved.title + '" updated.' : 'Event "' + saved.title + '" created.');
        }}
        onCancel={() => setView('list')}
      />
    );
  }
  if (view === 'attendees') {
    return <window.AttendeeList event={attendeeEvent} onBack={() => setView('list')} />;
  }

  return (
    <main className="page">
      <div className="dashboard-head">
        <h1>Organizer Dashboard</h1>
        <button className="btn btn-primary" onClick={openCreate}>Create event</button>
      </div>
      {notice && <p className="form-success">{notice}</p>}
      {error && <p className="form-error">{error}</p>}
      {!events && !error && <p className="muted">Loading your events...</p>}
      {events && events.length === 0 && <p className="muted">You have not created any events yet.</p>}
      <div className="reg-list">
        {events && events.map((ev) => (
          <article className="card reg-card" key={ev.id}>
            <h2>
              <a href={'#/events/' + ev.id} onClick={(e) => { e.preventDefault(); onNavigate('/events/' + ev.id); }}>{ev.title}</a>
              {' '}<span className="badge">{ev.category}</span>
              {ev.cancelled && <span className="badge badge-cancelled">cancelled</span>}
            </h2>
            <p className="muted">{new Date(ev.date).toLocaleString('en-IN')} &middot; {ev.venue}</p>
            <p className="muted">
              {ev.totalRegistrations} registered &middot; {ev.seatsAvailable} of {ev.maxCapacity} seats left &middot;{' '}
              deadline {new Date(ev.registrationDeadline).toLocaleString('en-IN')}
            </p>
            <div className="actions">
              <button className="btn btn-secondary" onClick={() => openEdit(ev)}>Edit</button>
              <button className="btn btn-secondary" onClick={() => openAttendees(ev)}>Attendees</button>
              <button className={'btn ' + (ev.cancelled ? 'btn-secondary' : 'btn-danger')} disabled={busy} onClick={() => toggleCancelled(ev)}>
                {ev.cancelled ? 'Re-open event' : 'Cancel event'}
              </button>
            </div>
          </article>
        ))}
      </div>
    </main>
  );
};

// Create/edit form. Uses datetime-local inputs; values are sent as ISO strings.
window.EventForm = function EventForm({ event, onDone, onCancel }) {
  function toLocalInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  const [form, setForm] = React.useState({
    title: event ? event.title : '',
    description: event ? event.description : '',
    category: event ? event.category : '',
    venue: event ? event.venue : '',
    date: event ? toLocalInput(event.date) : '',
    registrationDeadline: event ? toLocalInput(event.registrationDeadline) : '',
    maxCapacity: event ? event.maxCapacity : 50,
  });
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  function set(field) {
    return (e) => setForm({ ...form, [field]: e.target.value });
  }

  function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    const body = {
      title: form.title,
      description: form.description,
      category: form.category,
      venue: form.venue,
      date: new Date(form.date).toISOString(),
      registrationDeadline: new Date(form.registrationDeadline).toISOString(),
      maxCapacity: Number(form.maxCapacity),
    };
    const req = event
      ? window.api.request('/api/events/' + event.id, { method: 'PUT', body })
      : window.api.request('/api/events', { method: 'POST', body });
    req.then((data) => onDone(data.event))
      .catch((err) => { setError(err.message); setBusy(false); });
  }

  return (
    <main className="page">
      <h1>{event ? 'Edit event' : 'Create event'}</h1>
      <form className="card form-card" onSubmit={submit}>
        <label>Title<input type="text" value={form.title} onChange={set('title')} required /></label>
        <label>Description<textarea value={form.description} onChange={set('description')} required /></label>
        <label>Category<input type="text" value={form.category} onChange={set('category')} required /></label>
        <label>Venue<input type="text" value={form.venue} onChange={set('venue')} required /></label>
        <label>Event date and time<input type="datetime-local" value={form.date} onChange={set('date')} required /></label>
        <label>Registration deadline<input type="datetime-local" value={form.registrationDeadline} onChange={set('registrationDeadline')} required /></label>
        <label>Capacity<input type="number" min="1" value={form.maxCapacity} onChange={set('maxCapacity')} required /></label>
        {error && <p className="form-error">{error}</p>}
        <div className="actions">
          <button className="btn btn-primary" type="submit" disabled={busy}>{event ? 'Save changes' : 'Create event'}</button>
          <button className="btn btn-secondary" type="button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </main>
  );
};

// Attendee list for one event, with name/email search.
window.AttendeeList = function AttendeeList({ event, onBack }) {
  const [attendees, setAttendees] = React.useState(null);
  const [search, setSearch] = React.useState('');
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    setAttendees(null);
    setError('');
    const params = search.trim() ? '?search=' + encodeURIComponent(search.trim()) : '';
    window.api.request('/api/events/' + event.id + '/registrations' + params)
      .then((data) => setAttendees(data.attendees))
      .catch((err) => { setError(err.message); setAttendees([]); });
  }, [search]);

  return (
    <main className="page">
      <button className="btn btn-secondary" onClick={onBack}>Back to dashboard</button>
      <h1>Attendees: {event.title}</h1>
      <div className="filters">
        <input type="text" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {error && <p className="form-error">{error}</p>}
      {!attendees && !error && <p className="muted">Loading attendees...</p>}
      {attendees && attendees.length === 0 && <p className="muted">No registrations match.</p>}
      {attendees && attendees.length > 0 && (
        <table className="attendee-table">
          <thead>
            <tr><th>Name</th><th>Email</th><th>Status</th><th>Registered at</th></tr>
          </thead>
          <tbody>
            {attendees.map((a) => (
              <tr key={a.registrationId}>
                <td>{a.student ? a.student.name : '(removed account)'}</td>
                <td>{a.student ? a.student.email : '-'}</td>
                <td><span className={'badge reg-' + a.status}>{a.status}</span></td>
                <td>{new Date(a.registeredAt).toLocaleString('en-IN')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
};
