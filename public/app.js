'use strict';

const taskList = document.getElementById('task-list');
const emptyState = document.getElementById('empty-state');
const taskForm = document.getElementById('task-form');
const titleInput = document.getElementById('task-title');
const dueInput = document.getElementById('task-due');
const priorityInput = document.getElementById('task-priority');
const searchInput = document.getElementById('search-input');
const toast = document.getElementById('toast');
let tasks = [];
let activeFilter = 'all';
let editingId = null;
let toastTimer;

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const result = await response.json().catch(() => ({}));
  if (response.status === 401) { window.location.replace('/login'); throw new Error('Please log in again.'); }
  if (!response.ok || result.success === false) throw new Error(result.message || 'Something went wrong.');
  return result;
}
async function loadTasks() {
  try {
    const result = await apiRequest('/api/tasks');
    tasks = result.data || [];
    renderTasks();
  } catch (error) {
    if (error.message !== 'Please log in again.') showToast(error.message);
  }
}
async function saveTask(task, method, id) {
  const url = id ? `/api/tasks/${encodeURIComponent(id)}` : '/api/tasks';
  await apiRequest(url, { method, body: JSON.stringify(task) });
  await loadTasks();
}
async function loadCurrentUser() {
  try {
    const result = await apiRequest('/api/auth/me');
    const user = result.user;
    const label = user.username || user.email || 'My workspace';
    const userCard = document.querySelector('.user-card');
    if (userCard) {
      userCard.querySelector('.avatar').textContent = label.charAt(0).toUpperCase();
      userCard.querySelector('strong').textContent = label;
      userCard.querySelector('small').textContent = 'Personal tasks';
    }
  } catch (error) { if (error.message !== 'Please log in again.') showToast(error.message); }
}
function makeId() {
  return window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
}
function openForm(task = null) {
  editingId = task ? task.id : null;
  document.getElementById('form-title').textContent = task ? 'Edit task' : 'Create a task';
  document.getElementById('save-task-button').textContent = task ? 'Update task' : 'Save task';
  titleInput.value = task ? task.title : '';
  dueInput.value = task ? task.dueDate : '';
  priorityInput.value = task ? task.priority : 'medium';
  taskForm.classList.remove('hidden');
  titleInput.focus();
}
function closeForm() {
  taskForm.classList.add('hidden');
  taskForm.reset();
  editingId = null;
}
function formatDate(dateString) {
  if (!dateString) return 'No due date';
  const date = new Date(`${dateString}T00:00:00`);
  return Number.isNaN(date.getTime()) ? 'No due date' : `Due ${new Intl.DateTimeFormat(undefined, {day:'numeric', month:'short'}).format(date)}`;
}
function renderTasks() {
  const query = searchInput.value.trim().toLowerCase();
  const visible = tasks.filter(task => {
    const matchesFilter = activeFilter === 'all' ||
      (activeFilter === 'completed' && task.completed) ||
      (activeFilter === 'pending' && !task.completed) ||
      (activeFilter === 'today' && !task.completed && task.dueDate === new Date().toISOString().slice(0, 10));
    return matchesFilter && task.title.toLowerCase().includes(query);
  }).sort((a,b) => Number(a.completed) - Number(b.completed) || (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));

  taskList.replaceChildren();
  visible.forEach(task => {
    const row = document.createElement('article');
    row.className = `task-item${task.completed ? ' is-complete' : ''}`;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox'; checkbox.className = 'task-check'; checkbox.checked = Boolean(task.completed);
    checkbox.setAttribute('aria-label', `Mark ${task.title} ${task.completed ? 'pending' : 'complete'}`);
    checkbox.addEventListener('change', () => toggleTask(task.id));
    const main = document.createElement('div'); main.className = 'task-main';
    const name = document.createElement('div'); name.className = 'task-title'; name.textContent = task.title;
    const meta = document.createElement('div'); meta.className = 'task-meta';
    const due = document.createElement('span'); due.textContent = formatDate(task.dueDate);
    const priority = document.createElement('span'); priority.className = `priority ${task.priority}`; priority.textContent = `${task.priority} priority`;
    meta.append(due, priority); main.append(name, meta);
    const actions = document.createElement('div'); actions.className = 'task-actions';
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'task-action'; edit.textContent = 'Edit'; edit.setAttribute('aria-label', `Edit ${task.title}`); edit.addEventListener('click', () => openForm(task));
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'task-action'; remove.textContent = 'Delete'; remove.setAttribute('aria-label', `Delete ${task.title}`); remove.addEventListener('click', () => deleteTask(task.id));
    actions.append(edit, remove); row.append(checkbox, main, actions); taskList.append(row);
  });

  emptyState.classList.toggle('hidden', visible.length > 0);
  if (!visible.length) {
    const hasTasks = tasks.length > 0;
    document.getElementById('empty-title').textContent = hasTasks ? 'No matching tasks' : 'Nothing on your list yet';
    document.getElementById('empty-copy').textContent = hasTasks ? 'Try another search or filter.' : 'Add your first task and make a start.';
    document.getElementById('empty-add-button').classList.toggle('hidden', hasTasks);
  }
  updateStats();
}
function updateStats() {
  const completed = tasks.filter(task => task.completed).length;
  const pending = tasks.length - completed;
  const percent = tasks.length ? Math.round(completed / tasks.length * 100) : 0;
  document.getElementById('total-count').textContent = tasks.length;
  document.getElementById('pending-count').textContent = pending;
  document.getElementById('completed-count').textContent = completed;
  document.getElementById('progress-label').textContent = `${percent}%`;
  document.getElementById('progress-fill').style.width = `${percent}%`;
}
async function toggleTask(id) {
  const task = tasks.find(item => item.id === id);
  if (!task) return;
  try { await saveTask({ completed: !task.completed }, 'PATCH', id); showToast('Task updated.'); }
  catch (error) { showToast(error.message); }
}
async function deleteTask(id) {
  const task = tasks.find(item => item.id === id);
  if (!task || !window.confirm(`Delete \"${task.title}\"?`)) return;
  try { await apiRequest(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }); await loadTasks(); showToast('Task deleted.'); }
  catch (error) { showToast(error.message); }
}
taskForm.addEventListener('submit', async event => {
  event.preventDefault();
  const title = titleInput.value.trim();
  if (!title) { titleInput.focus(); return; }
  const values = { title, dueDate: dueInput.value || null, priority: priorityInput.value };
  try {
    if (editingId) {
      await saveTask(values, 'PATCH', editingId);
      showToast('Task updated.');
    } else {
      await saveTask(values, 'POST');
      showToast('Task added.');
    }
    closeForm();
  } catch (error) { showToast(error.message); }
});
document.getElementById('open-form-button').addEventListener('click', () => openForm());
document.getElementById('empty-add-button').addEventListener('click', () => openForm());
document.getElementById('close-form-button').addEventListener('click', closeForm);
document.getElementById('cancel-form-button').addEventListener('click', closeForm);
searchInput.addEventListener('input', renderTasks);
document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => {
  activeFilter = button.dataset.filter;
  document.querySelectorAll('.filter-tab').forEach(tab => tab.classList.toggle('active', tab.dataset.filter === activeFilter));
  document.querySelectorAll('.nav-link').forEach(link => {
    const linkFilter = link.dataset.filter || (link.getAttribute('href') === '#tasks' ? 'all' : '');
    link.classList.toggle('active', linkFilter === activeFilter);
  });
  renderTasks();
}));
document.getElementById('today-label').textContent = new Intl.DateTimeFormat(undefined, {weekday:'long', month:'long', day:'numeric'}).format(new Date());
loadCurrentUser();
loadTasks();

document.getElementById('logout-button').addEventListener('click', async () => {
  try { await apiRequest('/api/auth/logout', { method: 'POST' }); window.location.replace('/login'); }
  catch (error) { showToast(error.message); }
});
