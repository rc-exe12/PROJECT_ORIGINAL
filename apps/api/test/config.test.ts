import { makeConfig } from '../src/config';

describe('configuration guards', () => {
  it('refuses to bind to a non-loopback address', () => {
    expect(() => makeConfig({ host: '0.0.0.0' })).toThrow(/loopback/);
    expect(() => makeConfig({ host: '192.168.1.20' })).toThrow(/loopback/);
  });

  it('refuses an app origin that carries a path', () => {
    expect(() => makeConfig({ appOrigin: 'http://localhost:3000/app' })).toThrow(/without a path/);
  });

  it('refuses a non-http origin', () => {
    expect(() => makeConfig({ appOrigin: 'ftp://localhost:3000' })).toThrow(/http or https/);
  });

  it('builds a Host allowlist that excludes unknown names (DNS-rebinding defence)', () => {
    const c = makeConfig({ port: 4000, appOrigin: 'https://localhost:8443' });
    expect(c.allowedHosts).toEqual(expect.arrayContaining(['localhost:8443', 'localhost:4000', '127.0.0.1:4000']));
    expect(c.allowedHosts).not.toContain('evil.example');
  });
});
