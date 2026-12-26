# ATF To-Do List

Sign up, create lists, add items and tick them off. Express, SQLite and server-side sessions.

## Run locally

Needs Node.js 22 or newer.

```bash
npm start
```

The first run installs the dependencies, so it needs an internet connection.

Open http://localhost:3001 and create an account. The database is created in `data/`.
No configuration is needed locally.

## Settings (environment variables)

| Name | Purpose |
| --- | --- |
| `PORT` | Port to listen on. Default 3001. |
| `DATA_DIR` | Folder for the SQLite database. Default `data/`. |
| `NODE_ENV` | `production` turns on HTTPS redirect and secure cookies. |
| `SESSION_SECRET` | Required in production. Never commit it. |

Without `SESSION_SECRET`, restarting the server logs everyone out.

## Deploy on Render

1. Push this folder to a GitHub repository.
2. In Render, choose **New > Blueprint** and select the repository.
3. Confirm the paid Starter service and 1 GB disk from `render.yaml`.
4. Open the `https://...onrender.com` address once it is live.

The blueprint generates `SESSION_SECRET`. The disk keeps accounts and lists across restarts.

## Security

Passwords are hashed with bcrypt. Lists, items and tasks are only accessible to their owner.
Repeated failed logins are temporarily blocked.

## Features
Due dates with overdue highlighting, drag or arrow-button reordering, All/Open/Done filters,
clear completed, list sharing, dark mode and keyboard access.

Sharing: the owner adds someone by username or email. They can change items, but cannot rename,
delete or share the list. Email addresses are not verified, so share by username when unsure.

## Tests
```bash
npm test
```
GitHub Actions runs them on every push (`.github/workflows/test.yml`).
# atf-to-do-list-app
