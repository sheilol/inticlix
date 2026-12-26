# Nexora Careers

Mobile friendly careers site for hands-on and trade roles. Built with React, Vite, Firebase Authentication, Cloud Firestore, and Firebase Storage.

## Routes

- `/` — search open jobs
- `/apply` — enter details, sign in or create an account, then upload a required CV
- `/login` — sign in for administrators or candidates
- `/dashboard` — signed-in candidate applications linked to their account
- `/admin/applications` — administrator application inbox and status updates
- `/admin/jobs` — current job openings

## Firebase setup

1. Create a Firebase project at https://console.firebase.google.com and register a Web App.
2. Enable **Authentication → Sign-in method → Phone** for workers and **Email/Password** for administrators. Enable Google or Facebook only if you plan to offer those optional sign-in methods.
3. Under **Authentication → Settings → Authorized domains**, add your local and deployed domains.
4. Create a **Cloud Firestore** database and enable **Storage**. Create the default Storage bucket, then copy its bucket name from Firebase Console → Storage.
5. Copy `.env.example` to `.env.local`, then add the Firebase Web App values, including `VITE_FIREBASE_STORAGE_BUCKET`. Set `VITE_ADMIN_EMAILS` to your administrator email address (comma separated if needed). Restart Vite after changing environment variables.
6. The included `firestore.rules` is already synchronized with the administrator email in your local `.env.local`. Publish those rules from **Firestore → Rules** in the Firebase console. If you change admin emails later, update the email list in both places.
7. In **Authentication → Users**, create the administrator account with that email and sign in at `/login`. The admin link is in the footer, or open `/admin/applications` directly.

Worker application submission now verifies the phone before saving. A CV is optional. Publish `firestore.rules` in Firestore → Rules and `storage.rules` in Storage → Rules. Applicants can upload and read their own CVs; the configured admin and the applicant can read a CV. The admin inbox opens available CVs and allows status updates.

The admin email appears in frontend configuration for route navigation, while Firestore rules independently protect application data. Publish both rulesets and deploy the callable Cloud Function before collecting real applicant information. Returning workers can use phone OTP login; administrator login remains email/password.

## Run locally

```sh
npm install
npm run dev
```




## Worker phone verification and secure application submission

Worker applications now follow this flow: application details → Firebase phone OTP → optional CV/work video or additional details → submit. Phone numbers are treated as the unique applicant identity: one application per verified phone number, regardless of job role. Returning workers can use **Phone login** or their saved email address on the sign-in page. Email OTP verification during email/password signup is optional.

### Firebase setup before deployment

1. In Firebase Console → Authentication → Sign-in method, enable **Phone**. Configure the SMS region policy to allow the countries you serve (India if recruiting in India), and add the production hostname under Authorized domains.
2. Confirm Firebase Authentication SMS quotas/billing and test OTP delivery with Firebase test phone numbers before using real SMS.
3. In Firebase Console → Functions, ensure the project is on the Blaze plan and that Cloud Functions can deploy in `asia-south1`.
4. Ensure the admin email in `VITE_ADMIN_EMAILS` matches the allowlisted admin email in both `firestore.rules` and `storage.rules`.
5. Before launch, backfill uniqueness keys for historical applications. From the `functions` directory, authenticate Application Default Credentials for the Firebase project (for example, `gcloud auth application-default login`, with `GOOGLE_CLOUD_PROJECT` set), then run `npm run backfill-application-keys`. Review the reported `duplicateRecords` and resolve any same-phone legacy records manually.
6. Set `VITE_FUNCTIONS_REGION=asia-south1` in the frontend environment if you deploy the callable function in a different region.
7. To enable optional email OTP verification at signup, configure an SMTP account using Firebase Functions secrets. Run each command from the project root and enter the value when prompted:

   ```bash
   firebase functions:secrets:set SMTP_HOST
   firebase functions:secrets:set SMTP_PORT
   firebase functions:secrets:set SMTP_USER
   firebase functions:secrets:set SMTP_PASS
   firebase functions:secrets:set SMTP_FROM
   ```

   `SMTP_FROM` must be a sender address authorized by your SMTP provider. The signup checkbox remains optional; without the SMTP secrets, email/password signup still works when OTP is not selected.

8. Install the Functions dependencies and deploy from the project root:

   ```bash
   cd functions && npm install && cd ..
   firebase deploy --only functions,firestore:rules,storage
   ```

9. Deploy the frontend as usual after setting the `VITE_FIREBASE_*` values in the hosting environment.

### Security model

- Application creation goes through `submitApplication`, which requires a Firebase-authenticated user whose verified `phone_number` claim matches the application phone. Applicants can edit their own details and admins can manage job openings and application records under the Firestore rules.
- The callable function validates fields and any uploaded CV, then uses a Firestore transaction to create the application and a private SHA-256 phone uniqueness key atomically.
- The uniqueness key is based on the verified phone only, so a person cannot create a second application for another job using the same number.
- Firestore rules deny all client access to `applicationKeys` and all direct application creation. Admin email access is retained for the existing recruitment dashboard.
- CV upload remains optional. Uploaded CVs are limited to PDF/Word files up to 10 MB and remain under the authenticated user's Storage folder.

### Existing applications

The callable checks legacy `applications` records against their existing `phone` values and `phoneE164` field before creating a new record. Older records with inconsistent phone formatting may need a one-time normalization/backfill before launch to guarantee duplicate detection across every historical format. The first successful new application also creates the permanent unique phone key.


### Cloud Functions runtime

This project uses Node.js 22 for Firebase Cloud Functions. Node.js 20 was decommissioned by Google Cloud on 2026-10-30. Install Node.js 22 (22.12 or later recommended) locally before installing dependencies and deploying. The runtime is configured in `functions/package.json` under `engines.node`.
