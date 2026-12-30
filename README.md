# Calories
Personal calorie tracker: a web app with no build step. Food data lives in the browser (IndexedDB), never in this repo.

- `js/core.js` pure logic, `js/db.js` storage, backups and restore, `js/ai.js` Gemini, `js/sync.js` optional Firebase sync, `js/app.js` screens
- `data/usda.json` is built by `tools/build_usda.py` from USDA FoodData Central (SR Legacy 2018-04, FNDDS 2024-10-31)
- Tests: `npm test`. Run locally: `python -m http.server 8765`

## Data rules
- Never physically delete foods or entries; set `deleted: true`.
- Database upgrades in `js/db.js` only add stores. Never rename the database (`calorie-app`).
- The data belongs to the web address. Moving the app to another address needs an export and restore, or sync.
- Bump `CACHE` in `sw.js` when `data/`, `vendor/` or `icons/` change.

## Turning on sync
1. Create a Firebase project on the free Spark plan, with a Firestore database and Google sign-in.
2. Publish `firestore.rules` in Firestore > Rules, and add the app's domain under Authentication > Settings > Authorized domains.
3. Paste the web app config into `firebase-config.js`.

Third party: ZXing (`vendor/zxing.LICENSE`), Open Food Facts (ODbL).
