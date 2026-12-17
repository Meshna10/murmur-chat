import mongoose from 'mongoose';
const { Schema, model } = mongoose;
const ref = (name) => ({ type: Schema.Types.ObjectId, ref: name, required: true });

export const User = model('User', new Schema({
  username: { type: String, required: true, unique: true, lowercase: true },
  displayName: { type: String, required: true },
  passwordHash: { type: String, required: true, select: false },
}, { timestamps: true }));

const conversationSchema = new Schema({
  name: String, // groups only
  isGroup: { type: Boolean, default: false },
  members: [ref('User')],
  dmKey: String, // sorted pair of user ids, so two people share exactly one DM
  lastMessage: { type: Schema.Types.ObjectId, ref: 'Message' },
  reads: { type: Map, of: Schema.Types.ObjectId, default: {} }, // userId -> last message read
}, { timestamps: true });
conversationSchema.index({ dmKey: 1 }, { unique: true, partialFilterExpression: { dmKey: { $type: 'string' } } });
conversationSchema.index({ members: 1 });
export const Conversation = model('Conversation', conversationSchema);

const messageSchema = new Schema({
  conversation: ref('Conversation'),
  sender: ref('User'),
  text: { type: String, required: true },
  clientId: { type: String, required: true }, // makes retries safe
}, { timestamps: true });
messageSchema.index({ conversation: 1, _id: -1 });
messageSchema.index({ sender: 1, clientId: 1 }, { unique: true });
export const Message = model('Message', messageSchema);
