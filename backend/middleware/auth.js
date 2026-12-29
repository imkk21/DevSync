import { supabaseAdmin } from '../config/supabase.js';

// Checked tokens are remembered for a minute (never past their own expiry), so a page that makes
// ten requests doesn't ask Supabase ten times. A signed-out token may work for up to a minute more.
const REMEMBER = 60_000;
const seen = new Map(); // token -> { user, until }

const expiry = (token) => {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).exp * 1000 || 0;
  } catch {
    return 0; // not a JWT: don't remember it
  }
};

setInterval(() => {
  const now = Date.now();
  for (const [token, { until }] of seen) if (until <= now) seen.delete(token);
}, REMEMBER).unref();

export default async function authMiddleware(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Missing or invalid authorization header' });
    }

    const token = authHeader.split(' ')[1];
    let user = seen.get(token)?.until > Date.now() ? seen.get(token).user : null;

    if (!user) {
      const { data, error } = await supabaseAdmin.auth.getUser(token);
      user = data?.user;
      if (error || !user) {
        return res.status(401).json({ message: 'Invalid or expired token' });
      }
      const until = Math.min(Date.now() + REMEMBER, expiry(token));
      if (until > Date.now()) seen.set(token, { user, until });
    }

    req.user = user;
    req.token = token;
    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    res.status(500).json({ message: 'Authentication error' });
  }
}
