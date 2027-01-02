# Setting up the Support Desk

Once, by the admin. Everyone else only needs the page link and the team passcode.

## 1. Put it on a FlexiFunnels page

1. In FlexiFunnels, create a new blank page, for example `support-desk`.
2. Add one Custom Code element. Copy everything in [`embed.html`](embed.html) and paste it there.
3. In the page's SEO settings, use the title "Support Desk | FlexiFunnels". For a nice preview when the link is shared, add [`og-image.png`](og-image.png) as the image.
4. Publish and open the page. You'll see "Set up the desk".

You never have to paste it again. The page loads the newest version from this repo each time.

## 2. Connect GitHub

The desk saves its encrypted notes here and starts the agent here, so it needs a key for this one repo.

1. Sign in to GitHub as the owner of this repo (`Sarthak-B`). Only the owner can make this kind of key.
2. On the setup screen, open the GitHub link. The name, the permissions and a one-year expiry are already filled in.
3. Under **Repository access**, choose **Only select repositories** and pick `support-team-update`.
4. Press **Generate token**, paste it into the desk and press **Check the key**.

If you make the key by hand, give it **Contents**, **Actions** and **Secrets**, each "Read and write".

GitHub emails you before the key runs out. Save a new one in Admin. If you miss it, the desk still opens and tells you what to do.

## 3. Choose the passcodes

- **Team passcode:** for support and marketing. Keep the suggested one. It is what protects the notes in a public repo.
- **Admin passcode:** only for you. To open Admin, tap the logo five times or type `admin` anywhere outside a text box.

## 4. Connect the AI

One of the two is enough to start. Both is best.

**Groq** writes the instant replies and listens to recordings.

1. Create a free key at [console.groq.com/keys](https://console.groq.com/keys) and paste it.
2. The free plan covers about 100 to 150 replies a day. When it runs out, the desk shows the matching notes and offers Claude instead.
3. It also listens to up to 4 hours of recordings a day, one hour at a time. The newest webinar and the parts with offers come first, and the rest follows by itself.

For more of both, switch the same Groq account to its paid plan.

**Claude** reads pages and sessions, and checks hard questions.

1. On a computer with Claude Code, run `claude setup-token` and sign in.
2. Paste what it prints. It starts with `sk-ant-oat01-`.

It uses the Claude plan of the person who signed in, so choose an account with room to spare.

## 5. Connect Zoom

You can do this later in Admin. Until then, drop the caption and chat files into a session by hand.

First, in Zoom's web settings under **Recording**, switch on **Create audio transcript**, **Record an audio only file** and **Save chat messages**. Zoom can't add these to recordings that already exist.

1. Open [Zoom's app page](https://marketplace.zoom.us/develop/create) with the account owner or an admin, and create a **Server-to-Server OAuth** app.
2. Under **Scopes**, add:
   - `cloud_recording:read:list_user_recordings:admin`
   - `cloud_recording:read:list_recording_files:admin`
   - `user:read:list_users:admin`
3. Press **Activate**.
4. Copy the Account ID, Client ID and Client Secret into the desk.

If Zoom refuses downloads, the person who made the app needs the role permission **View the recording content** (Admin, User Management, Roles).

The agent then looks for new recordings about every half hour, and brings in the last 30 days the first time.

## 6. Check it

Open Admin and press **Check them all**. Each connection answers with a tick, or with what to fix.

## 7. First day

1. Add every campaign that is running: registration, closing and replay pages.
2. Open each one and read "Said live, not on the page" and "Waiting for an answer".
3. Add old chats or tickets under Past queries (CSV, Excel or pasted).
4. Share the page link and the team passcode with support. The "How it works" page explains the rest.

## If something is wrong

| What you see | What to do |
| --- | --- |
| "The GitHub key can't start the agent" | The key is missing **Actions: Read and write**. Edit it on GitHub. |
| The agent never starts | Open the repo's **Actions** tab. If GitHub asks you to enable workflows, press the button. |
| No new webinars | Admin, **Check them all**. Check the Zoom settings in step 5 were on before the webinar. |
| A session is missing | Only webinars longer than 20 minutes are read. For a Zoom meeting, add its name under "Also take meetings called" in Admin. |
| Captions look like nonsense | Zoom's captions are English by default. With Groq connected, the agent listens to the recording instead. |
| "Waiting to be listened to" | Groq's free plan allows one hour of sound at a time and 4 hours a day. The agent goes on by itself. |
| A link from the chat is marked "The desk doesn't know who posted it" | Someone posted it whose name isn't known as team. Add the name they use in Zoom under "Names the team uses in Zoom chat" in Admin. |
| A link isn't found at all | Ask, **See every link** lists all of them. If it was given in a Zoom meeting, add the meeting's name under "Also take meetings called" in Admin, or drop its chat file into the session in the Calendar. |
| "Claude's plan is at its limit" | Groq takes over by itself. It goes back to Claude later. |
| Someone left the team | Admin, GitHub: save a new key and passcode together, then delete the old key on GitHub. |
