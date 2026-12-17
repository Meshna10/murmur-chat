import { Router } from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { rateLimit } from 'express-rate-limit';
import { User, Conversation, Message } from './models.js';
import { COOKIE, readSession, setSession } from './auth.js';

const PAGE = 50;
const fail = (res, status, error) => res.status(status).json({ error });
const isId = (v) => typeof v === 'string' && mongoose.isObjectIdOrHexString(v);
const publicUser = (u) => ({ id: String(u._id), username: u.username, displayName: u.displayName });
export const publicMessage = (m) => ({
  id: String(m._id), conversationId: String(m.conversation), senderId: String(m.sender),
  text: m.text, clientId: m.clientId, createdAt: m.createdAt,
});

async function publicConversation(c, userId) {
  const lastRead = c.reads.get(userId);
  const unread = await Message.countDocuments({
    conversation: c._id, sender: { $ne: userId }, ...(lastRead && { _id: { $gt: lastRead } }),
  });
  return {
    id: String(c._id), name: c.name, isGroup: c.isGroup, unread,
    members: c.members.map(publicUser),
    lastMessage: c.lastMessage ? publicMessage(c.lastMessage) : null,
    updatedAt: c.lastMessage?.createdAt ?? c.createdAt,
  };
}
const load = (query) => query.populate('members').populate('lastMessage');

export function createRoutes({ io, secret, authLimit = 30 }) {
  const api = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60_000, limit: authLimit, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many attempts. Try again in a few minutes.' },
  });

  api.post('/register', limiter, async (req, res) => {
    const { username, displayName, password } = req.body ?? {};
    if (typeof username !== 'string' || !/^[a-z0-9_]{3,20}$/i.test(username))
      return fail(res, 400, 'Username must be 3–20 letters, numbers or underscores.');
    if (typeof displayName !== 'string' || !displayName.trim() || displayName.trim().length > 40)
      return fail(res, 400, 'Enter a name of up to 40 characters.');
    // bcrypt ignores everything past 72 bytes
    if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72)
      return fail(res, 400, 'Password must be 8–72 characters.');
    try {
      const user = await User.create({
        username, displayName: displayName.trim(), passwordHash: await bcrypt.hash(password, 10),
      });
      setSession(res, user._id, secret);
      res.status(201).json(publicUser(user));
    } catch (err) {
      if (err.code === 11000) return fail(res, 409, 'That username is taken.');
      throw err;
    }
  });

  api.post('/login', limiter, async (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string')
      return fail(res, 400, 'Enter your username and password.');
    const user = await User.findOne({ username: username.toLowerCase() }).select('+passwordHash');
    if (!user || !(await bcrypt.compare(password, user.passwordHash)))
      return fail(res, 401, 'Wrong username or password.');
    setSession(res, user._id, secret);
    res.json(publicUser(user));
  });

  api.post('/logout', (req, res) => {
    res.clearCookie(COOKIE);
    res.status(204).end();
  });

  // Everything below needs a signed-in user.
  api.use(async (req, res, next) => {
    const id = readSession(req.headers.cookie, secret);
    req.user = id && (await User.findById(id));
    if (!req.user) return fail(res, 401, 'Please sign in.');
    req.userId = id;
    next();
  });

  api.get('/me', (req, res) => res.json(publicUser(req.user)));

  api.get('/users', async (req, res) => {
    const users = await User.find({ _id: { $ne: req.userId } }).sort('displayName').limit(200);
    res.json(users.map(publicUser));
  });

  api.get('/conversations', async (req, res) => {
    const list = await load(Conversation.find({ members: req.userId }));
    const out = await Promise.all(list.map((c) => publicConversation(c, req.userId)));
    res.json(out.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)));
  });

  api.post('/conversations', async (req, res) => {
    const { memberIds, name } = req.body ?? {};
    if (!Array.isArray(memberIds) || !memberIds.every(isId)) return fail(res, 400, 'Choose who to chat with.');
    const others = [...new Set(memberIds)].filter((id) => id !== req.userId);
    if (!others.length || others.length > 49) return fail(res, 400, 'Choose between 1 and 49 people.');
    if ((await User.countDocuments({ _id: { $in: others } })) !== others.length)
      return fail(res, 400, 'One of those people no longer exists.');
    const members = [req.userId, ...others];

    let id;
    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 50)
        return fail(res, 400, 'Enter a group name of up to 50 characters.');
      ({ _id: id } = await Conversation.create({ name: name.trim(), isGroup: true, members }));
      for (const m of others) io.to(`user:${m}`).emit('conversation:new');
    } else {
      if (others.length !== 1) return fail(res, 400, 'Groups need a name.');
      const dmKey = [...members].sort().join(':');
      try {
        await Conversation.updateOne({ dmKey }, { $setOnInsert: { members } }, { upsert: true });
      } catch (err) {
        if (err.code !== 11000) throw err; // both people opened the chat at once
      }
      ({ _id: id } = await Conversation.findOne({ dmKey }));
    }
    res.status(201).json(await publicConversation(await load(Conversation.findById(id)), req.userId));
  });

  api.get('/conversations/:id/messages', async (req, res) => {
    const { before } = req.query;
    if (!isId(req.params.id) || (before !== undefined && !isId(before))) return fail(res, 400, 'Invalid request.');
    if (!(await Conversation.exists({ _id: req.params.id, members: req.userId })))
      return fail(res, 404, 'Conversation not found.');
    const found = await Message.find({ conversation: req.params.id, ...(before && { _id: { $lt: before } }) })
      .sort({ _id: -1 }).limit(PAGE + 1);
    res.json({ messages: found.slice(0, PAGE).reverse().map(publicMessage), hasMore: found.length > PAGE });
  });

  api.use((req, res) => fail(res, 404, 'Not found.'));
  return api;
}
