import { generateKeyPairSync, sign } from 'node:crypto';
import { JwtVerifier } from '../src/auth/jwt-verifier';

function encode(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

// Only the signing authority is a fixture. Passport and the verifier must
// agree on the production identity shape used by guards and the audit log.
export function verifiedSession(subject: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const issuer = 'https://issuer.example.test';
  const audience = 'authenticated';
  const verifier = new JwtVerifier(
    { mode: 'asymmetric', issuer, audience, asymmetricAlgorithms: ['ES256'] },
    {
      resolve: () =>
        Promise.resolve(
          publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        ),
    },
  );

  function authorization(role: string) {
    const header = encode({ alg: 'ES256', kid: 'fixture' });
    const claims = encode({
      sub: subject,
      iss: issuer,
      aud: audience,
      exp: Math.floor(Date.now() / 1000) + 300,
      user_role: role,
    });
    const input = `${header}.${claims}`;
    const signature = sign('sha256', Buffer.from(input), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    return `Bearer ${input}.${signature.toString('base64url')}`;
  }

  return { verifier, authorization };
}
