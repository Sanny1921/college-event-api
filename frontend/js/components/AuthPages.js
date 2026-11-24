// Login and registration pages, wired to the real auth API.
// Sign-up always creates a student account (the API locks the role); organizer
// accounts are created by an admin.

window.LoginPage = function LoginPage({ onLogin, onNavigate }) {
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await window.api.request('/api/auth/login', { method: 'POST', body: { email, password } });
      onLogin(data.token, data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page auth-page">
      <form className="card auth-card" onSubmit={submit}>
        <h1>Log in</h1>
        <label>Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        </label>
        <label>Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Logging in...' : 'Log in'}</button>
        <p className="form-alt">No account yet? <a href="#/register" onClick={(e) => { e.preventDefault(); onNavigate('/register'); }}>Sign up as a student</a></p>
      </form>
    </main>
  );
};

window.RegisterPage = function RegisterPage({ onLogin, onNavigate }) {
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await window.api.request('/api/auth/register', { method: 'POST', body: { name, email, password } });
      onLogin(data.token, data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page auth-page">
      <form className="card auth-card" onSubmit={submit}>
        <h1>Create your account</h1>
        <p className="form-note">Sign-up creates a student account. Organizer accounts are created by an admin.</p>
        <label>Full name
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" />
        </label>
        <label>Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        </label>
        <label>Password (min 6 characters)
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} autoComplete="new-password" />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Creating account...' : 'Sign up'}</button>
        <p className="form-alt">Already have an account? <a href="#/login" onClick={(e) => { e.preventDefault(); onNavigate('/login'); }}>Log in</a></p>
      </form>
    </main>
  );
};
