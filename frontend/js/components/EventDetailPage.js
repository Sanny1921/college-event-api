// Event detail page: full event info plus register/cancel actions for students.
window.EventDetailPage = function EventDetailPage({ eventId, user, onNavigate }) {
  const [event, setEvent] = React.useState(null);
  const [myRegistration, setMyRegistration] = React.useState(null);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  function load() {
    setError('');
    window.api.request('/api/events/' + eventId)
      .then((data) => setEvent(data.event))
      .catch((err) => setError(err.message));
    if (user && user.role === 'student') {
      window.api.request('/api/registrations/my')
        .then((data) => {
          const active = data.registrations.find(
            (r) => r.event && String(r.event.id) === String(eventId) && r.status === 'registered'
          );
          setMyRegistration(active || null);
        })
        .catch(() => setMyRegistration(null));
    }
  }

  React.useEffect(load, [eventId, user && user.id]);

  function register() {
    setBusy(true); setNotice(''); setError('');
    window.api.request('/api/events/' + eventId + '/register', { method: 'POST' })
      .then(() => { setNotice('You are registered for this event.'); load(); })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }

  function cancel() {
    if (!myRegistration) return;
    setBusy(true); setNotice(''); setError('');
    window.api.request('/api/registrations/' + myRegistration.id, { method: 'DELETE' })
      .then(() => { setNotice('Your registration was cancelled.'); load(); })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }

  if (error && !event) {
    return (
      <main className="page">
        <p className="form-error">{error}</p>
        <button className="btn btn-secondary" onClick={() => onNavigate('/')}>Back to events</button>
      </main>
    );
  }
  if (!event) return <main className="page"><p className="muted">Loading event...</p></main>;

  const statusLabel = {
    open: 'Registration open',
    full: 'Event full',
    deadline_passed: 'Registration deadline passed',
    closed: 'Event has taken place',
    cancelled: 'Event cancelled',
  }[event.registrationStatus];

  return (
    <main className="page">
      <button className="btn btn-secondary" onClick={() => onNavigate('/')}>Back to events</button>
      <article className="card event-detail">
        <span className="badge">{event.category}</span>
        {event.cancelled && <span className="badge badge-cancelled">cancelled</span>}
        <h1>{event.title}</h1>
        <p className="muted">
          {new Date(event.date).toLocaleString('en-IN')} &middot; {event.venue}
        </p>
        <p>{event.description}</p>
        <p className="muted">
          {event.seatsAvailable} of {event.maxCapacity} seats left &middot;{' '}
          register by {new Date(event.registrationDeadline).toLocaleString('en-IN')}
        </p>
        <p><span className={'badge status-' + event.registrationStatus}>{statusLabel}</span></p>
        {notice && <p className="form-success">{notice}</p>}
        {error && <p className="form-error">{error}</p>}
        {user && user.role === 'student' && (
          <div className="actions">
            {myRegistration ? (
              <button className="btn btn-danger" disabled={busy} onClick={cancel}>
                Cancel my registration
              </button>
            ) : (
              <button
                className="btn btn-primary"
                disabled={busy || event.registrationStatus !== 'open'}
                onClick={register}
              >
                Register
              </button>
            )}
          </div>
        )}
        {!user && (
          <p className="muted">
            <a href="#/login" onClick={(e) => { e.preventDefault(); onNavigate('/login'); }}>Log in</a> as a student to register.
          </p>
        )}
      </article>
    </main>
  );
};
