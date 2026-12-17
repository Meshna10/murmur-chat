import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.js';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.join(root, '.data');
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

function getSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') throw new Error('Set JWT_SECRET before running in production.');
  const file = path.join(dataDir, 'jwt-secret');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8');
}

let localDb;
async function getMongoUri() {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  if (process.env.NODE_ENV === 'production') throw new Error('Set MONGODB_URI before running in production.');
  console.log('Starting local MongoDB (the first run downloads it)…');
  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const dbPath = path.join(dataDir, 'db');
  fs.mkdirSync(dbPath, { recursive: true });
  // wiredTiger with a fixed path keeps messages between restarts
  localDb = await MongoMemoryServer.create({ instance: { dbPath, storageEngine: 'wiredTiger' } });
  return localDb.getUri('murmur');
}

fs.mkdirSync(dataDir, { recursive: true });
const { server, io } = await createApp({ secret: getSecret(), mongoUri: await getMongoUri() });
// In development the API always uses 3001, where Vite's proxy expects it.
const port = (process.env.NODE_ENV === 'production' && process.env.PORT) || 3001;
server.listen(port, () => console.log(`Server ready on http://localhost:${port}`));

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  io.close();
  await localDb?.stop({ doCleanup: false });
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
