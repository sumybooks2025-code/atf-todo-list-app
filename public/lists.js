'use strict';
// Uses apiRequest and showToast from app.js.
const listForm = document.getElementById('list-form');
const listInput = document.getElementById('list-name');
const listItems = document.getElementById('list-items');
let lists = [];
let openListId = null;
let items = [];
let people = [];
let filter = 'all';
let loadNumber = 0;

const listUrl = (listId, rest = '') => `/api/lists/${encodeURIComponent(listId)}${rest}`;
const itemUrl = (listId, itemId) => listUrl(listId, `/items${itemId ? `/${encodeURIComponent(itemId)}` : ''}`);
const today = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

async function loadLists() {
  const thisLoad = ++loadNumber;
  const wanted = openListId;
  try {
    const nextLists = (await apiRequest('/api/lists')).data;
    const open = nextLists.find(list => list.id === wanted);
    const nextItems = open ? (await apiRequest(itemUrl(open.id))).data : [];
    const nextPeople = open?.isOwner ? (await apiRequest(listUrl(open.id, '/shares'))).data : [];
    if (thisLoad !== loadNumber) return; // A newer load has replaced this one.
    lists = nextLists; openListId = open ? open.id : null; items = nextItems; people = nextPeople;
    renderLists();
  } catch (error) { showToast(error.message); }
}
// Sends one change, then reloads so the screen matches the server.
async function send(url, method, body, message) {
  let ok = true;
  try {
    await apiRequest(url, { method, body: body && JSON.stringify(body) });
    if (message) showToast(message);
  } catch (error) { ok = false; showToast(error.message); }
  await loadLists();
  return ok;
}

// Small DOM helpers. data-key lets keyboard focus survive a redraw.
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(text, label, key, onClick, className = 'task-action') {
  const node = el('button', className, text);
  node.type = 'button'; node.dataset.key = key;
  node.setAttribute('aria-label', label);
  node.addEventListener('click', onClick);
  return node;
}
function field(type, label, value = '') {
  const node = el('input');
  node.type = type; node.value = value;
  node.setAttribute('aria-label', label);
  if (type === 'text') node.maxLength = 200;
  return node;
}
function form(className, parts, submitText, onSubmit) {
  const node = el('form', className);
  const submit = el('button', 'primary-button', submitText);
  node.append(...parts, submit);
  node.addEventListener('submit', event => { event.preventDefault(); onSubmit(); });
  return node;
}
const focusKey = key => listItems.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();

