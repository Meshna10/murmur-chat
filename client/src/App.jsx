import { useEffect, useState } from 'react';
import { api } from './api.js';
import Auth from './Auth.jsx';
import Chat from './Chat.jsx';

export default function App() {
  const [me, setMe] = useState(undefined); // undefined = still checking

  useEffect(() => {
    let timer;
    const check = () => api('/me').then(setMe, (err) => {
      if (err.status === 401) setMe(null);
      else timer = setTimeout(check, 1500); // server still starting
    });
    check();
    return () => clearTimeout(timer);
  }, []);

  if (me === undefined) return <p className="connecting" role="status">Connecting…</p>;
  if (!me) return <Auth onDone={setMe} />;
  return <Chat key={me.id} me={me} onSignedOut={() => setMe(null)} />;
}
