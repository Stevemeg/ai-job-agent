# Streamlit and the web app

Every action and every piece of information in the Streamlit views
(`backend/ui/app.py`, `backend/ui/views/*.py`), and where the web app has it.
Written for U4 of [v2.1](V2_1_PLAN.md), after which Streamlit is only the
database-less demo. `views/inbox.py` was removed in U4: that app has no login,
and the view could approve. It is listed here as it was.

"Better" means the web app does more than Streamlit did.

## Start (`landing.py`)

| Streamlit | Web app |
|---|---|
| Upload a PDF, "Analyze Resume" | Profile > Upload a resume. Better: progress, size limit, a warning before edits are replaced |
| "Could not parse this PDF", with the reason | The same place, with the API's reason |
| "Found no skills or projects": the profile is not saved | The same. New in U4: before, a scanned PDF replaced the profile with an empty one |
| "Continue with previously analyzed resume" | Not needed: the profile is there after the login |

## Sidebar (`app.py`)

| Streamlit | Web app |
|---|---|
| Name and email | Profile > Contact |
| "Edit extracted profile" | Profile |
| "Start over" | Profile > Upload a resume |
| Version of the app | Agent, at the bottom |

## Overview, Skills, Skill Gaps, Suggestions, Career Paths (`analysis.py`)

All of it is on Profile > How you compare.

| Streamlit | Web app |
|---|---|
| The roles your resume is strongest for | Roles that fit, best first |
| Your biggest opportunity: the skills most asked for | The top of "Skills jobs ask for", with the same numbers |
| Health score, 0 to 100, and its grade | Resume check |
| Each part's points, findings and how it is scored | Resume check, "Show how each part is scored" |
| Name, contact, education, number of projects and skills | Profile > Details. The numbers are not counted out: the lists are there |
| Detected domains | Your skills by kind, "Fields it sees in your profile" |
| Skills by category | Your skills by kind |
| Skill gaps: demand, demand in your roles, jobs, priority | Skills jobs ask for |
| Suggestions: title, detail, severity, category | What would help most |
| Career paths: fit, evidence, what would strengthen it | Roles that fit |

## Jobs (`jobs.py`)

| Streamlit | Web app |
|---|---|
| Ranked jobs with title, company, place and score | Jobs |
| Minimum score | "Score from" |
| Search in the title | Better: title, company and place |
| Filter by several companies | **Not the same**, see [1](#not-built) |
| "Show top N" | Pages, each with an address |
| How many match the filters | The line under the title |
| Strong matches and missing skills | The job's page. Better: "Probably" (likely matches) too, and all of them |
| The four parts of the score, with their weights | The job's page |
| Job description (first 5,000 characters) | The job's page, all of it |
| Apply link | "Open the job posting" |
| Optimize resume: rewritten bullets, checked, as a .docx | "Draft an application": resume and letter together, see [2](#not-built) |
| Cover letter: checked, as a .docx | The same |
| "LLM invented ...", original bullets kept | Inbox > Resume changes |
| "Rank jobs now", "Re-rank against current resume" | The bar above the jobs, which appears when the ranking is outdated or missing |
| Ranking in progress, finished, failed, and why | The same bar, live, and Agent > Right now |
| "Your resume was re-analyzed", rankings may be old | The same bar |
| "Running on the sample corpus" | Demo only. With a database the jobs are the database's |

## Tracker (`tracker.py`)

| Streamlit | Web app |
|---|---|
| Counts by status | The summary, and Agent > applications so far. **Not** a count for every status, see [3](#not-built) |
| Log an event for one of the top 200 ranked jobs, with its score | The job's page > "Add it to the tracker": any job, filled in, with its score |
| Log one for a job typed in | Tracker > Add a job yourself |
| Saved, applied, interview, rejected, offer, dismissed | The same, as buttons. Better: "I followed up" |
| Note | The same |
| Each job's status, score and last activity | The groups, and the job's page |
| "Show dismissed / declined / expired" | "Show N closed". It has the rejected ones too |
| Timeline: when, what, who and the note | The job's page |
| Link to the posting | The same |
| How to start the database | Not needed: the web app needs one to log in |

## Review & Edit (`review.py`, `profile_form.py`)

| Streamlit | Web app |
|---|---|
| How sure the parser is, overall and of each section | Profile, right after an upload, see [4](#not-built) |
| What to double-check | The same |
| Name, email, phone, LinkedIn, GitHub | Profile > Contact. Better: the email and links are checked |
| Skills: add and remove | Profile > Skills |
| Education: change, add, remove | Profile > Education |
| Experience: change, add, remove, one bullet per line | Profile > Experience |
| Projects: change, remove | Profile > Projects. Better: add one |
| What the form doesn't edit is kept | The same. Better: a save made somewhere else is not overwritten |

## Inbox (`inbox.py`, removed)

| Streamlit | Web app |
|---|---|
| Applications to decide on, best score first | Inbox, by what there is to do |
| Needs review, or validated | How many points need your eye |
| Why it matched, and the gaps | Inbox > Match |
| Unverified words and numbers | Marked in the text, with a note beside it |
| Names from the job description, apart | Marked in another way, with its own note |
| Unsupported claims, and why | A note beside the paragraph, with the checker's reason |
| Supported claims, with the quote | "N claims match your profile" |
| Letter and resume bullets, flagged ones marked | Letter, and Resume changes. Better: beside your original bullets |
| Both files, before deciding | After approving, see [5](#not-built) |
| Link to the posting | "Open the job posting" |
| Approve, decline with a reason, edit, keep flagged text | The same. Better: unsaved text is kept, and merged with a newer version |
| "Recorded; the worker is applying it" | The same, live |
| Decisions that did not finish, with the error, and Retry | Inbox > Did not finish |
| Follow-ups due, with the state of the email draft | Inbox > Time to follow up, and the job in the tracker |
| Today's token budget, and how many tasks wait for it | Agent > Right now |
| What the agent remembers: kind, value, weight, on or off | Agent > What it learned |
| The decisions behind a learned one | "Why?", as links to the applications instead of approval and event numbers |
| Add, edit, switch off and on, delete | The same. Better: a learned one says that it can be learned again |

## Not built

For you to decide. None of them loses data.

1. **A filter for several companies at once.** The search finds one company by
   its name. The API would need a new parameter.
2. **Only a resume, or only a letter, for a job.** The agent drafts both,
   checks both and puts them in the Inbox. One without the other would be a
   second kind of application that the approval step doesn't know. The command
   line still does it: `python -m backend.resume_engine.resume_tailor --rank 1`.
3. **A count for every status in the tracker** (saved, approved, rejected,
   declined, expired). The design has a sentence instead ("You applied for 5
   jobs. One led to an interview."), and the groups show the rest.
4. **How sure the parser was, at any later time.** The number is about the
   reading of a file. After you corrected the page it says little, and
   "Resume check" takes over.
5. **Both files before you approve.** The Inbox shows their whole text, and
   the files are offered once you approved. `GET /v1/applications/{id}/artifacts/{kind}`
   serves them earlier too.