function renderLists() {
  const focused = listItems.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  // Keep anything half-typed in the add and share boxes.
  const drafts = [...listItems.querySelectorAll('[data-draft]')].map(node => [node.dataset.key, node.value]);
  listItems.replaceChildren(...lists.map(renderList));
  for (const [key, value] of drafts) {
    const node = listItems.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (node) node.value = value;
  }
  if (focused) focusKey(focused);
  document.getElementById('lists-empty').classList.toggle('hidden', lists.length > 0);
}
function renderList(list) {
  const entry = el('li');
  const row = el('div', 'list-row');
  const isOpen = list.id === openListId;
  const name = button(`${isOpen ? '▾' : '▸'} ${list.name}`, `${list.name}, ${list.openCount} open`, `open:${list.id}`, () => {
    openListId = isOpen ? null : list.id; items = []; people = []; filter = 'all';
    loadLists();
  }, 'list-name task-title');
  name.setAttribute('aria-expanded', String(isOpen));
  row.append(name, el('span', 'open-count', `${list.openCount} open`));
  if (list.isOwner) {
    row.append(
      button('Rename', `Rename ${list.name}`, `rename:${list.id}`, () => startRename(row, list)),
      button('Delete', `Delete ${list.name}`, `delete:${list.id}`, () => {
        if (window.confirm(`Delete the list "${list.name}"? Its items will be deleted too. This cannot be undone.`)) send(listUrl(list.id), 'DELETE', null, 'List deleted.');
      }));
  } else {
    row.append(el('span', 'open-count', `Shared by ${list.ownerName}`),
      button('Leave', `Leave ${list.name}`, `leave:${list.id}`, () => {
        if (window.confirm(`Leave "${list.name}"?`)) send(listUrl(list.id, '/shares/me'), 'DELETE', null, 'You left the list.');
      }));
  }
  entry.append(row);
  if (isOpen) entry.append(renderContent(list));
  return entry;
}
function startRename(row, list) {
  const input = field('text', `New name for ${list.name}`, list.name);
  input.maxLength = 60; input.required = true;
  const edit = form('list-edit', [input], 'Save', () => send(listUrl(list.id), 'PATCH', { name: input.value }, 'List renamed.'));
  const cancel = () => { renderLists(); focusKey(`rename:${list.id}`); };
  edit.append(button('Cancel', 'Cancel rename', 'cancel', cancel, 'secondary-button'));
  edit.addEventListener('keydown', event => { if (event.key === 'Escape') cancel(); });
  row.replaceChildren(edit);
  input.select();
}
function renderContent(list) {
  const box = el('div', 'list-content');

  const text = field('text', `New item in ${list.name}`);
  text.required = true; text.placeholder = 'New item'; text.dataset.key = `new:${list.id}`; text.dataset.draft = '';
  const due = field('date', 'Due date for new item (optional)');
  due.dataset.key = `due:${list.id}`; due.dataset.draft = '';
  const add = form('list-edit', [text, due], 'Add item', async () => {
    if (await send(itemUrl(list.id), 'POST', { text: text.value, dueDate: due.value || null })) {
      const next = listItems.querySelector(`[data-key="${CSS.escape(`new:${list.id}`)}"]`);
      const nextDue = listItems.querySelector(`[data-key="${CSS.escape(`due:${list.id}`)}"]`);
      if (next) { next.value = ''; nextDue.value = ''; next.focus(); }
    }
  });

  const tools = el('div', 'list-tools');
  const filters = el('div', 'list-filters');
  filters.setAttribute('role', 'group'); filters.setAttribute('aria-label', 'Filter items');
  for (const [value, label] of [['all', 'All'], ['open', 'Open'], ['done', 'Done']]) {
    const choice = button(label, `Show ${label.toLowerCase()} items`, `filter:${value}`, () => { filter = value; renderLists(); }, 'list-filter');
    choice.setAttribute('aria-pressed', String(filter === value));
    filters.append(choice);
  }
  const doneCount = items.filter(item => item.done).length;
  const clear = button('Clear completed', `Clear ${doneCount} completed items`, 'clear', () => {
    if (window.confirm(`Delete ${doneCount} completed item(s)? This cannot be undone.`)) send(listUrl(list.id, '/clear-completed'), 'POST', null, 'Completed items cleared.');
  }, 'secondary-button');
  clear.disabled = doneCount === 0;
  tools.append(filters, clear);

  const visible = items.filter(item => filter === 'all' || item.done === (filter === 'done'));
  const rows = el('ul', 'list-items');
  rows.append(...visible.map(item => renderItem(list, item)));
  const hint = !items.length ? 'Add your first item above.'
    : !visible.length ? 'No items match this filter.'
    : 'Tick an item when done. Drag, or use the arrows, to reorder.';
  box.append(add, tools, el('p', 'welcome-copy', hint), rows);
  if (list.isOwner) box.append(renderSharing(list));
  return box;
}
// Moves an open item to where another open item is. Done items stay at the bottom.
function moveItem(list, itemId, targetId) {
  const ids = items.map(item => item.id);
  const from = ids.indexOf(itemId), to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return;
  ids.splice(to, 0, ...ids.splice(from, 1));
  send(listUrl(list.id, '/order'), 'PUT', { ids }, 'Order saved.');
}
function renderItem(list, item) {
  const overdue = !item.done && item.dueDate && item.dueDate < today();
  const row = el('li', `list-row${item.done ? ' is-done' : ''}${overdue ? ' is-overdue' : ''}`);
  const check = el('input', 'task-check');
  check.type = 'checkbox'; check.checked = item.done; check.dataset.key = `check:${item.id}`;
  check.setAttribute('aria-label', `Mark ${item.text} ${item.done ? 'not done' : 'done'}`);
  check.addEventListener('change', () => send(itemUrl(list.id, item.id), 'PATCH', { done: check.checked }));
  const main = el('div', 'task-title', item.text);
  if (item.dueDate) {
    const date = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${item.dueDate}T00:00:00`));
    main.append(el('span', 'item-due', `${overdue ? 'Overdue: ' : 'Due '}${date}`));
  }
  row.append(check, main);
  if (!item.done) {
    const open = items.filter(other => !other.done);
    const index = open.findIndex(other => other.id === item.id);
    for (const [symbol, word, step] of [['↑', 'up', -1], ['↓', 'down', 1]]) {
      const target = open[index + step];
      const arrow = button(symbol, `Move ${item.text} ${word}`, `${word}:${item.id}`, () => moveItem(list, item.id, target?.id));
      arrow.setAttribute('aria-disabled', String(!target));
      row.append(arrow);
    }
    row.draggable = true;
    row.addEventListener('dragstart', event => event.dataTransfer.setData('text/plain', item.id));
    row.addEventListener('dragover', event => event.preventDefault());
    row.addEventListener('drop', event => { event.preventDefault(); moveItem(list, event.dataTransfer.getData('text/plain'), item.id); });
  }
  row.append(
    button('Edit', `Edit ${item.text}`, `edit:${item.id}`, () => startItemEdit(row, list, item)),
    button('Delete', `Delete item ${item.text}`, `remove:${item.id}`, () => {
      if (window.confirm(`Delete "${item.text}"?`)) send(itemUrl(list.id, item.id), 'DELETE');
    }));
  return row;
}
function startItemEdit(row, list, item) {
  const text = field('text', `New text for ${item.text}`, item.text);
  text.required = true;
  const due = field('date', `Due date for ${item.text}`, item.dueDate || '');
  const edit = form('list-edit', [text, due], 'Save', () => send(itemUrl(list.id, item.id), 'PATCH', { text: text.value, dueDate: due.value || null }));
  const cancel = () => { renderLists(); focusKey(`edit:${item.id}`); };
  edit.append(button('Cancel', 'Cancel edit', 'cancel', cancel, 'secondary-button'));
  edit.addEventListener('keydown', event => { if (event.key === 'Escape') cancel(); });
  row.draggable = false;
  row.replaceChildren(edit);
  text.select();
}
function renderSharing(list) {
  const box = el('div', 'sharing');
  const who = field('text', `Username or email to share ${list.name} with`);
  who.required = true; who.placeholder = 'Share with username or email'; who.dataset.key = `share:${list.id}`; who.dataset.draft = '';
  box.append(form('list-edit', [who], 'Share', async () => {
    if (await send(listUrl(list.id, '/shares'), 'POST', { identifier: who.value }, 'List shared.')) {
      const next = listItems.querySelector(`[data-key="${CSS.escape(`share:${list.id}`)}"]`);
      if (next) next.value = '';
    }
  }));
  const rows = el('ul', 'list-items');
  rows.append(...people.map(person => {
    const row = el('li', 'list-row');
    row.append(el('span', 'task-title', `Shared with ${person.name}`),
      button('Remove', `Stop sharing with ${person.name}`, `unshare:${person.id}`, () => send(listUrl(list.id, `/shares/${encodeURIComponent(person.id)}`), 'DELETE', null, 'Access removed.')));
    return row;
  }));
  box.append(rows);
  return box;
}

listForm.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const created = await apiRequest('/api/lists', { method: 'POST', body: JSON.stringify({ name: listInput.value }) });
    openListId = created.data.id; filter = 'all';
    listForm.reset(); await loadLists(); focusKey(`new:${openListId}`);
  } catch (error) { showToast(error.message); }
});
loadLists();
// Pick up changes from other devices or people when this tab is opened again.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !listItems.querySelector('form input:focus')) loadLists();
});
