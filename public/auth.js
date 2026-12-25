'use strict';
const errorBox = document.getElementById('auth-error');
function showError(message) { errorBox.textContent = message; errorBox.classList.add('show'); }
async function submitAuth(form, endpoint, makePayload) {
  const button = form.querySelector('button[type="submit"]');
  errorBox.classList.remove('show');
  button.disabled = true;
  button.textContent = 'Please wait…';
  try {
    const response = await fetch(endpoint, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makePayload(new FormData(form)))
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || 'Unable to continue. Please try again.');
    window.location.replace('/');
  } catch (error) {
    showError(error.message || 'A network error occurred. Please try again.');
    button.disabled = false;
    button.textContent = endpoint.endsWith('login') ? 'Log in' : 'Create account';
  }
}
const loginForm = document.getElementById('login-form');
if (loginForm) loginForm.addEventListener('submit', event => {
  event.preventDefault();
  submitAuth(loginForm, '/api/auth/login', data => ({ identifier: data.get('identifier'), password: data.get('password') }));
});
const signupForm = document.getElementById('signup-form');
if (signupForm) signupForm.addEventListener('submit', event => {
  event.preventDefault();
  const email = String(new FormData(signupForm).get('email') || '').trim();
  const username = String(new FormData(signupForm).get('username') || '').trim();
  if (!email && !username) { showError('Enter an email address or choose a username.'); return; }
  submitAuth(signupForm, '/api/auth/signup', data => ({ email: data.get('email'), username: data.get('username'), password: data.get('password') }));
});
