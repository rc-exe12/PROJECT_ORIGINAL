import { describe, expect, it } from 'vitest';
import { parseDatabaseUrl } from '../src/store/mysql-connection';

describe('database address', () => {
  it('accepts a loopback address and reads the database name', () => {
    expect(parseDatabaseUrl('mysql://original_app:secret@127.0.0.1:3307/original')).toEqual({
      host: '127.0.0.1',
      port: 3307,
      user: 'original_app',
      password: 'secret',
      database: 'original',
    });
    expect(parseDatabaseUrl('mysql://u:p@localhost/original').port).toBe(3306);
  });

  it('refuses any address that is not on this computer', () => {
    expect(() => parseDatabaseUrl('mysql://u:p@192.168.1.20:3306/original')).toThrow(/this computer/);
    expect(() => parseDatabaseUrl('mysql://u:p@db.example.com:3306/original')).toThrow(/this computer/);
  });

  it('refuses other protocols and a missing database name', () => {
    expect(() => parseDatabaseUrl('postgres://u:p@127.0.0.1:5432/original')).toThrow(/mysql:\/\//);
    expect(() => parseDatabaseUrl('mysql://u:p@127.0.0.1:3306/')).toThrow(/name a database/);
  });

  it('decodes percent-encoded passwords', () => {
    expect(parseDatabaseUrl('mysql://u:p%40ss%2Fword@127.0.0.1/original').password).toBe('p@ss/word');
  });
});
