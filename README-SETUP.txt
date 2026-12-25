# DRAMA HOUSE Cloudflare Option B

This bundle upgrades the existing public website to a Cloudflare Worker using D1 and R2.

## Install into the existing project
Copy `src/index.js`, `schema.sql`, `wrangler.jsonc`, and `package.json` into the existing `drama-house` project. Keep the existing `public/` directory and all its images, CSS, and JavaScript files.

## Important
- D1 database: `ijalo-portal-db`
- D1 binding: `DB`
- R2 bucket: `ijalo-portal-uploads`
- R2 binding: `UPLOADS`
- Static assets binding: `ASSETS`
- Do not commit secrets or passwords.

## CMD deployment
From the project folder:
1. `npm install`
2. `npx wrangler login`
3. `npx wrangler d1 execute ijalo-portal-db --remote --file=./schema.sql`
4. `npx wrangler secret put SETUP_TOKEN`
   Enter a long random setup token when prompted. Save it privately.
5. `npx wrangler deploy`

Then create the first manager account with PowerShell (replace the values locally; never publish the setup token):
`$h = @{ "Content-Type"="application/json"; "x-setup-token"="YOUR_SETUP_TOKEN" }`
`$b = @{ name="Manager"; email="YOUR_MANAGER_EMAIL"; password="YOUR_STRONG_PASSWORD_12_CHARS_MIN" } | ConvertTo-Json`
`Invoke-RestMethod -Method Post -Uri "https://dramahouseportal.ramadanayinla93.workers.dev/api/admin/setup" -Headers $h -Body $b`

After successful setup, remove the setup secret:
`npx wrangler secret delete SETUP_TOKEN`

Open `https://dramahouseportal.ramadanayinla93.workers.dev/admin`

## Notes
- Private application and booking files require manager sign-in.
- Movie posters are publicly viewable.
- Maximum upload size is 12 MB.
- This Worker uses PBKDF2 password hashes and hashed session tokens.
