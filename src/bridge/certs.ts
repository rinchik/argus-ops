import { createHash, generateKeyPairSync, sign } from 'node:crypto';

/**
 * Minimal X.509 v3 self-signed certificate generation (task 03.3).
 * Pure DER encoding over Node built-ins; used to mint synthetic
 * test identities in temporary files and to support bridge
 * enrollment fixtures. No external CA tooling is required.
 * These certificates are for local bridge identity tests only —
 * production identities come from the operator's PKI (phase 9).
 */

function derLength(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length]);
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

const seq = (...parts: Buffer[]): Buffer => tlv(0x30, Buffer.concat(parts));
const integer = (value: Buffer): Buffer => tlv(0x02, value);
const octetString = (value: Buffer): Buffer => tlv(0x04, value);
const bitString = (value: Buffer): Buffer => tlv(0x03, Buffer.concat([Buffer.from([0]), value]));
const utf8String = (value: string): Buffer => tlv(0x0c, Buffer.from(value, 'utf8'));
const utcTime = (date: Date): Buffer => {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return tlv(
    0x17,
    Buffer.from(
      `${pad(date.getUTCFullYear() % 100)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`,
      'ascii',
    ),
  );
};

function oid(arcs: number[]): Buffer {
  const first = arcs[0]! * 40 + arcs[1]!;
  const bytes: number[] = [first];
  for (const arc of arcs.slice(2)) {
    const encoded: number[] = [arc & 0x7f];
    let remaining = arc >> 7;
    while (remaining > 0) {
      encoded.unshift((remaining & 0x7f) | 0x80);
      remaining >>= 7;
    }
    bytes.push(...encoded);
  }
  return tlv(0x06, Buffer.from(bytes));
}

function algorithmIdentifier(oidArcs: number[]): Buffer {
  return seq(oid(oidArcs));
}

function name(commonName: string): Buffer {
  const atv = seq(oid([2, 5, 4, 3]), utf8String(commonName));
  return seq(tlv(0x31, atv));
}

function extension(oidArcs: number[], critical: boolean, value: Buffer): Buffer {
  const parts: Buffer[] = [oid(oidArcs)];
  if (critical) parts.push(tlv(0x01, Buffer.from([0xff])));
  parts.push(octetString(value));
  return seq(...parts);
}

export interface GeneratedIdentity {
  readonly certPem: string;
  readonly keyPem: string;
  readonly fingerprint: string;
}

/** SHA-256 fingerprint of a DER certificate, hex, colon-free. */
export function fingerprintOfDer(der: Buffer): string {
  return createHash('sha256').update(der).digest('hex');
}

export function generateSelfSignedIdentity(
  commonName: string,
  opts: { validityDays?: number } = {},
): GeneratedIdentity {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const publicKeyInfo = Buffer.from(publicKey.export({ type: 'spki', format: 'der' }) as Buffer);
  const now = new Date();
  const notAfter = new Date(now.getTime() + (opts.validityDays ?? 365) * 86_400_000);
  const signatureAlgorithm = algorithmIdentifier([1, 2, 840, 10045, 4, 3, 2]);
  const tbs = seq(
    tlv(0xa0, integer(Buffer.from([2]))), // version v3
    integer(Buffer.from([1])),
    signatureAlgorithm,
    name(commonName),
    seq(utcTime(now), utcTime(notAfter)),
    name(commonName),
    publicKeyInfo,
    tlv(
      0xa3,
      seq(
        extension([2, 5, 29, 19], true, seq(tlv(0x01, Buffer.from([0xff])))), // basicConstraints CA:TRUE
        // SubjectAltName: DNS:localhost + IP:127.0.0.1 (synthetic
        // loopback identities only; production certs are issued
        // with real service names by the operator).
        extension(
          [2, 5, 29, 17],
          false,
          seq(tlv(0x82, Buffer.from('localhost', 'utf8')), tlv(0x87, Buffer.from([127, 0, 0, 1]))),
        ),
        extension(
          [2, 5, 29, 14],
          false,
          octetString(
            createHash('sha1')
              .update(Buffer.from(publicKey.export({ type: 'spki', format: 'der' }) as Buffer))
              .digest(),
          ),
        ),
      ),
    ),
  );
  const signature = sign('sha256', tbs, privateKey);
  const certDer = seq(tbs, signatureAlgorithm, bitString(signature));
  const pem = `-----BEGIN CERTIFICATE-----\n${certDer
    .toString('base64')
    .replace(/.{1,64}/g, '$&\n')
    .trim()}\n-----END CERTIFICATE-----\n`;
  return {
    certPem: pem,
    keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    fingerprint: fingerprintOfDer(certDer),
  };
}
