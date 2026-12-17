import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { titleOf } from './Chat.jsx';
import { Avatar } from './Sidebar.jsx';

const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function dayLabel(iso) {
  const d = new Date(iso);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === new Date().toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export default function Thread({ conversation: c, thread, typing, me, online, send, markRead, sendTyping, onBack, onLoadEarlier }) {
  const [text, setText] = useState('');
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const listRef = useRef(null);
  const atBottom = useRef(true);
  const before = useRef({ height: 0, firstId: null });
  const lastTyping = useRef(0);

  const messages = thread?.messages ?? [];
  const nameOf = (id) => c.members.find((m) => m.id === id)?.displayName ?? 'Unknown';
  const typers = Object.entries(typing ?? {}).filter(([, v]) => v).map(([id]) => nameOf(id));
  const other = c.isGroup ? null : c.members.find((m) => m.id !== me.id);
  const last = messages.at(-1);

  // Stay at the newest message, unless the reader has scrolled up.
  useLayoutEffect(() => {
    const el = listRef.current;
    const firstId = messages[0]?.id ?? null;
    if (atBottom.current || (last?.senderId === me.id && last.status === 'sending')) el.scrollTop = el.scrollHeight;
    else if (before.current.firstId !== firstId) el.scrollTop += el.scrollHeight - before.current.height;
    before.current = { height: el.scrollHeight, firstId };
  }, [messages, typers.length]);

  // Only count messages as read while this tab is actually visible.
  const lastReceived = messages.findLast((m) => m.id)?.id;
  useEffect(() => {
    const check = () => {
      if (c.unread && lastReceived && document.visibilityState === 'visible') markRead(c.id, lastReceived);
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [c.id, c.unread, lastReceived, markRead]);

  useEffect(() => () => { if (lastTyping.current) sendTyping(c.id, false); }, [c.id, sendTyping]);

  function change(e) {
    setText(e.target.value);
    if (!e.target.value.trim()) {
      if (lastTyping.current) sendTyping(c.id, false);
      lastTyping.current = 0;
    } else if (Date.now() - lastTyping.current > 2000) {
      lastTyping.current = Date.now();
      sendTyping(c.id, true);
    }
  }

  function submit(e) {
    e?.preventDefault();
    if (!text.trim()) return;
    send(c.id, text.trim());
    setText('');
    lastTyping.current = 0;
  }

  async function earlier() {
    setLoadingEarlier(true);
    await onLoadEarlier(messages[0].id);
    setLoadingEarlier(false);
  }

  return (
    <section className="thread" aria-label={`Chat with ${titleOf(c, me)}`}>
      <header>
        <button className="link back" onClick={onBack}>Chats</button>
        <Avatar name={titleOf(c, me)} group={c.isGroup} online={other && online.has(other.id)} />
        <div>
          <h1>{titleOf(c, me)}</h1>
          <small>{c.isGroup ? c.members.map((m) => (m.id === me.id ? 'You' : m.displayName)).join(', ') : online.has(other?.id) ? 'Online' : 'Offline'}</small>
        </div>
      </header>

      <div className="messages" ref={listRef} tabIndex={0} role="log" aria-label="Messages"
        onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        {thread?.hasMore && <button className="link earlier" onClick={earlier} disabled={loadingEarlier}>{loadingEarlier ? 'Loading…' : 'Load earlier messages'}</button>}
        {!thread && <p className="hint">Loading messages…</p>}
        {thread && !messages.length && <p className="hint">No messages yet. Say hello.</p>}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
          const follows = !newDay && prev.senderId === m.senderId && new Date(m.createdAt) - new Date(prev.createdAt) < 5 * 60_000;
          const mine = m.senderId === me.id;
          return (
            <Fragment key={`${m.senderId}:${m.clientId}`}>
              {newDay && <p className="day">{dayLabel(m.createdAt)}</p>}
              <div className={`message ${mine ? 'mine' : ''} ${follows ? 'follows' : ''}`}>
                {c.isGroup && !mine && !follows && <small className="sender">{nameOf(m.senderId)}</small>}
                <p className="bubble">{m.text}</p>
                {m.status === 'failed'
                  ? <small className="error">Not sent. <button className="link" onClick={() => send(c.id, m.text, m.clientId)}>Try again</button></small>
                  : <small className="meta">{m.status === 'sending' ? 'Sending…' : time(m.createdAt)}</small>}
              </div>
            </Fragment>
          );
        })}
      </div>

      <p className="typing" aria-live="polite">{typers.length > 0 && `${typers.join(', ')} ${typers.length > 1 ? 'are' : 'is'} typing…`}</p>
      <form className="composer" onSubmit={submit}>
        <textarea rows={1} value={text} onChange={change} maxLength={4000} aria-label="Message" placeholder="Write a message" autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
        <button className="primary" disabled={!text.trim()}>Send</button>
      </form>
    </section>
  );
}
