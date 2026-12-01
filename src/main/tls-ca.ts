import { getCACertificates } from 'node:tls';

/** Combines Node default CAs (including NODE_EXTRA_CA_CERTS) with OS trusted root CAs (e.g. Windows store). */
export function trustedCaCertificates(): string[] {
  return [...new Set([...getCACertificates('default'), ...getCACertificates('system')])];
}
