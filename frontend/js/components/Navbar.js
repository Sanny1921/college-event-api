// Top navigation: brand, current user, login/logout actions.
window.Navbar = function Navbar({ user, onNavigate, onLogout }) {
  return (
    <header className="navbar">
      <div className="navbar-inner">
        <a className="brand" href="#/" onClick={(e) => { e.preventDefault(); onNavigate('/'); }}>
          Campus Events
        </a>
        <nav className="nav-links">
          <a href="#/" onClick={(e) => { e.preventDefault(); onNavigate('/'); }}>Events</a>
          {user && user.role === 'student' && (
            <a href="#/my" onClick={(e) => { e.preventDefault(); onNavigate('/my'); }}>My Registrations</a>
          )}
          {user && (user.role === 'organizer' || user.role === 'admin') && (
            <a href="#/dashboard" onClick={(e) => { e.preventDefault(); onNavigate('/dashboard'); }}>Dashboard</a>
          )}
        </nav>
        <div className="nav-auth">
          {user ? (
            <React.Fragment>
              <span className="nav-user">{user.name} <span className="badge">{user.role}</span></span>
              <button className="btn btn-secondary" onClick={onLogout}>Log out</button>
            </React.Fragment>
          ) : (
            <React.Fragment>
              <button className="btn btn-secondary" onClick={() => onNavigate('/login')}>Log in</button>
              <button className="btn btn-primary" onClick={() => onNavigate('/register')}>Sign up</button>
            </React.Fragment>
          )}
        </div>
      </div>
    </header>
  );
};
