# Life Tracker • Product vision

**Step 1 · Draft for Keng’s review**

The name should include Keng and feel playful and personal. Life Tracker is a working title.

Life Tracker helps Keng decide what to do next, put the phone down and get started. A good evening leaves room for learning, family, games and novels. The app succeeds when choosing a next step takes less effort, even after a long commute.

## Why now

Morning scrolling can take over before the day has a direction. By evening, deciding what to study can use up the energy left for studying. Keng wants to return to regular coding, reading, meditation, journaling and exercise while growing from a junior frontend developer toward full-stack work.

## A day worth designing for

| Moment | What should feel easy |
| --- | --- |
| Morning | Check the routine and choose whether to lift. Aim for three sessions per week on flexible days. Evening workouts have been hard to sustain. |
| Office evening, around 10 pm | With roughly two hours before bed, see one concrete coding step. A short session can still leave time for a novel or a game. |
| Work-from-home evening, around 8 pm | Aim for about an hour of learning and keep going if interested. Leave the rest of the evening open. |
| Day off | Choose freely. Weekend routines are still open for discussion. |

These are examples, not calendar rules. Reading for enjoyment counts. When there is a book underway, Keng aims for about 30 minutes. No streak penalties, missed-day debt or pressure to fill every free minute.

## Approaches and decisions

| Choice | Reason and trade-off |
| --- | --- |
| Flexible next action over a fixed timetable | Energy varies. Keep one visible priority that Keng can change. A preplanned list of development tickets helps Keng resume coding. Building a ticket manager into Life Tracker is outside the first version. |
| Start on iPhone with local data | Keng is the only user. Opening the app should require no sign-up or network. The trade-off is no automatic transfer or desktop sync. |
| Defer a separate desktop dashboard | The original roadmap proposed one Expo app for phone and web. A shared interface would reduce maintenance. Keng now wants desktop entry and monitoring, which may justify a separate Next.js dashboard. Confirm that choice when desktop work starts. |
| Keep the core usable without AI | Ordinary code handles totals and progress. Optional explanations or suggestions can wait. This keeps the daily routine independent of network availability and spending. |

## First useful release

Design Today first. Start with one sample habit, one task input and one editable priority with its next action. An example is “Open the habits component and write a test for unchecking it.”

Expand that slice to cover the following before the one-week trial.

- Check and undo stretching, meditation, reading and journaling. Start each local day with fresh checkmarks and preserve prior history.
- Add, complete, edit and delete one-off tasks separately from habits. Keep unfinished tasks available tomorrow.
- Choose or change one priority and its next step. Keng decides what is realistic today.
- Record and undo lifting sessions toward three per week. A future detailed workout log must avoid counting the same session twice.
- Reopen the app offline and find the same saved records. I propose starting the trial with fictional records if necessary. Use real records only after a successful backup and restore test.

## How we will judge it

After a week, revisit one office evening and one work-from-home evening. Could Keng start without rebuilding a plan? Was it easy to adjust the priority? Did the app leave time for rest? If opening it became another chore, simplify Today before adding modules.

**Proposed engineering checks**

- Compare one week and five years of fictional records on the iPhone 14. Measure time to first interaction, checkmark response and history scrolling. Agree on performance thresholds after a baseline. Load only relevant records and page older history.
- Before trusting important data to the app, export a backup, restore it into a clean test installation and compare records. Decide retention separately for each feature. Never assume older records can be deleted.
- Target at most US$3 per month across online services. A proposed AI cutoff of US$2.40 leaves a buffer if other services remain free. No paid service is approved by this target. Discuss standalone distribution costs separately.

## How we will build and learn

Use the existing Expo, React Native and TypeScript project. Preview on iPhone with Expo Go. SQLite is a candidate for local storage. Keep storage choices separate from rules such as weekly workout counting. Leave library choices and folder layout to the architecture discussion.

Compare tools against real needs and relevance to Keng’s work. Explore reusable design patterns together. Practice frontend logic, styling, state and testing first. Introduce backend concepts gradually. Use English for stand-ups and reviews, with occasional language feedback.

After planning, keep a Markdown tracker with small feature tickets, learning goals, checks and a place to resume. Offer a lighter task when energy is low. Keng gets first try at core logic with hints and review. Mark work complete after verification.

## Later decisions

Busy Day mode, a timer, inbox, reflection and history come after the trial. Detailed workouts, notes, journals, THB budgets and nutrition can follow. Photos have no current use case. Focus Lock remains a separate project.

Before connecting the dashboard, decide how to verify the owner, sync changes and handle offline edits. Before adding AI, decide what selected data may leave the device. Keep private records out of requests by default.

**Resume here** — Review this vision, then define the smallest Today flow and its acceptance checks before choosing a visual direction. Record changes to these decisions with the reason they changed.
