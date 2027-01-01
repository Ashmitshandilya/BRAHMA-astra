import { useEffect, useState } from 'react';
import { lasting } from '../words';

/** How long something has been going on. It only shows up once it is worth knowing. */
export function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now - since > 4000 ? <small>{lasting(now - since)}</small> : null;
}
