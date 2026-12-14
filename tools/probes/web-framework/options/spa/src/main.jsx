import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

function SignIn() {
  return (
    <main>
      <h1>Sign in</h1>
      <form method="post" action="/auth/sign-in">
        <input name="email" type="email" />
        <button type="submit">Sign in</button>
      </form>
    </main>
  );
}

function Progress() {
  const [percent, setPercent] = useState(0);
  useEffect(() => {
    const source = new EventSource('/events');
    source.onmessage = (event) => setPercent(JSON.parse(event.data).progress);
    source.onerror = () => source.close();
    return () => source.close();
  }, []);
  return <p>Progress: {percent} percent</p>;
}

function Job({ id }) {
  return (
    <main>
      <h1>Job {id}</h1>
      <Progress />
    </main>
  );
}

// The check that runs in the browser, after the page and its script were delivered.
function Gate({ children }) {
  const [state, setState] = useState('loading');
  useEffect(() => {
    fetch('/auth/me').then((response) => {
      if (response.status === 401) window.location.assign('/sign-in');
      else setState('in');
    });
  }, []);
  return state === 'in' ? children : <p>Checking</p>;
}

function App() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts[0] === 'jobs') return <Job id={parts[1]} />;
  if (parts[0] === 'client-gate') {
    return (
      <Gate>
        <Job id={parts[1]} />
      </Gate>
    );
  }
  return <SignIn />;
}

createRoot(document.getElementById('root')).render(<App />);
