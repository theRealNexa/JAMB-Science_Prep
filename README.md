# JAMB Prep

A multi-subject JAMB practice app: study mode, timed mock sets, bookmarks, a missed-questions list, daily streaks and a Need-to-Know reference tab. Plain HTML, CSS and JavaScript. No framework and no build step.

**Live:** https://jambcbtprep.vercel.app/

## Features

- **Departments.** Students pick Science, Art or Commercial. Mathematics and English are for everyone; other subjects follow the department.
- **Study mode.** Go at your own pace and see the answer and explanation straight after each question.
- **Timed mode.** A random set balanced across the chosen subjects, with one countdown. Answers are revealed at the end.
- **Topic filters** within each subject.
- **Question navigator**, plus keyboard shortcuts: `A`–`D` or `1`–`4` to answer, `←` `→` to move.
- **Saved questions** and a **missed-questions list** (from timed sets).
- **Score breakdown** by topic and the last 20 attempts.
- **Daily streak**, counted on the student's local calendar day.
- **Need-to-Know tab** with a glossary and quick facts (Biology so far).
- Light and dark themes follow the system setting.

## Content status

| Subject | Department | Questions |
|---|---|---|
| Mathematics | everyone | 300 (15 topics × 20) |
| Chemistry | Science | 150 (Stoichiometry, Gas Laws, Kinetic Theory) |
| English | everyone | none yet |
| Biology | Science | 39 (Classification & Diversity, Evolution & Adaptation, Plant Biology, Human Physiology, Nutrition, Ecology, Genetics), plus a glossary |
| CRS | Art | 80 (Patriarchs & the Exodus, Judges, Kings & Kingdoms, Prophets, Life & Ministry of Jesus, Acts & the Early Church, Letters of Paul & Christian Living) |
| Government | Art | 132 (Concepts & Forms of Government, Parties, Elections & Public Opinion, Pre-Colonial & Colonial Administration, Nigerian Political History & Constitutions, Public Administration, Foreign Policy & International Organisations) |

Subjects with no questions appear as "soon" and can't be selected.

## Project structure

```text
index.html            page, styles, Firebase config
app.js                all app logic
questions/*.js        one question bank per subject
glossary/biology.js   Need-to-Know content
```

Questions are loaded as plain `<script>` tags and registered in the `SUBJECTS` array at the top of `app.js`.

## Adding questions

Add objects to the right file in `questions/`:

```js
{
  topic: "Quadratic Equations",   // used for filtering
  q: "Question text...",
  options: ["A", "B", "C", "D"],  // exactly four
  correct: 1,                     // 0-based index of the right option
  explain: "Worked explanation shown after answering."
}
```

`subject` is filled in automatically. All text is escaped before display, so `x < 3` and `a & b` are safe to write as-is. HTML tags are shown literally, not rendered.

Subjects with questions from several exam years keep them all in the one subject file, with a comment header (for example `// ─── SET 2 ... ───`) marking where each set begins.

**Question ids are stable.** Each id is derived from the subject and question text, so you can reorder or insert questions freely without breaking students' saved bookmarks and missed lists. The one rule: **editing a question's text gives it a new id**, which drops it from anyone's saved lists. To fix a typo without that, give the question an explicit `id: "chem-stoich-001"` field first.

To add a subject: create `questions/<subject>.js` declaring `const <SUBJECT>_QUESTIONS = [...]`, add its `<script>` tag in `index.html`, and add one entry to `SUBJECTS` in `app.js`.

## Data and privacy

Progress is stored in the browser (`localStorage`), and **the app also syncs to Firebase Firestore**:

- Collections: `attempts`, `bookmarks`, `missed`, `streaks`, `profiles`.
- Each record includes the student's **name and department**.
- Vercel Analytics is also loaded.

The sign-up dialog tells students this. The Firebase config in `index.html` is public by design, so **access control is entirely your Firestore security rules**. Review them: they should allow create-only writes with field validation, and no public reads. Read the data through an authenticated admin path instead, such as the Firebase console or an Admin SDK service, never a client using this public key.

## Run and deploy

Open `index.html` in a browser, or serve the folder with any static host (Vercel, Netlify, GitHub Pages). There is nothing to build.

## Storage keys

`jamb-quiz-history-v2`, `jamb-streak-v1`, `jamb-bookmarks-v2`, `jamb-missed-v2`, `jamb-username-v1`, `jamb-dept-v1`. Bookmarks and missed lists saved by older versions (index-based ids) are migrated automatically on first load.

## License

Personal / educational use.