'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 3000 + Math.floor(Math.random() * 30000) + 1000;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atf-'));
let server;

test.before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, '../src/server.js')], {
    env: { ...process.env, PORT, DATA_DIR: dataDir, NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'inherit']
  });
  await new Promise((resolve, reject) => { server.stdout.once('data', resolve); server.once('exit', reject); });
});
test.after(() => { server.kill(); });

async function account(username) {
  let cookie = '';
  const call = async (url, method = 'GET', body) => {
    const response = await fetch(BASE + url, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    cookie = response.headers.get('set-cookie')?.split(';')[0] || cookie;
    return { status: response.status, ...(await response.json().catch(() => ({}))) };
  };
  if (username) assert.equal((await call('/api/auth/signup', 'POST', { username, password: 'password123' })).status, 201);
  return call;
}

test('lists, items and sharing respect ownership', async () => {
  const ada = await account('ada'), bob = await account('bob'), guest = await account();
  assert.equal((await guest('/api/lists')).status, 401);
  const list = (await ada('/api/lists', 'POST', { name: 'Groceries' })).data;
  const url = `/api/lists/${list.id}`;
  const rice = (await ada(`${url}/items`, 'POST', { text: 'Rice', dueDate: '2026-01-31' })).data;
  const beans = (await ada(`${url}/items`, 'POST', { text: 'Beans' })).data;
  assert.equal((await ada(`${url}/items`, 'POST', { text: 'Bad', dueDate: '2026-02-31' })).status, 400);

  for (const [route, method, body] of [
    [`${url}/items`, 'GET'], [`${url}/items`, 'POST', { text: 'x' }], [`${url}/items/${rice.id}`, 'PATCH', { done: true }],
    [`${url}/items/${rice.id}`, 'DELETE'], [`${url}/order`, 'PUT', { ids: [beans.id, rice.id] }],
    [`${url}/clear-completed`, 'POST'], [url, 'PATCH', { name: 'x' }], [url, 'DELETE'], [`${url}/shares`, 'POST', { identifier: 'bob' }]
  ]) assert.equal((await bob(route, method, body)).status, 404, `${method} ${route}`);

  assert.equal((await ada(`${url}/order`, 'PUT', { ids: [beans.id, rice.id] })).status, 200);
  assert.deepEqual((await ada(`${url}/items`)).data.map(item => item.text), ['Beans', 'Rice']);

  assert.equal((await ada(`${url}/shares`, 'POST', { identifier: 'bob' })).status, 201);
  assert.equal((await bob(`${url}/items/${rice.id}`, 'PATCH', { done: true })).status, 200);
  assert.equal((await bob(url, 'DELETE')).status, 403);
  assert.equal((await bob(`${url}/shares`)).status, 403);
  assert.equal((await bob(`${url}/clear-completed`, 'POST')).removed, 1);
  assert.equal((await bob(`${url}/shares/me`, 'DELETE')).status, 200);
  assert.equal((await bob(`${url}/items`)).status, 404);
  assert.deepEqual((await ada(`${url}/items`)).data.map(item => item.text), ['Beans']);
});

test('tasks load and stay private', async () => {
  const cat = await account('cat'), dan = await account('dan');
  assert.equal((await cat('/api/tasks', 'POST', { title: 'Pay rent' })).status, 201);
  assert.equal((await cat('/api/tasks')).data.length, 1);
  assert.equal((await dan('/api/tasks')).data.length, 0);
});
