# Kynvix — website + our own backend

This project is the finished Kynvix landing page **exactly as designed**
(animations, dark mode, EN/FR languages and currency switching included),
plus a backend we own and control:

- **Node.js + Express** server that serves the landing page
- **SQLite** — one database file on your own computer/server (`data/kynvix.db`)
- **No Supabase / Firebase / Auth0** or any other hosted backend

It can now do:

- **Sign up** — full name, email, password, country and the plan the visitor
  clicked ("Start free" / "Get started" / pricing buttons all open the form)
- **Verify email** — every new user gets a verification link
- **Log in / log out** — httpOnly session cookies, Argon2id password hashing
- **Forgot password** — reset link sent by email
- **Owner notification** — you get an email for every new sign-up
- **Admin page** at `/admin` — only your account can see the sign-ups list
  (date, name, email, country, plan, verified or not)
- **Dashboard** at `/dashboard` — only for logged-in, email-verified users.
  After a verified login you are sent straight there. On first login a short
  business setup asks for business name, country, currency, what you sell
  and your WhatsApp number; saving it starts a **2-day free trial**
- **Dashboard Home** shows real counts from the database (products,
  customers, orders, payments received), trial days left, and friendly
  empty states. Products / Customers / Orders / Payments / Settings are in
  the menu and show "Coming soon" until they are built
- **Trial rules** — when the 2 days end you can still view everything, but
  you cannot add or change data until you upgrade. The plan picked at
  sign-up is only a preference; it never unlocks paid features by itself
- **Security** — server-side validation, prepared SQL statements,
  CSRF tokens, login attempt limiting (locked after 5 failures for 15 minutes)

---

## Before you start

You need **Node.js** (free) installed on Windows:

1. Go to <https://nodejs.org> and download the **LTS** version for Windows.
2. Run the installer and accept the defaults.
3. Open **PowerShell** (press `Win + R`, type `powershell`, Enter) and check:

```powershell
node -v
npm -v
```

You should see version numbers (for example `v26.x.x` and `11.x.x`).
If PowerShell says it doesn't recognise `node`/`npm`, reinstall Node.js
and open a **new** PowerShell window.

---

## Step-by-step: run it on Windows

### 1. Put the project in a folder

Unzip the project (for example to `C:\kynvix`) if you downloaded it as a zip.
You should see files like `index.html`, `server.js`, `package.json`, `src\`.

### 2. Open a terminal inside the project folder

Easiest way: open the project folder in File Explorer, click in the
**address bar**, type `powershell` and press Enter. The terminal opens
already inside the folder.

Or open PowerShell and `cd` into it:

```powershell
cd C:\kynvix
```

### 3. Create your `.env` settings file

The server reads its settings (your email, mail server, etc.) from a
private file called `.env`. You create it once from the example file:

```powershell
Copy-Item .env.example .env
```

(Alternative, in cmd.exe instead of PowerShell: `copy .env.example .env`)

Then open it in Notepad:

```powershell
notepad .env
```

and set at least these two lines:

```dotenv
APP_URL=http://localhost:3000
ADMIN_EMAIL=your-own-email@example.com
```

- `ADMIN_EMAIL` must be **your** email address. The account you sign up
  with this exact email becomes the owner account — it's the only account
  that can open `/admin`, and signup notifications are sent to it.
- Keep the other lines as they are for now.
- ⚠️ **Never share your `.env` file.** It will contain your mail password
  later. It's already listed in `.gitignore` so it won't be uploaded by accident.

### 4. Install (first time only)

```powershell
npm install
```

This downloads Express, the SQLite driver, Argon2 and the mail library
into a `node_modules` folder. It can take a minute or two.
You only need internet for this step (and later when you add packages).

### 5. Start the server

```powershell
npm start
```

You should see something like:

```text
Kynvix is running.
  Website:  http://localhost:3000/
  Admin:    http://localhost:3000/admin  (owner account only)
  Email:    SMTP is not set — verification/reset links will be PRINTED in this terminal.
