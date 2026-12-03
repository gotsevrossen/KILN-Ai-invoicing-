import { assertEquals } from 'jsr:@std/assert@1.0.13';

import { personId } from './person.ts';

const token = (payload: unknown) => {
  const body = btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `Bearer header.${body}.signature`;
};
const id = '0b6e2f1a-9c3d-4e5f-8a7b-1c2d3e4f5a6b';

Deno.test('reads the person from a sign-in token', () => {
  assertEquals(personId(token({ sub: id, role: 'authenticated' })), id);
});

Deno.test('anything else gives no person', () => {
  assertEquals(personId(token({ role: 'anon' })), null);
  assertEquals(personId(token({ sub: 'not-a-uuid' })), null);
  assertEquals(personId('Bearer nonsense'), null);
  assertEquals(personId(''), null);
});
