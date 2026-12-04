/**
 * The lock on the API when PHANTOM_PASSWORD is set: scripts send the password as a bearer
 * token, the page logs in once and gets a session cookie. Without a password everything is
 * open except the commands that make AndroidAPS deliver insulin (see aaps.ts).
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';

const COOKIE = 'phantom_session';
/** Routes that answer without the password. */
const OPEN = new Set(['/api/health', '/api/login', '/api/logout', '/api/auth']);

function same(a: string, b: string): boolean {
  // Hash first so the comparison takes the same time whatever the lengths.
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}

function sessionToken(password: string): string {
  return createHmac('sha256', password).update('phantom-session-v1').digest('hex');
}

function cookie(req: FastifyRequest, name: string): string | undefined {
  const header = req.headers.cookie;
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

export function isAuthorized(req: FastifyRequest, password: string | undefined): boolean {
  if (password === undefined) return true;
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ') === true && same(auth.slice(7), password)) return true;
  const c = cookie(req, COOKIE);
  return c !== undefined && same(c, sessionToken(password));
}

export function registerAuth(app: FastifyInstance, password: string | undefined): void {
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0] ?? '';
    if (!path.startsWith('/api/') || OPEN.has(path)) return;
    if (!isAuthorized(req, password)) {
      await reply.code(401).send({ error: 'Phantom needs its password (PHANTOM_PASSWORD)' });
    }
  });

  app.get('/api/auth', (req) => ({
    required: password !== undefined,
    ok: isAuthorized(req, password),
  }));

  app.post<{ Body: { password?: unknown } | undefined }>('/api/login', async (req, reply) => {
    if (password === undefined) return { ok: true };
    const given = req.body?.password;
    if (typeof given !== 'string' || !same(given, password)) {
      return reply.code(401).send({ error: 'wrong password' });
    }
    void reply.header(
      'set-cookie',
      `${COOKIE}=${sessionToken(password)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`,
    );
    return { ok: true };
  });

  app.post('/api/logout', async (_req, reply) => {
    void reply.header('set-cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    return { ok: true };
  });
}