```

Leave this window open while you use the site. To stop the server press
`Ctrl + C` in this window.

### 6. Open the website and test sign-up

Open <http://localhost:3000/> in your browser (not the `index.html` file
directly — sign-up needs the server running).

1. Click **Start free** (or a pricing plan's button — the plan is pre-filled).
2. Fill the form. Use **your own email** (the `ADMIN_EMAIL`) for the first
   account so you become the owner.
3. Submit. Because SMTP isn't set yet, the verification email is **printed
   in the server terminal window** — copy the `verify-email?token=...` link
   into your browser. You'll be redirected back and can log in.
4. Log out using the **Log out** button (the Log in button turns into
   "Log out" while you're logged in), then log in again.
5. Try **Forgot password?** on the login form — the reset link is also
   printed in the terminal.
6. Go to <http://localhost:3000/admin> — as the owner you should see the
   sign-up(s) listed with date and plan. Opening it while logged in with a
   different account shows an access-denied message, as it should.

### 7. Run the tests (optional)

```powershell
npm test
```

This runs 11 automated tests (sign up, login, wrong password, lockout,
email verification, password reset, CSRF protection, admin access) against
a temporary database. No real emails are sent. All tests should pass.

---

## Setting up real email (SMTP) — optional

Until SMTP is configured, emails are printed in the terminal (fine for
testing; visitors on a real deployment could not click them).

To send real email, fill these lines in `.env` with your mail provider's
settings, then restart the server (`Ctrl + C`, then `npm start` again):

```dotenv
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-address@gmail.com
SMTP_PASS=your-app-password
MAIL_FROM=Kynvix <your-address@gmail.com>
```

Gmail note: your normal Gmail password will **not** work. Turn on
2-Step Verification for your Google account, then create an
"App password" (Google Account → Security → App passwords) and use that
16-character password as `SMTP_PASS`. Other providers (Outlook, your own
domain mailbox, etc.) work the same way with their host/port values.

---

## Project files

| File / folder | What it is |
|---|---|
| `index.html` | The landing page (design unchanged) + the sign-up/login dialog wiring |
| `admin.html` | The private owner page (`/admin`) |
| `dashboard.html` | Business setup + customer dashboard (`/dashboard`) |
| `server.js` | Starts the server (`npm start`) |
| `src/app.js` | All routes: pages, sign up, login, logout, verify, forgot/reset, admin API |
| `src/db.js` | SQLite database creation and tables (`data/kynvix.db`) |
| `src/mailer.js` | Sends email via SMTP, or prints it in the terminal if SMTP is not set |
| `src/security.js` | Argon2id hashing, tokens, cookies, CSRF helpers |
| `tests/auth.test.js` | Automated tests for auth (`npm test`) |
| `tests/dashboard.test.js` | Automated tests for setup, trial and dashboard |
| `.env.example` | Settings template — copy to `.env` and fill in |
| `data/kynvix.db` | Your database (created automatically on first run) |

## Your data

- Everything is in **one file**: `data\kynvix.db`. To back up, stop the
  server and copy that file somewhere safe.
- To start over with an empty database: stop the server, delete
  `data\kynvix.db`, start the server again.
- Passwords are stored only as Argon2id hashes — never plain text.

## Troubleshooting

- **`npm` is not recognized** — Node.js isn't installed (or the terminal
  was open before installing). Reinstall Node LTS and open a new terminal.
- **`EADDRINUSE` / port already in use** — something else uses port 3000.
  Change `PORT=3001` in `.env` (and `APP_URL=http://localhost:3001`), restart.
- **Sign-up says it cannot connect to the server** — you opened the page
  as a file, or the server isn't running. Use `npm start`, then
  <http://localhost:3000/>.
- **Emails never arrive** — check the server terminal: without SMTP,
  messages are printed there instead. With SMTP, check spam/junk and that
  `SMTP_PASS` is an app password (for Gmail).
- **`/admin` says access denied** — log in with the exact email set as
  `ADMIN_EMAIL` in `.env`. If you changed `.env`, restart the server.
- **`npm install` fails** — check your internet connection, then delete
  the `node_modules` folder and run `npm install` again.
- **Login says too many attempts** — wait 15 minutes (protection against
  password guessing).

## Dashboard, business setup and trial

1. Sign up and **verify your email** (link from the email/terminal).
2. Log in — you land on `/dashboard`.
3. **First time only:** complete the short business setup form
   (business name, country, currency, what you sell, WhatsApp number).
   Saving it starts your **2-day free trial** immediately.
4. **Home** shows your real numbers from the database, your business name
   and trial days left. Right now products/customers/orders/payments are
   all zero, so you'll see a friendly empty state — nothing is faked.
5. **Products, Customers, Orders, Payments, Settings** are in the menu and
   currently say "Coming soon" while they are being built.
6. **When the trial ends:** you can still log in and view your saved
   business and numbers, but saving changes is blocked until you upgrade.
   The plan you picked while signing up is remembered as a preference only
   — it does not unlock paid features without payment.
7. Existing users/accounts from before this update are kept as-is
   (the database migration only *adds* new tables). Their first dashboard
   visit shows the same business setup form.

```powershell
npm test
```
runs both test files (auth + dashboard/trial): 18 tests in total.

## Going live later (brief notes)

When you put this on a real server/domain: use HTTPS, set
`NODE_ENV=production` and `APP_URL=https://yourdomain.com` in `.env`
(cookies then require HTTPS), keep the `data` folder backed up, and
never expose the `.env` file. The dashboard for customers is the natural
next build on top of these accounts (the login session already identifies
the user via `/api/auth/me`).

## Orders and payments

Create an order from a customer and your products, mark it delivered, and record money you receive (bank transfer, cash, card, PayPal, cryptocurrency, other). This only records payments; it does not charge anyone.

## WhatsApp inbox

Fill in the four `WHATSAPP_` lines in `.env` (see `.env.example`). Meta needs a public https address: run
`cloudflared tunnel --url http://localhost:3000`, then in Meta set the callback URL to
`https://<that address>/webhooks/whatsapp`, enter your verify token, and subscribe to `messages`.
Only the ADMIN_EMAIL account sees the inbox. Text messages only for now.

## AI assistant

Put `ANTHROPIC_API_KEY=` (or `AI_PROVIDER=openai` and `OPENAI_API_KEY=`, or `AI_PROVIDER=gemini` and `GEMINI_API_KEY=`; the free Gemini tier is for test data only). Voice notes are written out using the Gemini or OpenAI key (Claude cannot hear audio) in `.env`, run `node ai-check.js`, restart, then choose a mode in Inbox.

## Product page, payment details and tour
Settings turns on a public page at `/shop/your-business-name` and stores bank details. The AI sends them when asked; the server inserts them, so the AI never types them. The link uses `APP_URL`, or while that is localhost, the address WhatsApp last reached you on. The dashboard tour shows once and can be replayed from Settings.
