# Standards

Every agent reads this file. The rules marked **(checked)** are also enforced by a script or a GitHub setting, so an agent that ignores them is stopped.

1. The site is React built with Vite and TypeScript. Do not add another framework or any new package. **(checked: patch check)**
2. Every color comes from a token in `src/tokens.css`. Never write a raw color anywhere else. **(checked: `npm run lint`)**
3. Normal text has a contrast ratio of at least 4.5 to 1 against its background. When a background changes, check the text on it.
4. Make the smallest change that meets the ticket. Do not rename, reformat or tidy unrelated code. **(checked: size limit)**
5. Production code lives in `src/`. Tests live in `tests/`. The coding agent edits only `src/` and the QA agent edits only `tests/`. **(checked: patch check)**
6. Never weaken or delete a test to make it pass. **(checked: changed tests are listed on the pull request)**
