# U3 design

Open the `.html` files in a browser, or look at `screens/*.png`. All people, companies and
jobs in them are made up. The markup is a picture of the result, with inline styles: don't
copy it into the app. Build the screens from the app's own components and tokens.

| File | Shows |
|---|---|
| `InboxLetter.html`, `InboxDark.html` | The main screen: a letter with the checker's marks beside it |
| `InboxResume.html` | Resume changes, including a rewrite that was rejected |
| `InboxEdit.html` | Editing, after the server refused a flagged edit (422) |
| `InboxStates.html` | What replaces the decision bar after each step |
| `Jobs.html` | List with filters, and one job |
| `Profile.html` | Profile editor, with the "ranking is outdated" bar |
| `PhoneInbox.html`, `PhoneLetter.html`, `PhoneJob.html` | 390 px wide |
| `tokens.css` | Replaces `frontend/src/styles/tokens.css` |

## The idea

A copy desk. The letter is a white sheet, and every claim in it has been checked by someone
who left a mark in the margin. The marks are the one bold thing; everything else is quiet.

- Red, amber and green mean one thing each: no support in the profile, a name from the job
  posting, a claim that matches. Never use them as decoration. The three marks also differ
  in shape, so color is never the only signal.
- Blue is only for what can be pressed.
- Newsreader is only for words the agent wrote and the user will send. Everything the app
  itself says is Schibsted Grotesk.
- No cards inside cards and no shadows. Lists are rows with a line between them. The chosen
  row is white, so it joins the sheet next to it.

## Rules the pictures can't show

**Marks and text**
- `flags` are exact strings: highlight them in the paragraph where they were found.
  `categories[flag] === "jd_term"` is amber, any other flag is red.
- A claim names only its paragraph (`p2`) or bullet (`r1.3`), and is a paraphrase. Highlight
  a sentence only if it clearly holds the claim's words. If in doubt, highlight nothing: the
  note beside the paragraph is enough. Never guess.
- Claims that passed are one closed line. Open points are always open, and come first.
- "2 to check" counts open points: unsupported claims, flags and posting names.

**Words**
- Say "No support in your profile", not "unsupported claim" or "flag". Say "Match score",
  not "cache key" or "formula".
- The button says what is still open: "Approve", or "Approve with 2 open points".
- Everywhere a decision is made, say that nothing is sent.

**Behavior**
- Approve and decline are never optimistic: wait for the server, then show the next state.
- A live update must never replace text someone is editing, move the focus, or reorder the
  list under the pointer. Say that something changed and let the user load it.
- Unsaved edits survive a live update and a lost connection, and leaving asks first.
- After approve, stay and show "Building your files", then "Ready to apply". After decline, move to
  the next one waiting. Either way the focus goes to the new title.
- The queue groups are: waiting for you, ready to apply, being drafted, did not finish. An empty
  group is not shown.

**Layout**
- From 1100 px: navigation, queue and sheet side by side, each scrolling by itself.
- Below that: the list, then the sheet as its own page with a way back.
- On a phone, notes sit under their paragraph, the navigation is a bar at the bottom, and
  the decision bar takes its place on the sheet.

**Score bars**
- Four segments as wide as their weight (40, 30, 20, 10), each filled by its own value. The
  filled parts add up to the score. Draw them as SVG `<rect>`s with width attributes: no
  inline styles are needed. They are decoration for the numbers next to them, so
  `aria-hidden`.

## Contrast

Checked for every text and background pair used here: at least 5.6 : 1 in light and 7.4 : 1
in dark. Input borders are at least 4.5 : 1.

## Fonts

`@fontsource-variable/schibsted-grotesk` and `@fontsource-variable/newsreader` (both under
the SIL Open Font License), served from our own origin, so the CSP stays as it is. Load only
the Latin subset, and preload the body font.
