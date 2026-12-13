# Customer app notifications

Set `CUSTOMER_FIREBASE_SERVICE_ACCOUNT_JSON` as a server-only secret. Use a service account with Firebase Cloud Messaging send permission in the Firebase project that contains `com.prakashelectronics.shop`. `CUSTOMER_FIREBASE_PROJECT_ID` defaults to `prakash-electronics`. The server also supports the existing Firebase variables when those credentials belong to the matching customer project. Credentials for a different staff project do not activate customer sends.

The app subscribes to `prakash_announcements` after notification permission is granted. Category, service and banner announcements are public. A category is announced when its first active catalog product is published, including the Wiring Accessories catalog. A service or banner is announced when first published. Banner editors can set the notification text and include the banner image.

Checkout and repair submissions with a verified customer app session link their private events to that account. Verified WhatsApp-origin submissions also resolve their app account. Direct deliveries are data-only, scoped to the installation and its current binding, and revoked on logout. Guest submissions without verified ownership do not create private sends.

The server stores each event once, retries provider failures, and removes expired registrations. Run `node --test server/tests/customerPush.test.js` from the repository root to verify targeting without dispatching live pushes.
