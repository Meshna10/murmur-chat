import { useRef, useState } from 'react';
import { api } from './api.js';
import { titleOf } from './Chat.jsx';

export function Avatar({ name, online, group }) {
  return (
    <span className={`avatar ${group ? 'group' : ''}`} aria-hidden="true">
      {[...name.trim()][0]?.toUpperCase()}
      {online && <i />}
    </span>
  );
}

function when(iso) {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export default function Sidebar({ me, conversations, activeId, online, typing, onOpen, start, signOut }) {
  const [picking, setPicking] = useState(false);

  function preview(c) {
    if (Object.values(typing[c.id] ?? {}).some(Boolean)) return <em>typing…</em>;
    if (!c.lastMessage) return 'No messages yet';
    const { senderId, text } = c.lastMessage;
    if (senderId === me.id) return `You: ${text}`;
    return c.isGroup ? `${c.members.find((m) => m.id === senderId)?.displayName}: ${text}` : text;
  }

  return (
    <aside className="sidebar">
      <header>
        <p className="brand">Murmur</p>
        <button className="primary small" onClick={() => setPicking(true)}>New chat</button>
      </header>
      <nav aria-label="Chats">
        {conversations === null && <p className="hint">Loading chats…</p>}
        {conversations?.length === 0 && <p className="hint">No chats yet. Choose “New chat” to message someone.</p>}
        {conversations?.map((c) => {
          const other = c.isGroup ? null : c.members.find((m) => m.id !== me.id);
          return (
            <button key={c.id} className="row" aria-current={c.id === activeId || undefined} onClick={() => onOpen(c.id)}>
              <Avatar name={titleOf(c, me)} group={c.isGroup} online={other && online.has(other.id)} />
              <span className="row-text">
                <span className="row-top"><strong>{titleOf(c, me)}</strong>{c.lastMessage && <time>{when(c.updatedAt)}</time>}</span>
                <span className="row-top">
                  <span className="preview">{preview(c)}</span>
                  {c.unread > 0 && <span className="badge" aria-label={`${c.unread} unread`}>{c.unread > 99 ? '99+' : c.unread}</span>}
                </span>
              </span>
            </button>
          );
        })}
      </nav>
      <footer>
        <span><strong>{me.displayName}</strong><small>@{me.username}</small></span>
        <button className="link" onClick={signOut}>Sign out</button>
      </footer>
      {picking && <NewChat online={online} start={start} onClose={() => setPicking(false)} />}
    </aside>
  );
}

function NewChat({ online, start, onClose }) {
  const [people, setPeople] = useState(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState([]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const opened = useRef(false);

  function show(el) {
    if (!el || opened.current) return;
    opened.current = true;
    el.showModal();
    api('/users').then(setPeople, (err) => setError(err.message));
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await start({ memberIds: picked, ...(picked.length > 1 && { name }) });
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const q = query.trim().toLowerCase();
  const shown = people?.filter((p) => `${p.displayName} ${p.username}`.toLowerCase().includes(q));
  return (
    <dialog ref={show} onClose={onClose} aria-labelledby="new-chat">
      <form onSubmit={submit}>
        <h2 id="new-chat">New chat</h2>
        <input type="search" aria-label="Search people" placeholder="Search people" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="people">
          {people?.length === 0 && <p className="hint">Nobody else has joined yet. To try it yourself, create a second account in a private window.</p>}
          {people?.length > 0 && shown.length === 0 && <p className="hint">No one matches “{query}”.</p>}
          {shown?.map((p) => (
            <label key={p.id} className="person">
              <Avatar name={p.displayName} online={online.has(p.id)} />
              <span><strong>{p.displayName}</strong><small>@{p.username}</small></span>
              <input type="checkbox" checked={picked.includes(p.id)}
                onChange={() => setPicked((l) => (l.includes(p.id) ? l.filter((x) => x !== p.id) : [...l, p.id]))} />
            </label>
          ))}
        </div>
        {picked.length > 1 && <label>Group name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={50} /></label>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" className="link" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!picked.length || busy}>{picked.length > 1 ? 'Create group' : 'Start chat'}</button>
        </div>
      </form>
    </dialog>
  );
}
