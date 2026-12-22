import { createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const mailbox = 'thaiphoonpaloalto@gmail.com';
const scope = 'https://www.googleapis.com/auth/gmail.readonly';
const callbackPath = '/oauth/gmail/callback';

async function authorize(filename) {
  if (!filename) throw new Error('Usage: node scripts/authorize-square-gmail.mjs /path/to/google-desktop-client.json');
  const { installed: client } = JSON.parse(await readFile(filename, 'utf8'));
  if (!client?.client_id || !client.client_secret) throw new Error('Use the downloaded JSON for a Google Desktop app OAuth client.');

  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const redirectUri = `http://127.0.0.1:${server.address().port}${callbackPath}`;
  const consent = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  consent.search = new URLSearchParams({
    client_id: client.client_id, redirect_uri: redirectUri, response_type: 'code', scope,
    state, code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent', login_hint: mailbox,
  }).toString();

  const timeout = AbortSignal.timeout(300_000);
  try {
    const { code, response } = await new Promise((resolve, reject) => {
      timeout.addEventListener('abort', () => reject(new Error('Google authorization timed out.')), { once: true });
      let handled = false;
      server.on('request', (request, response) => {
        const callback = new URL(request.url ?? '/', redirectUri);
        if (handled || callback.pathname !== callbackPath || callback.searchParams.get('state') !== state) {
          response.writeHead(404).end();
          return;
        }
        handled = true;
        const code = callback.searchParams.get('code');
        if (!code) {
          response.writeHead(400).end('Google authorization was not completed.');
          reject(new Error('Google authorization was not completed.'));
          return;
        }
        resolve({ code, response });
      });
      console.log(`Open this URL on this Mac and sign in as ${mailbox}:\n${consent.href}`);
    });

    try {
      const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', signal: AbortSignal.timeout(15000),
        body: new URLSearchParams({
          client_id: client.client_id, client_secret: client.client_secret,
          code, code_verifier: verifier, redirect_uri: redirectUri, grant_type: 'authorization_code',
        }),
      });
      if (!tokenResponse.ok) throw new Error('Google did not accept the authorization code.');
      const { access_token, refresh_token } = await tokenResponse.json();
      if (!access_token || !refresh_token) throw new Error('Google did not grant offline Gmail access.');
      const headers = { Authorization: `Bearer ${access_token}` };
      const profile = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers, signal: AbortSignal.timeout(15000) });
      if (!profile.ok || (await profile.json()).emailAddress?.toLowerCase() !== mailbox) throw new Error('Google authorized a different mailbox, or Gmail API access is disabled.');

      const search = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
      search.search = new URLSearchParams({ q: 'from:noreply@messaging.squareup.com subject:"Square Sales Report"', maxResults: '5' }).toString();
      const reports = await fetch(search, { headers, signal: AbortSignal.timeout(15000) });
      if (!reports.ok) throw new Error('Gmail could not search the Square reports.');
      const count = (await reports.json()).messages?.length || 0;
      const output = {
        clientId: client.client_id, clientSecret: client.client_secret, refreshToken: refresh_token, mailbox,
      };
      await writeFile('.square-gmail.local', JSON.stringify(output) + '\n', { mode: 0o600, flag: 'wx' });
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        .end('Read-only Gmail access verified. You can close this window.');
      console.log(`Gmail verified. Found ${count} matching messages on the first page. Credentials saved in .square-gmail.local.`);
    } catch (error) {
      response.writeHead(400, { 'Cache-Control': 'no-store' }).end('Gmail setup did not complete. See the terminal.');
      throw error;
    }
  } finally {
    server.close();
  }
}

try {
  await authorize(process.argv[2]);
} catch (error) {
  const message = error?.code === 'EEXIST' ? '.square-gmail.local already exists. The existing credentials were preserved.' :
    error?.code === 'ENOENT' ? 'The Google OAuth client JSON could not be found.' :
    error instanceof SyntaxError ? 'The Google OAuth client file was not valid JSON.' :
    error?.message === 'fetch failed' || error?.name === 'TimeoutError' ? 'The Google authorization request could not complete.' :
    error instanceof Error ? error.message : 'Google authorization did not complete.';
  console.error(message);
  process.exitCode = 1;
}
