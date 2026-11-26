// Root component: hash-based routing and session state.
window.App = function App() {
  const [route, setRoute] = React.useState(window.location.hash.replace('#', '') || '/');
  const [user, setUser] = React.useState(window.api.getUser());

  React.useEffect(() => {
    function onHashChange() {
      setRoute(window.location.hash.replace('#', '') || '/');
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  function navigate(path) {
    window.location.hash = path;
    setRoute(path);
  }

  function handleLogin(token, loggedInUser) {
    window.api.saveSession(token, loggedInUser);
    setUser(loggedInUser);
    navigate('/');
  }

  function handleLogout() {
    window.api.clearSession();
    setUser(null);
    navigate('/');
  }

  let page;
  const eventMatch = route.match(/^\/events\/([a-f0-9]{24})$/i);
  if (route === '/login') {
    page = <window.LoginPage onLogin={handleLogin} onNavigate={navigate} />;
  } else if (route === '/register') {
    page = <window.RegisterPage onLogin={handleLogin} onNavigate={navigate} />;
  } else if (route === '/my') {
    page = <window.MyRegistrationsPage user={user} onNavigate={navigate} />;
  } else if (route === '/dashboard') {
    page = <window.OrganizerDashboardPage user={user} onNavigate={navigate} />;
  } else if (eventMatch) {
    page = <window.EventDetailPage eventId={eventMatch[1]} user={user} onNavigate={navigate} />;
  } else {
    page = <window.EventsPage onNavigate={navigate} />;
  }

  return (
    <React.Fragment>
      <window.Navbar user={user} onNavigate={navigate} onLogout={handleLogout} />
      {page}
    </React.Fragment>
  );
};

ReactDOM.createRoot(document.getElementById('root')).render(<window.App />);
