import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api } from './api.js';
import Sidebar from './Sidebar.jsx';
import Thread from './Thread.jsx';

export const titleOf = (c, me) => c.name ?? c.members.find((m) => m.id !== me.id)?.displayName ?? 'Unknown';

// Add messages to a list without duplicates, oldest first, unsent ones last.
function merge(list, incoming) {
  const map = new Map(list.map((m) => [`${m.senderId}:${m.clientId}`, m]));
  for (const m of incoming) map.set(`${m.senderId}:${m.clientId}`, m);
  return [...map.values()].sort((a, b) => {
    if (a.id && b.id) return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    return a.id ? -1 : b.id ? 1 : 0;
  });
}

export default function Chat({ me, onSignedOut }) {
  const [conversations, setConversations] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [threads, setThreads] = useState({}); // conversationId -> { messages, hasMore }
  const [online, setOnline] = useState(new Set());
  const [typing, setTyping] = useState({}); // conversationId -> { userId: expiry }
  const [connected, setConnected] = useState(true);
  const [error, setError] = useState('');
  const socketRef = useRef(null);
  const activeRef = useRef(null);
  const knownRef = useRef(new Set());
  activeRef.current = activeId;
  knownRef.current = new Set(conversations?.map((c) => c.id));

  const signOutOn401 = useCallback((err) => {
    if (err.status === 401) onSignedOut();
    else setError(err.message);
  }, [onSignedOut]);

  const refresh = useCallback(
    () => api('/conversations').then((list) => { setConversations(list); setError(''); }, signOutOn401),
    [signOutOn401],
  );

  const loadMessages = useCallback(async (id, before) => {
    try {
      const page = await api(`/conversations/${id}/messages${before ? `?before=${before}` : ''}`);
      setThreads((all) => {
        const old = all[id];
        // After a long disconnect the newest page may not touch what we had; start over rather than hide a gap.
        const saved = old?.messages.filter((m) => m.id) ?? [];
        const gap = !before && page.hasMore && saved.length > 0 && saved.at(-1).id < page.messages[0].id;
        const base = gap ? old.messages.filter((m) => !m.id) : old?.messages ?? [];
        const keepOldFlag = old?.hasMore !== undefined && !before && !gap;
        return { ...all, [id]: { messages: merge(base, page.messages), hasMore: keepOldFlag ? old.hasMore : page.hasMore } };
      });
    } catch (err) {
      signOutOn401(err);
    }
  }, [signOutOn401]);

  useEffect(() => {
    const socket = io();
    socketRef.current = socket;
    // Runs on first connect and every reconnect, so anything missed is picked up.
    socket.on('connect', () => {
      setConnected(true);
      refresh();
      if (activeRef.current) loadMessages(activeRef.current);
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (err) => (err.message === 'unauthorized' ? onSignedOut() : setConnected(false)));
    socket.on('presence:list', (ids) => setOnline(new Set(ids)));
    socket.on('presence', ({ userId, online: isOn }) => setOnline((prev) => {
      const next = new Set(prev);
      if (isOn) next.add(userId); else next.delete(userId);
      return next;
    }));
    socket.on('conversation:new', refresh);
    socket.on('message:new', (m) => {
      setThreads((all) => (all[m.conversationId]
        ? { ...all, [m.conversationId]: { ...all[m.conversationId], messages: merge(all[m.conversationId].messages, [m]) } }
        : all));
      setTyping((t) => ({ ...t, [m.conversationId]: { ...t[m.conversationId], [m.senderId]: 0 } }));
      if (!knownRef.current.has(m.conversationId)) return void refresh();
      setConversations((list) => {
        const c = list.find((x) => x.id === m.conversationId);
        const updated = { ...c, lastMessage: m, updatedAt: m.createdAt, unread: c.unread + (m.senderId === me.id ? 0 : 1) };
        return [updated, ...list.filter((x) => x !== c)];
      });
    });
    socket.on('typing', ({ conversationId, userId, typing: isTyping }) => setTyping((t) => ({
      ...t, [conversationId]: { ...t[conversationId], [userId]: isTyping ? Date.now() + 4000 : 0 },
    })));
    return () => socket.disconnect();
  }, [me.id, refresh, loadMessages, onSignedOut]);

  // Expire "typing…" if the other person's connection drops mid-word.
  useEffect(() => {
    const timer = setInterval(() => setTyping((t) => {
      const now = Date.now();
      const stale = Object.values(t).some((u) => Object.values(u).some((x) => x && x < now));
      return stale
        ? Object.fromEntries(Object.entries(t).map(([c, u]) => [c, Object.fromEntries(Object.entries(u).filter(([, x]) => x > now))]))
        : t;
    }), 1000);
    return () => clearInterval(timer);
  }, []);

  const unreadTotal = conversations?.reduce((n, c) => n + c.unread, 0) ?? 0;
  useEffect(() => { document.title = unreadTotal ? `(${unreadTotal}) Murmur` : 'Murmur'; }, [unreadTotal]);

  function open(id) {
    setActiveId(id);
    if (id) loadMessages(id);
  }

  async function start(body) {
    const c = await api('/conversations', body);
    setConversations((list) => [c, ...(list ?? []).filter((x) => x.id !== c.id)]);
    open(c.id);
  }

  async function send(conversationId, text, clientId = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`) {
    const put = (m) => setThreads((all) => {
      const t = all[conversationId] ?? { messages: [] };
      // Never let a late failure overwrite a message that did arrive.
      if (!m.id && t.messages.some((x) => x.id && x.clientId === clientId && x.senderId === me.id)) return all;
      return { ...all, [conversationId]: { ...t, messages: merge(t.messages, [m]) } };
    });
    const draft = { conversationId, text, clientId, senderId: me.id, createdAt: new Date().toISOString() };
    put({ ...draft, status: 'sending' });
    try {
      const socket = socketRef.current;
      if (!socket?.connected) throw new Error('You are offline.');
      const res = await socket.timeout(8000).emitWithAck('message:send', { conversationId, text, clientId });
      if (res.error) throw new Error(res.error);
      put(res.message);
    } catch {
      put({ ...draft, status: 'failed' });
    }
  }

  const markRead = useCallback((conversationId, messageId) => {
    socketRef.current?.emit('read', { conversationId, messageId });
    setConversations((list) => list.map((c) => (c.id === conversationId && c.unread ? { ...c, unread: 0 } : c)));
  }, []);

  const sendTyping = useCallback((conversationId, isTyping) => {
    if (socketRef.current?.connected) socketRef.current.emit('typing', { conversationId, typing: isTyping });
  }, []);

  async function signOut() {
    try {
      await api('/logout', {});
      onSignedOut();
    } catch (err) {
      setError(err.message);
    }
  }

  const active = conversations?.find((c) => c.id === activeId);
  return (
    <div className={`app ${active ? 'has-active' : ''}`}>
      <Sidebar {...{ me, conversations, activeId, online, typing, start, signOut }} onOpen={open} />
      <main className="pane">
        {!connected && <p className="banner" role="status">Reconnecting… New messages will appear once you're back online.</p>}
        {error && <p className="banner" role="alert">{error} <button className="link" onClick={refresh}>Try again</button></p>}
        {active
          ? <Thread key={active.id} conversation={active} thread={threads[active.id]} typing={typing[active.id]}
              {...{ me, online, send, markRead, sendTyping }}
              onBack={() => setActiveId(null)} onLoadEarlier={(id) => loadMessages(active.id, id)} />
          : <p className="empty">Pick a chat, or start a new one.</p>}
      </main>
    </div>
  );
}
