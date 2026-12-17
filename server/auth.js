import jwt from 'jsonwebtoken';

export const COOKIE = 'murmur_token';
const WEEK = 7 * 24 * 60 * 60;

export function setSession(res, userId, secret) {
  res.cookie(COOKIE, jwt.sign({ sub: String(userId) }, secret, { expiresIn: WEEK }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    maxAge: WEEK * 1000,
  });
}

// Returns the user id from a Cookie header, or null.
export function readSession(cookieHeader = '', secret) {
  const pair = cookieHeader.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
  if (!pair) return null;
  try {
    return jwt.verify(pair.slice(COOKIE.length + 1), secret, { algorithms: ['HS256'] }).sub;
  } catch {
    return null;
  }
}
