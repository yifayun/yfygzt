import { describe, expect, it } from 'vitest';
import { parseHosts, parseKnownHosts, parseSshConfig } from '../src/server/ssh-suggestions';

describe('ssh suggestions', () => {
  it('parses hosts entries and skips comments and loopback', () => {
    const entries = parseHosts(`
# comment
127.0.0.1 localhost
::1 localhost
10.0.0.12 builder.internal builder
10.0.0.13 db.internal # inline comment
`);
    expect(entries).toEqual([
      { name: 'builder.internal', address: '10.0.0.12' },
      { name: 'builder', address: '10.0.0.12' },
      { name: 'db.internal', address: '10.0.0.13' },
    ]);
  });

  it('parses plain and bracketed known_hosts entries, skipping hashes', () => {
    const entries = parseKnownHosts(`
|1|abcdef|xyz ssh-ed25519 AAAA
10.0.0.5 ssh-ed25519 AAAA
[example.com]:2222,alias.example.com ssh-ed25519 AAAA
`);
    expect(entries).toEqual([
      { host: '10.0.0.5', port: 22 },
      { host: 'example.com', port: 2222 },
      { host: 'alias.example.com', port: 22 },
    ]);
  });

  it('parses ~/.ssh/config blocks with hostname, user, port and key', () => {
    const entries = parseSshConfig(
      `
Host prod
  HostName 10.0.0.20
  User root
  Port 2222
  IdentityFile ~/.ssh/id_ed25519

Host *.internal
  User nobody

Host staging alias
  HostName staging.example.com
  IdentityFile C:/keys/id_rsa
`,
      'C:\\Users\\me',
    );
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ alias: 'prod', hostname: '10.0.0.20', user: 'root', port: 2222 });
    expect(entries[0]!.identityFile).toContain('id_ed25519');
    expect(entries[1]).toMatchObject({ alias: 'staging', hostname: 'staging.example.com' });
    expect(entries[1]!.identityFile).toBe('C:/keys/id_rsa');
  });
});
