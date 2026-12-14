'use client';
import { useEffect, useState } from 'react';

// The check that runs in the browser, after the page and its script were delivered.
export function Gate({ children }) {
  const [state, setState] = useState('loading');
  useEffect(() => {
    fetch('/auth/me').then((response) => {
      if (response.status === 401) window.location.assign('/sign-in');
      else setState('in');
    });
  }, []);
  return state === 'in' ? children : <p>Checking</p>;
}
