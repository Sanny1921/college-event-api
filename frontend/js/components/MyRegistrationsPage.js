// My Registrations page: the logged-in student's registrations, with cancel.
window.MyRegistrationsPage = function MyRegistrationsPage({ user, onNavigate }) {
  const [registrations, setRegistrations] = React.useState(null);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const [busyId, setBusyId] = React.useState(null);

  function load() {
    setError('');
    window.api.request('/api/registrations/my')
      .then((data) => setRegistrations(data.registrations))
      .catch((err) => { setError(err.message); setRegistrations([]); });
  }

  React.useEffect(load, []);

  function cancel(reg) {
    setBusyId(reg.id); setNotice(''); setError('');
    window.api.request('/api/registrations/' + reg.id, { method: 'DELETE' })
      .then(() => { setNotice('Registration cancelled.'); load(); })
      .catch((err) => setError(err.message))
      .finally(() => setBusyId(null));
  }

  if (!user || user.role !== 'student') {
    return (
      <main className="page">
        <p className="muted">My Registrations is for student accounts.</p>
      </main>
    );
  }

  return (
    <main className="page">
      <h1>My Registrations</h1>
      {notice && <p className="form-success">{notice}</p>}
      {error && <p className="form-error">{error}</p>}
      {!registrations && !error && <p className="muted">Loading your registrations...</p>}
      {registrations && registrations.length === 0 && (
        <p className="muted">You have no registrations yet. Browse <a href="#/" onClick={(e) => { e.preventDefault(); onNavigate('/'); }}>events</a> to register.</p>
      )}
      <div className="reg-list">
        {registrations && registrations.map((reg) => (
          <article className="card reg-card" key={reg.id}>
            {reg.event ? (
              <React.Fragment>
                <h2>
                  <a href={'#/events/' + reg.event.id} onClick={(e) => { e.preventDefault(); onNavigate('/events/' + reg.event.id); }}>
                    {reg.event.title}
                  </a>
                </h2>
                <p className="muted">
                  {new Date(reg.event.date).toLocaleString('en-IN')} &middot; {reg.event.venue} &middot; {reg.event.category}
                </p>
                {reg.event.cancelled && <p><span className="badge badge-cancelled">event cancelled</span></p>}
              </React.Fragment>
            ) : (
              <h2 className="muted">Event no longer available</h2>
            )}
            <p>
              Status: <span className={'badge reg-' + reg.status}>{reg.status}</span>
            </p>
            {reg.status === 'registered' && reg.event && !reg.event.cancelled && new Date(reg.event.date) > new Date() && (
              <button className="btn btn-danger" disabled={busyId === reg.id} onClick={() => cancel(reg)}>
                Cancel registration
              </button>
            )}
          </article>
        ))}
      </div>
    </main>
  );
};
