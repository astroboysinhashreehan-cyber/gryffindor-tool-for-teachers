# Gryffindor Teacher Tool

## Run it on your computer
1. Install Node.js 20 or newer from https://nodejs.org
2. Open a terminal in this folder and run `npm install`
3. Run `npm start`
4. Open http://localhost:3000 and create an account
5. The verification link appears in the terminal. Open it, then sign in.

## Send real verification emails
1. Copy `.env.example` to `.env`
2. Put your email address in `SMTP_USER` and, for Gmail, an app password in `SMTP_PASS`
   (turn on 2-Step Verification, then create an app password in your Google Account)
3. Restart with `npm start`

## Put it online (GitHub + Render, free)
1. Neon (https://neon.tech): create a free project and copy its connection string.
2. Brevo (https://www.brevo.com): create a free account, verify a sender email, create an API key.
3. GitHub: create a repository and upload the files in this folder (server.js must be at the top level).
4. Render (https://render.com): New > Web Service > pick the repository.
   Build command: `npm install`. Start command: `npm start`. Instance type: Free.
5. Add environment variables: `DATABASE_URL` (Neon), `BREVO_API_KEY`, `MAIL_FROM` (the verified sender).
6. Deploy, then open the onrender.com address.

If the Render log shows Brevo rejecting an unrecognised IP address, turn off IP blocking
under Security > Authorised IPs in Brevo. Never put keys or passwords in GitHub.

## Notes
- Whiteboard drawings are stored in the browser of the device you draw on. Use Save PDF to keep them.
- Lesson plans and tests are stored on the server, in your account.
- "Save as PDF" in the planner opens the print window; choose "Save as PDF" there.
- There is no "forgot password" yet.
