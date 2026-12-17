import { useState } from 'react';
import { api } from './api.js';

export default function Auth({ onDone }) {
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      onDone(await api(joining ? '/register' : '/login', Object.fromEntries(new FormData(e.target))));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <form onSubmit={submit}>
        <p className="brand">Murmur</p>
        <h1>{joining ? 'Create your account' : 'Sign in'}</h1>
        {joining && (
          <label>Your name<input name="displayName" autoComplete="name" required maxLength={40} /></label>
        )}
        <label>Username
          <input name="username" autoComplete="username" autoCapitalize="none" spellCheck="false" required maxLength={20} />
        </label>
        <label>Password
          <input name="password" type="password" required minLength={joining ? 8 : undefined}
            autoComplete={joining ? 'new-password' : 'current-password'} />
          {joining && <small>At least 8 characters</small>}
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{joining ? 'Create account' : 'Sign in'}</button>
        <button type="button" className="link" onClick={() => { setJoining(!joining); setError(''); }}>
          {joining ? 'I already have an account' : 'Create an account'}
        </button>
      </form>
    </main>
  );
}
