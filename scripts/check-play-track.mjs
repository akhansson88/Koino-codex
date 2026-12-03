import crypto from 'node:crypto';
import fs from 'node:fs';

const pkg = 'com.akhansson.koinomvp';
const keyPath = new URL('../.eas-submit/google-play-service-account.json', import.meta.url);
const key = JSON.parse(fs.readFileSync(keyPath, 'utf8'));

const b64url = (input) =>
  Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const now = Math.floor(Date.now() / 1000);
const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
const claim = b64url(
  JSON.stringify({
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }),
);
const signature = crypto.createSign('RSA-SHA256').update(`${header}.${claim}`).sign(key.private_key);
const assertion = `${header}.${claim}.${b64url(signature)}`;

const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  }),
});
const token = await tokenRes.json();
if (!token.access_token) {
  console.error(token);
  process.exit(1);
}

const auth = { authorization: `Bearer ${token.access_token}` };
const api = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkg}`;

const editRes = await fetch(`${api}/edits`, { method: 'POST', headers: auth });
const edit = await editRes.json();
if (!edit.id) {
  console.error(edit);
  process.exit(1);
}

const tracksRes = await fetch(`${api}/edits/${edit.id}/tracks`, { headers: auth });
const tracks = await tracksRes.json();
await fetch(`${api}/edits/${edit.id}`, { method: 'DELETE', headers: auth });

for (const track of tracks.tracks ?? []) {
  if (track.track === 'internal') {
    for (const release of track.releases ?? []) {
      console.log(
        JSON.stringify({
          track: track.track,
          status: release.status,
          versionCodes: release.versionCodes,
          name: release.name,
          userFraction: release.userFraction,
        }),
      );
    }
  }
}
