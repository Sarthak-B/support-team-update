# Support Desk for FlexiFunnels

Customers often hear about an offer before support does. This dashboard closes that gap. It reads every campaign page, goes through every webinar recording, and gives support a reply they can send, with every line marked by where it came from.

![The Ask screen: a customer's message on the left, the reply on the right, each line underlined by its source](docs/ask.png)

![A campaign's brief, with what was said live but isn't on the page at the top](docs/campaign.png)

The campaign in the pictures is made up.

## What it does

- **Ask.** Paste a customer's chat or email and get a reply in their language (English, Hindi or Hinglish). Tap any line to see the exact words behind it. If the notes don't cover something, it says so and passes the question to a senior.
- **Links.** Ask for one in any words ("the AI tool from day 2"). The desk keeps every link from webinar chats, pages, updates and the calendar, with what was written next to it, what Sir was saying and what it opens. When it isn't sure which one is meant, it shows the ones it could be.
- **Calendar.** Every session, past and coming, with its replay link one tap away.
- **Campaigns.** Give it a page link. The agent reads the whole page, including popups, pictures and the checkout it leads to, then writes a brief: offers, bonuses, who gets what, what customers are likely to misread, and the questions they will ask.
- **Said live, not on the page.** After each webinar the agent goes through the Zoom captions and chat, and lists what was promised live but isn't written anywhere.
- **Questions.** What only a senior can answer, asked before the session where possible. Answered once, it works for everyone.
- **Updates.** What the team posts and what the agent finds: sessions it went through, pages that changed. The AI answers from all of it from that moment, even when a question doesn't mention it, and the screen shows how many replies used each one.
- **Past queries.** Old chat exports are turned into patterns that help predict the next campaign's questions.

## How it works

| Part | Where it runs |
| --- | --- |
| The dashboard, one file: `index.html` | In the browser, inside a FlexiFunnels page (`embed.html`) |
| The agent | GitHub Actions, `.github/workflows/agent.yml` |
| Instant replies | Groq, straight from the browser |
| Reading pages and sessions, checking hard questions | Claude (`claude -p`), with Groq as stand-in |
| Captions, chat and recordings | Zoom's API |
| Everything the team knows | The `data` branch of this repo, encrypted |

Zoom's captions often can't follow a mix of Hindi and English. When that happens, the agent listens to the recording itself with Groq's Whisper and uses that instead. It takes the ten-minute pieces with offers, prices and posted links first, so support knows what was promised before the rest has been heard.

There is no server to look after.

## Setting it up

Follow [SETUP.md](SETUP.md). Most of it is creating keys.

## Privacy

This repo is public, so nothing readable is kept in it.

- Every record on the `data` branch is encrypted (AES-256-GCM). The key is itself locked with the team passcode (PBKDF2, 600,000 rounds), so the passcode is the lock. Use the suggested one, or something nobody can guess.
- Keys for Zoom, Claude and Groq are GitHub secrets. Run logs never contain campaign, customer or session content.
- Phone numbers and email addresses are removed before anything is saved or sent to an AI. Names of attendees in the Zoom chat are never kept.
- Only webinars are read. Other meetings on the same Zoom account are never opened unless the admin names them.
- It never writes to a customer. A person reads every reply and sends it.

Anyone with the team passcode can read the notes and save to this repo, so share it only with the team, and change it in Admin when someone leaves.

## Changing it

```
npm ci
npm test            # the agent, encryption, captions and search
npm run test:ui     # the whole desk in a real browser, with pretend GitHub, Zoom and AI
npm run build       # dashboard/ and core/ become index.html
npm run read-page -- https://flexifunnels.com/    # what the agent sees on a page
```

| Folder | What is in it |
| --- | --- |
| `core/` | Shared by the dashboard and the agent: encryption, caption and chat reading, Hindi and Hinglish search, the instructions for the AI |
| `agent/` | The page reader, Zoom, listening, Claude and Groq, and the jobs |
| `dashboard/` | The screens |
| `tests/` | Tests, with made-up campaigns |

Edit the files in `dashboard/` or `core/`, never `index.html`. When you push to `main`, GitHub runs the tests and rebuilds `index.html`, and everyone gets the new version the next time they open the page.
