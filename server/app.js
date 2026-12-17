import http from 'node:http';
import path from 'node:path';
import express from 'express';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { createRoutes } from './routes.js';
import { setupSockets } from './socket.js';

export async function createApp({ mongoUri, secret, authLimit }) {
  await mongoose.connect(mongoUri);
  await Promise.all(Object.values(mongoose.models).map((m) => m.init())); // build unique indexes first

  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20kb' }));
  app.use('/api', createRoutes({ io, secret, authLimit }));

  const dist = path.resolve(import.meta.dirname, '../client/dist');
  app.use(express.static(dist));
  app.get('/', (req, res) => res.status(404).send('Run "npm run build" first, or use "npm run dev".'));

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong. Try again.' : 'Invalid request.' });
  });

  setupSockets(io, secret);
  return { server, io };
}
