# U4 design

Adds to `docs/design/u3/DESIGN.md`. Every rule there still applies: the tokens, "blue is only
for what can be pressed", red, amber and green only for the checker's marks, rows with a line
between them, no cards, no shadows. The markup is a picture of the result, with inline
styles: don't copy it into the app. All people, companies, jobs and numbers are made up.

| File | Shows |
|---|---|
| `Tracker.html`, `PhoneTracker.html` | What happened after you applied |
| `Agent.html` | Activity: the last drafting run as a sum, the last reading of the job boards, what runs now |
| `AgentMemory.html` | What it learned: what you told it, and what it learned |
| `ProfileCompare.html` | Resume check, suggestions, missing skills, roles that fit |
| `Profile.html` | Changed: the tabs "Details" and "How you compare" |
| `InboxLetter.html`, `PhoneInbox.html` | Changed: five places in the navigation, and the group "Time to follow up" |

## Navigation

Inbox, Jobs, Tracker, Profile, Agent. "Agent" replaces "Status", and `/status` redirects to
`/agent`. Tabs that are pages have their own address: `/profile/compare`, `/agent/memory`. The
number beside Inbox stays `waiting_for_you`: follow-ups don't count in it.

## Tracker

- Groups, in this order: time to follow up, offers, interviews, no reply yet, ready to apply, saved.
  Rejected, dismissed, declined and expired are "closed": behind one button, with their number.
  A job is in one group only. An empty group is not shown.
- Drafts that wait for review are in the Inbox, not here.
- The sentence at the top counts real events. With nothing applied for, it says "Nothing
  applied for yet", and the page says how a job gets here.
- The timeline is newest first and says who did what: "You approved version 2", "The agent
  drafted a resume and a letter", "Nobody decided in time, so it expired". Never show an
  event's internal name or an application number.
- The primary button is the most likely next step: "I applied" for a saved or ready job, "I followed
  up" when a follow-up is due, "Got an interview" after applying, "Got an offer" after an interview.
- Events can't be deleted, so a second press must not log the same event twice.
- "I followed up" means you did it. If a follow-up email draft was made in Gmail, say so and
  link to Gmail. Nothing here sends anything.

## Agent, activity

- The sum must add up on the screen, from numbers the server recorded for that run. If a
  number is missing (a run from before this version), show only the lines that are known and no
  "are left" line. Never work out a missing number and show it as recorded.
- A line with zero is not shown.
- States: never run; running; done; done with nothing to draft; skipped (no profile yet); failed, with
  the reason and "Try again".
- "Read job boards now" and "Draft now" ask first, in the page, and say what will happen: reading
  takes several minutes and a lot of memory, and drafts start by themselves afterwards; drafting
  uses language model tokens. While one runs, its button is off and says so. No percentages.
- Boards that did not answer are listed by company with the reason in plain words.
- "Right now" says what to do when something is wrong: "Not running. Drafts and decisions wait
  until a worker starts." A stopped worker or scheduler is plain bold text, not red.
- With no daily token limit, show only the number used, with no bar.

## Agent, what it learned

- Say it as a sentence: "Prefer titles with “machine learning”", not `title_prefer`.
- Below it, why: the number of approvals and declines, which opens the list of those decisions.
- Editing something it learned moves it to "You told it". Say so before saving.
- Deleting asks first. For something it learned, say that the same decisions can teach it again,
  and offer "Switch off" beside "Delete".

## Profile, how you compare

- Findings and suggestions are shown in the server's words, as plain text. The words in the
  picture are shorter; don't rewrite or parse them in the browser.
- Each bar in the resume check is as wide as its maximum, so 15 is shorter than 20. Bars are SVG
  `<rect>`s and `aria-hidden`; the numbers beside them carry the meaning.
- "Skills jobs ask for" always says: add one only if you have really used it. There is no "add to my
  profile" button here on purpose, because the checker trusts the profile.
- Before a ranking or a profile exists, say what is missing and link to it.

## Profile, details (no picture)

A "Contact" section comes first, in the same form rows as Education: name, email, phone,
LinkedIn, GitHub. Changing the email must not lose any history (see the prompt).
