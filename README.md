# IJALO OOSHA Official Acting & Talent Portal

A 12-section, single-page public website with a Node/Express backend, SQLite database, apprentice applications, booking requests, manager dashboard and movie management.

## Requirements
- Windows 10/11
- Node.js 20 or newer (Node 22 LTS recommended)
- Internet connection for first-time package installation

## Windows CMD setup

1. Extract the ZIP file.
2. Open Command Prompt.
3. Change directory to the extracted project folder. Example:

   `cd %USERPROFILE%\Downloads\IJALO_OOSHA_OFFICIAL`

4. Check Node and npm:

   `node -v`

   `npm -v`

   If either command is not recognised, install the current Node.js LTS release from https://nodejs.org/ and reopen CMD.

5. Install dependencies:

   `npm install`

6. Create your environment file:

   `copy .env.example .env`

7. Open `.env` in Notepad:

   `notepad .env`

   Change `SESSION_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`. Use a long unique password. Save and close Notepad. Do not share `.env` or upload it to GitHub.

8. Start the website:

   `npm start`

9. Open:
   - Public website: http://localhost:3000
   - Manager dashboard: http://localhost:3000/admin
   - Health check: http://localhost:3000/api/health

Use the admin email and password you placed in `.env`.

## Add Ijalo's real photos and media

Put image files in `public/images/` using these exact names:
- `ijalo-hero.jpg` — wide hero/background image
- `ijalo-portrait.jpg` — portrait used in About section
- `gallery-1.jpg` through `gallery-4.jpg` — gallery photos

Create the `public/images` folder if it does not exist. Use images you own or have permission to publish. Movie posters and trailer links are added through the manager dashboard.

## What works
- Public apprentice application with optional photo/video upload
- Application reference number and public status lookup API
- Physical, online and hybrid training choices
- Booking enquiry with date, time, category, venue, budget and PDF attachment
- Manager login and protected dashboard
- Application review: Pending, Shortlisted, Approved, Rejected
- Booking review: Pending, Confirmed, Declined, Reschedule requested, Completed
- Basic same-date confirmed booking conflict protection
- Movie poster, description and trailer management
- Contact message inbox
- SQLite database persists in `data/ijalo-portal.sqlite`

## Important before going live
- The default manager credentials in `.env.example` are development placeholders. Change them before first launch.
- The application status lookup API exists; a public status-check UI can be added as a follow-up.
- Email/SMS/WhatsApp notifications are not configured. The dashboard is the source of truth for new submissions.
- For public production hosting, use HTTPS, a persistent disk for `data/` and `uploads/`, a strong session secret, regular backups, and a production-grade session store (not Express MemoryStore).
- Do not collect sensitive information you do not need. Publish a proper privacy notice and obtain guardian consent for under-18 applicants.
- Have the manager verify the biography, movie credits, awards, contact information, fees and apprenticeship terms before publishing.
- Booking conflict checking currently blocks another confirmed booking on the same calendar date. It is a simple daily conflict rule, not a multi-hour calendar engine.
"# dramahouseportal" 
