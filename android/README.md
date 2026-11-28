# Android wrapper (Trusted Web Activity)

Shamba Sokoni ships to Play as a **Trusted Web Activity (TWA)**: a thin native shell that opens the live site in Chrome with no address bar. There is no second codebase to keep in sync — the app *is* the site.

Scaffolding here is [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap) based, which is the path Google maintains for TWAs.

> ⚠️ The AAB **cannot be built in this workspace** — there is no JDK or Android SDK here, and it should not be: the signing key must never live in a shared environment. Build it on your machine or in CI (see §6).

---

## 1. Prerequisites (on your machine)

| Tool | Version | Check |
|---|---|---|
| Node.js | ≥ 20 | `node -v` |
| JDK | 17 | `java -version` |
| Android SDK | platform **36**, build-tools 36.x | `sdkmanager --list` |
| Chrome | current | — |

Bubblewrap can install the SDK for you if you let it; otherwise set `ANDROID_HOME`.

```bash
npm i -g @bubblewrap/cli
bubblewrap doctor      # verifies JDK + SDK are found
```

---

## 2. Confirm the manifest matches the real domain

`android/twa-manifest.json` is already pointed at the production domain **`shambasokoni.com`**:

| Field | Value | Note |
|---|---|---|
| `host` | `shambasokoni.com` | must stay the exact host the site is served from over HTTPS |
| `iconUrl`, `maskableIconUrl`, `webManifestUrl`, `fullScopeUrl` | `https://shambasokoni.com/...` | same host, absolute URLs |
| `packageId` | `ke.co.seedpro.shambasokoni` | your final application id — **permanent**, Play will never let you change it |

A `packageId` you already published to Play can never be reused, so decide it once. If the domain ever changes, update all five fields and re-run `bubblewrap update`.

---

## 3. Create the signing key (once, keep it forever)

Losing this key means you can never update the app — only publish a brand-new listing under a new package id.

```bash
cd android
keytool -genkeypair \
  -dname "CN=SeedPro Africa Ltd, OU=Mobile, O=SeedPro Africa Ltd, L=Murang'a, C=KE" \
  -alias android -keyalg RSA -keysize 2048 -validity 10000 \
  -keystore android.keystore
```

`android/.gitignore` already excludes `*.keystore`, `*.jks` and build output — keep it that way. Back the keystore and its passwords up somewhere private (password manager + offline copy). Consider Play App Signing so Google holds the app-signing key and you only keep the upload key.

---

## 4. Build the bundle

```bash
cd android
bubblewrap build
```

Outputs `app-release-bundle.aab` (upload this) and `app-release-signed.apk` (sideload for a quick look). Bubblewrap writes/refreshes `twa-manifest.json`; `bubblewrap update` picks up a new `startUrl`, icon or version.

Version bumps for each Play release:

```bash
bubblewrap update --appVersionName 1.0.1 --appVersionCode 2
```

`appVersionCode` must strictly increase on every upload.

---

## 5. Digital Asset Links — the step people forget

Without it the app opens with a Chrome address bar and Play's "desktop-quality/full-screen" expectation fails.

```bash
keytool -list -v -keystore android.keystore -alias android | grep SHA256
```

Paste that fingerprint into [`public/.well-known/assetlinks.json`](../public/.well-known/assetlinks.json), replacing `REPLACE_WITH_SHA256_OF_YOUR_SIGNING_CERT`, then deploy the site. Verify with Google's [Statement List Generator and Tester](https://developers.google.com/digital-asset-links/tools/generator) — it must report **verified** for `ke.co.seedpro.shambasokoni`.

The file must be reachable at `https://shambasokoni.com/.well-known/assetlinks.json` with `Content-Type: application/json`. If you use Play App Signing, use the **app-signing** SHA-256 from Play Console → Release → Setup → App signing (not your upload key).

---

## 6. Building in CI (recommended)

GitHub Actions, roughly:

```yaml
- uses: actions/setup-java@v4
  with: { distribution: temurin, java-version: '17' }
- uses: android-actions/setup-android@v3
- run: npm i -g @bubblewrap/cli
- run: bubblewrap build --skipPwaValidation
  env:
    BUBBLEWRAP_KEYSTORE_PASSWORD: ${{ secrets.KEYSTORE_PASSWORD }}
    BUBBLEWRAP_KEY_PASSWORD: ${{ secrets.KEY_PASSWORD }}
```

Store `android.keystore` as a base64 secret and decode it in a step. Never commit it.

---

## 7. Play Console checklist

| Item | Status / action |
|---|---|
| Developer account | **$25 one-time**; personal vs organisation decides the testing gate below |
| App content: Privacy policy URL | `https://shambasokoni.com/privacy.html` — page is in this repo |
| App content: Data safety form | Declare phone number, name, address, photos, payment info; state data is encrypted in transit and deletable |
| App content: Account deletion | Play requires a deletion route if accounts exist → `https://shambasokoni.com/privacy.html#7` (the "Deleting your account" section) |
| Content rating | Complete the questionnaire (business/marketplace, no user-to-user abuse) |
| Target API level | **API 36** — required for new apps and updates since 31 Aug 2026 |
| Upload format | `.aab` only |
| Testing gate | Personal accounts created after 13 Nov 2023 need **12 testers opted in for 14 continuous days** before production access |
| Store listing | 512×512 icon, 1024×500 feature graphic, ≥2 phone screenshots, short + full description |
| Subscription | The premium farmer tier is a **digital good** → if sold inside the Android app it must use **Google Play Billing**, not M-Pesa. M-Pesa may stay for physical produce orders. |

---

## 8. Known gaps before the first upload

- **No in-app sign-in UI.** The site's Sign In button opens the app shell; there is no phone-OTP screen wired to `otpcodes` yet. A TWA whose main journey is a dead end can fail Play's minimum-functionality review.
- **No account deletion in the app.** The privacy page documents the request route (WhatsApp), which satisfies the policy *link*, but a self-serve path is safer.
- **Premium billing** — see the row above; decide before submitting rather than after rejection.
- **Thin-wrapper risk.** Google rejects apps that are "just a website". The TWA earns its place through the WhatsApp bot, farm logs, plant scanner and orders — make sure the first screen shows those, not a marketing page.

---

## 9. Local test without Play

```bash
bubblewrap build
adb install -r app-release-signed.apk   # needs a device/emulator with Developer options
```

Or `bubblewrap install` to run it straight onto a connected device.
