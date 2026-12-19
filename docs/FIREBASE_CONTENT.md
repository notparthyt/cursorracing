# Firebase content database

The site is currently exported as a static Next.js site for GitHub Pages. Its Press & Media page, What's New panel and
Career entry are present in the static site. Cloud Firestore is prepared for published editorial entries in the root
`siteContent` collection; the static files remain the fallback until a Firebase project and web app are connected.

## Content documents

Each document in `siteContent` should have:

- `kind`: `press`, `update` or `career`
- `published`: boolean; public queries must include `where("published", "==", true)`
- `publishedAt`: Firestore timestamp used for newest-first ordering
- `title`: short public heading
- `summary`: plain text description
- `url`: optional HTTPS link
- `imageUrl`: optional HTTPS image URL

Use Firestore documents as public editorial content only. Do not put credentials, private submissions, account data or
unpublished drafts in a public document. Firestore rules deny all other collections and deny client writes unless the
signed-in Firebase Auth token has the server-assigned `admin: true` claim. Admin SDK tools bypass Firestore rules, so
keep service-account credentials outside this repository and GitHub Pages build.

## Provision and deploy with Firebase CLI

1. Create or choose the Firebase project and register a Web app in that project.
2. Sign in with the Google account that owns the project: `npx firebase-tools login`.
3. Select it for this checkout: `npx firebase-tools use --add`.
4. Create the default Firestore database with the region you choose in the Firebase console or with
   `npx firebase-tools firestore:databases:create (default) --location <region> --project <project-id>`.
5. Deploy the committed rules and index: `npx firebase-tools deploy --only firestore --project <project-id>`.

Choose the Firestore location before creating the database; it cannot be changed in place. Never deploy until the
project ID and region are confirmed. Firebase web configuration is public client configuration, not a secret, but the
Firestore rules remain the actual access control. If the static site later reads Firestore directly, add the Firebase
Web SDK and configure its public app values in the Pages build. Do not add an Admin SDK or service-account key to the
browser bundle.
