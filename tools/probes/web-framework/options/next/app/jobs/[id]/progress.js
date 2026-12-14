'use client';
import { useEffect, useState } from 'react';

export function Progress() {
  const [percent, setPercent] = useState(0);
  useEffect(() => {
    const source = new EventSource('/events');
    source.onmessage = (event) => setPercent(JSON.parse(event.data).progress);
    source.onerror = () => source.close();
    return () => source.close();
  }, []);
  return <p>Progress: {percent} percent</p>;
}
