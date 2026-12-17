# Murmur

A real-time chat app built with React, Node.js, Express, Socket.io and MongoDB.

## Features

- Accounts with hashed passwords and cookie sessions
- Direct messages and group chats
- Live delivery, typing indicators, online status and unread counts
- Saved history, loaded 50 messages at a time
- Failed messages can be retried without creating duplicates
- Works on phones, with light and dark themes

## Run it

Needs Node.js 22.12 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173. To chat with yourself, create a second account in a private window.

You don't need to install MongoDB. If `MONGODB_URI` is not set, the first run downloads a local
copy (about 85 MB) and stores its data in `.data/`.

## Test

```bash
npm test
```

## Deploy

Set `MONGODB_URI` (for example, a MongoDB Atlas database), `JWT_SECRET` (a long random string) and
`COOKIE_SECURE=true` (the site must use HTTPS), then run `npm run build` and `npm start`.
Run a single server instance: online status and live delivery are held in memory.

## How it works

| Path | What it does |
|---|---|
| `server/routes.js` | Accounts, conversations and message history (REST) |
| `server/socket.js` | Sending messages, read markers, typing and presence (WebSocket) |
| `server/models.js` | MongoDB schemas and indexes |
| `client/src/Chat.jsx` | Client state and the socket connection |
| `client/src/Thread.jsx`, `Sidebar.jsx` | The conversation view and the chat list |
| `test/chat.test.js` | Server tests against a real temporary MongoDB |
