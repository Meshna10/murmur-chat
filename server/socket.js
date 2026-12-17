import mongoose from 'mongoose';
import { User, Conversation, Message } from './models.js';
import { publicMessage } from './routes.js';
import { readSession } from './auth.js';

const isId = (v) => typeof v === 'string' && mongoose.isObjectIdOrHexString(v);

export function setupSockets(io, secret) {
  const online = new Map(); // userId -> number of open tabs

  io.use(async (socket, next) => {
    try {
      const id = readSession(socket.handshake.headers.cookie, secret);
      if (!id || !(await User.exists({ _id: id }))) return next(new Error('unauthorized'));
      socket.data.userId = id;
      next();
    } catch (err) {
      next(err);
    }
  });

  io.on('connection', (socket) => {
    const { userId } = socket.data;
    socket.join(`user:${userId}`);
    online.set(userId, (online.get(userId) ?? 0) + 1);
    if (online.get(userId) === 1) socket.broadcast.emit('presence', { userId, online: true });
    socket.emit('presence:list', [...online.keys()]);

    socket.on('disconnect', () => {
      const left = online.get(userId) - 1;
      if (left > 0) return online.set(userId, left);
      online.delete(userId);
      io.emit('presence', { userId, online: false });
    });

    // Run a handler only for members of the conversation, and always answer.
    const on = (event, handler) => socket.on(event, async (data, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const conversation = isId(data?.conversationId)
          && (await Conversation.findOne({ _id: data.conversationId, members: userId }));
        if (!conversation) return reply({ error: 'Conversation not found.' });
        reply(await handler(conversation, data));
      } catch (err) {
        console.error(`${event} failed:`, err);
        reply({ error: 'Something went wrong. Try again.' });
      }
    });
    const rooms = (c) => c.members.map((m) => `user:${m}`);

    on('message:send', async (c, { text, clientId }) => {
      const body = typeof text === 'string' ? text.trim() : '';
      if (!body) return { error: 'Message is empty.' };
      if (body.length > 4000) return { error: 'Message is longer than 4,000 characters.' };
      if (typeof clientId !== 'string' || !clientId || clientId.length > 64) return { error: 'Invalid message.' };

      let message;
      try {
        message = await Message.create({ conversation: c._id, sender: userId, text: body, clientId });
      } catch (err) {
        if (err.code !== 11000) throw err;
        // A retry of a message that was already saved.
        message = await Message.findOne({ sender: userId, clientId });
        return { message: publicMessage(message) };
      }
      await Conversation.updateOne({ _id: c._id }, { $max: { lastMessage: message._id } });
      const payload = publicMessage(message);
      io.to(rooms(c)).emit('message:new', payload);
      return { message: payload };
    });

    on('read', async (c, { messageId }) => {
      if (!isId(messageId) || !(await Message.exists({ _id: messageId, conversation: c._id })))
        return { error: 'Invalid message.' };
      const id = new mongoose.Types.ObjectId(messageId);
      await Conversation.updateOne({ _id: c._id }, { $max: { [`reads.${userId}`]: id } });
      return { ok: true };
    });

    on('typing', async (c, { typing }) => {
      socket.to(rooms(c)).except(`user:${userId}`)
        .emit('typing', { conversationId: String(c._id), userId, typing: Boolean(typing) });
      return { ok: true };
    });
  });
}
