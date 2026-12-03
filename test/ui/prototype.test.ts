import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoReply } from '../../web/src/demo.js';
import { appendReply, loadChats, saveChats, STORAGE_KEY } from '../../web/src/store.js';
import type { ChatMessage, Conversation } from '../../web/src/types.js';

const answer = (text: string, history: ChatMessage[] = []): ChatMessage => ({ id: 'reply', role: 'assistant', ...createDemoReply(text, history) });
test('IDX-UI-001 search and contextual cheaper/detail follow-ups use the latest results', () => {
  const first = answer('Find homes in Pasadena under $1M');
  assert.equal(first.homes?.length, 3);
  const cheaper = answer('cheaper', [first]);
  assert.deepEqual(cheaper.homes?.map(h => h.askingPrice), [849000, 765000]);
  assert.match(answer('Tell me about #2', [first, cheaper]).text, /light-filled townhouse/);
  assert.match(answer('Tell me about #9', [first]).text, /don’t have that home/);
  const cheapest = answer('cheaper', [first, cheaper]);
  assert.deepEqual(cheapest.homes?.map(h => h.askingPrice), [765000]);
  assert.equal(answer('cheaper', [cheapest]).homes?.length, 0);
});
test('IDX-UI-002 market, glossary, and unsupported questions identify sample limits', () => {
  const market = answer('How is the market in Pasadena?');
  assert.match(market.text, /invented/);
  assert.equal(market.sources?.[0]?.kind, 'sales');
  assert.match(market.sources![0]!.priceType, /not asking/);
  const term = answer('What does DOM mean?');
  assert.match(term.text, /rules vary by MLS/);
  assert.ok(term.sources?.[0]?.freshness);
  assert.match(answer('Plan a trip to Paris').text, /isn’t connected/);
  assert.equal(answer('Plan a trip to Paris').suggestions?.length, 3);
  assert.match(answer('cheaper').text, /start with a sample search/);
});
test('IDX-UI-003 saved conversations round-trip and corrupt or blocked storage recovers', () => {
  const values = new Map<string,string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const chats: Conversation[] = [{ id: 'a', title: 'Home search', updatedAt: 1, messages: [answer('Find homes in Pasadena under $1M')] }];
  assert.equal(saveChats(storage, chats), undefined);
  assert.deepEqual(loadChats(storage).chats, chats);
  storage.setItem(STORAGE_KEY, '{invalid');
  assert.ok(loadChats(storage).warning);
  storage.setItem(STORAGE_KEY, JSON.stringify([{ ...chats[0], messages: [{ id: 'x', role: 'assistant', text: 'hello', sources: [{}] }] }]));
  assert.ok(loadChats(storage).warning);
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.ok(loadChats(blocked).warning);
  assert.ok(saveChats(blocked, chats));
});
test('IDX-UI-004 pending replies remain in their origin and do not resurrect deleted chats', () => {
  const chats: Conversation[] = ['a', 'b'].map(id => ({ id, title: id, updatedAt: 1, messages: [] }));
  const reply = answer('What does DOM mean?');
  const next = appendReply(chats, 'a', reply);
  assert.equal(next[0]?.messages.length, 1);
  assert.equal(next[1]?.messages.length, 0);
  assert.equal(chats[0]?.messages.length, 0);
  assert.deepEqual(appendReply(chats.filter(c => c.id !== 'a'), 'a', reply), [chats[1]]);
  assert.deepEqual(appendReply([], 'a', reply), []);
});

test('IDX-UI-005 D84: the live client sends source "primer" only while Ask the primer is selected', async () => {
  const { createLiveClient } = await import('../../web/src/client.js');
  const bodies: unknown[] = [];
  const fetcher = (async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ text: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  const client = createLiveClient(fetcher);
  await client.reply('what is escrow', [], 'chat-1', { source: 'primer' });
  await client.reply('homes in Irvine', [], 'chat-1');
  assert.deepEqual(bodies, [
    { conversationId: 'chat-1', message: 'what is escrow', source: 'primer' },
    { conversationId: 'chat-1', message: 'homes in Irvine' },
  ]);
});


test('IDX-UI-032 live gallery metadata is validated and survives saved-chat round trips', async () => {
  const { createLiveClient } = await import('../../web/src/client.js');
  const photo = { url: 'https://photos.example/a.jpg', alt: 'Home', count: 2, title: 'Sample home', urls: ['https://photos.example/a.jpg', 'https://photos.example/b.jpg', 'javascript:alert(1)'] };
  const client = createLiveClient((async () => new Response(JSON.stringify({ text: 'Home details', photo }), { status: 200 })) as typeof fetch);
  const reply = await client.reply('#1', [], 'gallery-chat');
  assert.deepEqual(reply.photo?.urls, photo.urls.slice(0, 2));
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const chats = [{ id: 'gallery-chat', title: 'Sample home', updatedAt: 1, messages: [{ ...reply, id: 'reply', role: 'assistant' as const }] }];
  saveChats(storage, chats);
  assert.deepEqual(loadChats(storage).chats[0]?.messages[0]?.photo, reply.photo);
});


test('IDX-UI-038 full listing descriptions reach the live client and survive browser-history storage', async () => {
  const { createLiveClient } = await import('../../web/src/client.js');
  const description = { preview: 'A short preview...', full: 'A short preview followed by the complete original description.' };
  const client = createLiveClient((async () => new Response(JSON.stringify({ text: 'Listing facts', description, after: 'Source: MLS listing feed.' }), { status: 200 })) as typeof fetch);
  const reply = await client.reply('#1', [], 'description-chat');
  assert.deepEqual(reply.description, description);
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  saveChats(storage, [{ id: 'description-chat', title: 'Home', updatedAt: 1, messages: [{ ...reply, id: 'reply', role: 'assistant' }] }]);
  assert.deepEqual(loadChats(storage).chats[0]?.messages[0]?.description, description);
});

test('IDX-UI-054 D162: the live client sends resultAction, attaches pageId to each home, and round-trips resultPage through storage', async () => {
  const { createLiveClient } = await import('../../web/src/client.js');
  const pageId = '11111111-1111-4111-8111-111111111101';
  const sent: unknown[] = [];
  const client = createLiveClient((async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({
        text: 'Homes',
        resultPage: { id: pageId, type: 'Condominium', more: true },
        homes: [{ id: '7', position: 1, address: '7 Sample Ave', city: 'Irvine', price: 750_000, priceKind: 'asking', beds: 2, baths: 2, sqft: 1_100 }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch);
  const reply = await client.reply('Filter by property type', [], 'chat-inline', { resultAction: { page: pageId, kind: 'filter', type: 'Condominium' } });
  assert.deepEqual(sent, [{ conversationId: 'chat-inline', message: 'Filter by property type', resultAction: { page: pageId, kind: 'filter', type: 'Condominium' } }]);
  assert.deepEqual(reply.resultPage, { id: pageId, type: 'Condominium', more: true });
  assert.equal(reply.homes?.[0]?.pageId, pageId);
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  saveChats(storage, [{ id: 'chat-inline', title: 'Inline', updatedAt: 1, messages: [{ ...reply, id: 'r1', role: 'assistant' }] }]);
  const reloaded = loadChats(storage).chats[0]?.messages[0];
  assert.deepEqual(reloaded?.resultPage, reply.resultPage);
  assert.equal(reloaded?.homes?.[0]?.pageId, pageId);
});
