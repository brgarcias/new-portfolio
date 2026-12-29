// What goes in every invoice: the company, the client and the hourly rate.
// It lives in INVOICE_DATA, an environment variable on Netlify, because the
// repository and the files in public/ are not the place for it. The panel's
// GitHub token says who is asking, and only Bruno's account gets an answer.
export const dynamic = 'force-dynamic';

// The GitHub account of brgarcias. The id stays the same if the login changes.
const owner = 56596868;

const answer = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });

export async function GET(request: Request) {
  const token = /^Bearer (\S+)$/.exec(
    request.headers.get('authorization') ?? '',
  )?.[1];
  if (!token) return answer({ error: 'login' }, 401);

  let user: Response;
  try {
    user = await fetch('https://api.github.com/user', {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return answer({ error: 'github' }, 502);
  }
  if (user.status === 401) return answer({ error: 'login' }, 401);
  if (!user.ok) return answer({ error: 'github' }, 502);
  const { id } = (await user.json()) as { id?: number };
  if (id !== owner) return answer({ error: 'account' }, 403);

  try {
    return answer(JSON.parse(process.env.INVOICE_DATA ?? ''));
  } catch {
    return answer({ error: 'missing' }, 503);
  }
}
