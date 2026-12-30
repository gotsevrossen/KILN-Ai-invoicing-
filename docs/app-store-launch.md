# Putting KILN on the App Store

Written Dec 30, 2026. Do the steps in order; each one needs the ones before it. The code side is done. What's left needs your accounts, your bank details, or your computer.

**Rule for keys:** never paste a secret key into the app, a chat, or a file in this folder other than `supabase/.env`. Server secrets go in the Supabase dashboard (Edge Functions → Secrets).

## 1. Accounts and paperwork (start first, these take days)

- [ ] **Apple Developer Program** ($99 a year). Your name shows as the seller unless you enroll as a company.
- [ ] App Store Connect → Business: accept the **Paid Apps agreement** and fill in bank and tax details. Until this says Active, subscriptions don't load in the app.
- [ ] Apply for Apple's **Small Business Program** (Apple takes 15% instead of 30%).
- [ ] **A domain and an email sending service** (Resend is the current pick). Supabase's built-in email only reaches your own team, so without this **no customer can confirm their account**. Set it up in Supabase → Authentication → SMTP, then sign up with an outside address to check it. KILN's own invoice emails use the same service: add the server secrets `KILN_RESEND_API_KEY` (a key that may send **and** read email status) and `KILN_INVOICE_FROM_EMAIL`, or the "Email" button on an invoice always fails. After step 2, send one invoice email to an outside address.
- [ ] **Move Supabase to a paid plan** before real customers use it. The free plan pauses a project after a week without use and has no automatic backups.
- [ ] Have a lawyer read the Privacy Policy and Terms (`mobile/src/legal/`). They now match what the app does, but nobody with a license has checked them.

## 2. Update the server

From the repository folder. **Take a backup first** (Supabase dashboard → Database → Backups on the paid plan, or `npx supabase db dump` for the structure and again with `--data-only` for the contents).

1. `npx supabase migration list` shows what's missing. Expected: `20261122130000` (subscriptions), `20261203120000` (analytics), `20261230120000` and `20261230130000` (launch fixes).
2. `npx supabase db push --include-all`. `--include-all` is needed because two of them are older than ones already applied. This order was tested and gives the same database as the normal order. The paywall is still off after this.
3. `npx supabase functions deploy ai job-cleanup pay payments stripe-webhook estimate-access subscriptions`
4. Removing paid jobs and deleted accounts on time: add `KILN_CLEANUP_TOKEN` to the function secrets, add the matching Vault values, and run `scripts/enable-job-cleanup.sql`. Without it, accounts people delete are never erased, which the Privacy Policy promises.
5. `powershell -ExecutionPolicy Bypass -File scripts\deploy-pay-page.ps1`. Then open https://kiln.expo.app/privacy, `/terms` and `/delete-account` signed out. Apple opens these.
6. `node scripts/publish-languages.mjs --target hosted` (dry run), then with `--yes`.

Do steps 2, 3 and 5 on the same day. The new app needs the new server.

## 3. Real customer payments (Stripe)

- [ ] Finish Stripe's Connect sign-up in live mode.
- [ ] Set the live `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY`, and remove `KILN_STRIPE_TEST_CHECKOUT`.
- [ ] Make a **live** webhook for connected accounts at `https://ssjshfjkkgcqjvvsjsnk.supabase.co/functions/v1/stripe-webhook` with nine events, and save its secret as `STRIPE_WEBHOOK_SECRET`:
  `payment_intent.processing`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`.
- [ ] Connect your own business and pay yourself a real $1 invoice by card, Apple Pay and bank. Refund one and check that KILN shows it.

## 4. Subscriptions in App Store Connect

First register the ID `com.rosseng.kiln` at developer.apple.com → Certificates, Identifiers & Profiles → Identifiers (turn on In-App Purchase). Then create the app with that bundle ID in App Store Connect, and set the app's own price to **Free** (the subscription is the paid part) and pick the countries. Then Subscriptions → a group named **KILN** with six products. In the group, the biggest team is level 1.

| Level | Product ID | Length | Price |
|---|---|---|---|
| 1 | `kiln_team_7_plus` | 1 month | $9.99 |
| 1 | `kiln_team_7_plus_yearly` | 1 year | $99.99 |
| 2 | `kiln_team_4_6` | 1 month | $7.99 |
| 2 | `kiln_team_4_6_yearly` | 1 year | $79.99 |
| 3 | `kiln_team_1_3` | 1 month | $5.99 |
| 3 | `kiln_team_1_3_yearly` | 1 year | $59.99 |

- [ ] The **group** itself also needs a display name (KILN) in English and Spanish.
- [ ] Each product: a name and description in English and Spanish, a review screenshot of the subscribe screen, and an introductory offer of **14 days free** for new subscribers.
- [ ] Turn on **Billing Grace Period**.
- [ ] Create an **In-App Purchase key** and download it for RevenueCat.
- [ ] After step 5, paste RevenueCat's **App Store Server Notifications** address into App Store Connect → App Information, so cancellations and refunds reach KILN right away.

The app shows the price and free days that the store sends, so a change here needs no app update.

## 5. RevenueCat

- [ ] A project with the iOS app and the In-App Purchase key.
- [ ] One entitlement named exactly `kiln_pro`, attached to all six products.
- [ ] One offering, marked **current**, with six packages, one per product.
- [ ] Webhook to `https://ssjshfjkkgcqjvvsjsnk.supabase.co/functions/v1/subscriptions` with an Authorization value of 32 or more random characters. Send sandbox events too.
- [ ] Server secrets: `REVENUECAT_SECRET_KEY` (a secret key that works with API v1) and `REVENUECAT_WEBHOOK_AUTH` (the same text as the webhook). Leave `KILN_REVENUECAT_SANDBOX` empty: **Apple's reviewers pay with test purchases**, and `false` would lock them out.

## 6. Build it

From `mobile/`. The build stops with a clear message if one of these is missing or wrong:

```
npx eas-cli env:create --environment production --name EXPO_PUBLIC_SUPABASE_URL --value https://ssjshfjkkgcqjvvsjsnk.supabase.co --visibility plaintext
npx eas-cli env:create --environment production --name EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY --value <publishable key> --visibility plaintext
npx eas-cli env:create --environment production --name EXPO_PUBLIC_REVENUECAT_IOS_KEY --value <appl_... key> --visibility plaintext
npx eas-cli build -p ios --profile production
npx eas-cli submit -p ios --profile production
```

The version is 1.0.0, from `mobile/app.json`. Raise it by hand for each release; the build number goes up by itself.

## 7. Try it on real iPhones (TestFlight)

None of this could be checked without a phone:

- [ ] Sign up with an outside email, confirm it, and finish setup.
- [ ] Subscribe (free on TestFlight) with an account you make **after step 2**. Accounts from before then have free access and show no Subscribe button. Then close and reopen, restore, move to a bigger and a smaller plan, cancel.
- [ ] Voice notes, camera, photos, Face ID lock, light and dark mode, and the largest text size.
- [ ] Scan a receipt. Then turn KILN's AI off and add one by hand.
- [ ] Airplane mode: add hours and a photo, reconnect, and check that both arrive.
- [ ] Estimate, signature, deposit, change order, invoice, payment, all on another person's phone.
- [ ] A crew member joins, logs hours and sees no prices.
- [ ] Delete an account, sign back in, and keep it.
- [ ] Sign out and sign in as someone else: nothing from the first person shows.

## 8. Turn the paywall on

Only after a test purchase has opened KILN on a real phone. It must be on before you submit, or the reviewer can't find the subscription.

Run `scripts/enable-subscriptions.sql` in the Supabase SQL editor. Everyone already using KILN gets 30 more free days. The same file says how to switch it off again.

## 9. Send it to Apple

On the version page, add the build **and attach all six subscriptions**. The first ones must be reviewed together with the app.

### Listing (English)

- **Name:** KILN: Invoices for Trades
- **Subtitle:** Estimates, receipts, get paid
- **Category:** Business. Second: Productivity.
- **Keywords:** `invoice,estimate,contractor,plumber,handyman,electrician,receipt,quote,job,change order,lawn,bill`
- **Promotional text:** Turn what happened on the job into a finished invoice. Snap the receipt, say what you did, send it, get paid.
- **Description:**

> KILN is invoicing for plumbers, handymen, electricians, lawn care and other small trades. It turns what happens on a job into a professional invoice, so you aren't doing paperwork at night.
>
> ON THE JOB
> • Snap a receipt and pick which job each item is for
> • Say or type what you did, and confirm it with one tap
> • Log hours, take before and after photos, add notes
>
> ESTIMATES AND CHANGE ORDERS
> • Build an estimate from your own price list. KILN never makes up a price
> • Your customer signs on their phone or yours
> • The customer wants something extra? Write it up and get it signed on the spot
>
> GET PAID
> • Send a private link by text or email
> • Customers pay by bank, card, Apple Pay or Google Pay into your own Stripe account
> • Record cash and checks, collect deposits, and see who's late
>
> YOUR CREW
> • Crew members add hours, photos and receipts from their own phones
> • They see prices only if you let them
>
> English and Spanish, for you and for each customer.
>
> KILN's AI helpers are optional. KILN asks before it sends anything to them, and nothing reaches a customer until you approve it.
>
> KILN is a subscription. The price depends on your team size and is shown before you buy. New subscribers may get a free trial. Payment is charged to your Apple Account, and it renews automatically unless you cancel at least 24 hours before the period ends. Manage or cancel it in your Apple Account settings.
>
> Terms: https://kiln.expo.app/terms
> Privacy: https://kiln.expo.app/privacy

### Listing (Spanish, Mexico)

- **Name:** KILN: Facturas para oficios
- **Subtitle:** Presupuestos, recibos y cobros
- **Keywords:** `factura,presupuesto,contratista,plomero,electricista,recibo,cotizacion,trabajo,jardineria,cobrar`
- **Promotional text:** Convierte lo que pasó en el trabajo en una factura lista. Toma foto del recibo, di lo que hiciste, envíala y cobra.
- **Description:**

> KILN es facturación para plomeros, electricistas, jardineros, reparaciones y otros oficios. Convierte lo que pasa en un trabajo en una factura profesional, para que no hagas papeleo de noche.
>
> EN EL TRABAJO
> • Toma foto del recibo y elige para qué trabajo es cada artículo
> • Di o escribe lo que hiciste y confírmalo con un toque
> • Anota horas, toma fotos de antes y después, agrega notas
>
> PRESUPUESTOS Y ÓRDENES DE CAMBIO
> • Haz un presupuesto con tu propia lista de precios. KILN nunca inventa un precio
> • Tu cliente firma en su teléfono o en el tuyo
> • ¿El cliente quiere algo más? Escríbelo y que lo firme ahí mismo
>
> COBRA
> • Envía un enlace privado por mensaje o correo
> • Tus clientes pagan por banco, tarjeta, Apple Pay o Google Pay a tu propia cuenta de Stripe
> • Registra efectivo y cheques, cobra depósitos y ve quién está atrasado
>
> TU EQUIPO
> • Tu equipo agrega horas, fotos y recibos desde su propio teléfono
> • Solo ven precios si tú lo permites
>
> En inglés y español, para ti y para cada cliente.
>
> Las funciones de IA son opcionales. KILN pide permiso antes de enviarles algo, y nada llega a un cliente hasta que lo apruebes.
>
> KILN es una suscripción. El precio depende del tamaño de tu equipo y se muestra antes de comprar. Los suscriptores nuevos pueden tener una prueba gratis. Se cobra a tu cuenta de Apple y se renueva automáticamente a menos que canceles al menos 24 horas antes de que termine el periodo. Adminístrala o cancélala en los ajustes de tu cuenta de Apple.
>
> Términos: https://kiln.expo.app/terms
> Privacidad: https://kiln.expo.app/privacy

### Links

Privacy: `https://kiln.expo.app/privacy`. Support: this needs a page with a way to reach you; until you have a site, use `https://kiln.expo.app/privacy`, which shows the support email, and replace it when the domain exists.

### Screenshots

Take them on a large iPhone, signed in to an account with made-up jobs (no real customers). Good ones, in order: Home with money owed, a receipt being sorted, an estimate, a signature, an invoice, a paid job.

### Privacy answers

Tracking: **No**. Everything below is **linked to the person**. These match what the app itself declares.

| Data | Used for |
|---|---|
| Name, email, phone number, physical address | App functionality |
| Photos | App functionality |
| Other user content (jobs, notes, documents) | App functionality |
| User ID | App functionality |
| Other financial info (invoice and payment amounts) | App functionality, Analytics |
| Purchase history (the subscription) | App functionality |
| Product interaction (pages opened) | Analytics |
| Crash data | Analytics |
| Other diagnostic data (AI use, errors) | App functionality, Analytics |

Not collected: location, contacts, browsing, health, card or bank numbers, audio recordings.

### Other questions

- Encryption: the app only uses standard encryption. The build already answers this.
- Age rating: nothing to declare. It has no web browsing, chat between strangers, or public content.
- Copyright: your name and the year. Content rights: no third-party content. Review contact: your name, phone and email.
- EU trader status: answer it for every app sold in the EU. If you sell there as a trader, Apple shows your address and phone on the listing. You can also leave the EU out for now.
- Sign in with Apple: not required, because KILN only uses its own email sign-in.

### Notes for the reviewer (copy this)

> KILN is an invoicing tool for small trades businesses (plumbers, handymen, electricians).
>
> Account 1 has made-up jobs and full access, so you can see every feature. Account 2 has no subscription, so it opens on the subscribe screen. Please test the purchase there; account 1 doesn't show the plans because it already has access.
>
> Subscription (account 2): Settings → KILN subscription. Restore Purchases, Terms and Privacy are on the subscribe screen.
>
> Customer payments: invoices are paid by the business's customer, on a web page, for physical work done at their home (guideline 3.1.3(e)). They go to the business's own Stripe account. Nothing digital in the app is sold that way.
>
> AI: the app asks permission before anything is sent to Anthropic, names what is sent, and works without it (Settings → Use KILN's AI helpers).
>
> Account deletion: Settings → Delete my account.
>
> Camera, photos, microphone, speech recognition and Face ID are each asked for when first used.

- [ ] Make both accounts with working emails and put the passwords in App Store Connect, not here.
- [ ] Make account 2 **after step 8** (an older one gets 30 free days), finish its setup, and never buy with it yourself. After any purchase it no longer opens on the subscribe screen, so make a new one each time you resubmit.
- [ ] Give account 1 free access. In the SQL editor, with that business's id:
  `insert into public.business_subscriptions(business_id, status, store, expires_at) values ('<id>', 'comped', 'kiln', null) on conflict (business_id) do update set status = 'comped', store = 'kiln', expires_at = null;`
- [ ] Choose **Manually release** so you pick the day.

## If Apple says no

Most first rejections are small. Read the guideline number, fix only that, and answer in the same thread. The likeliest ones here: subscriptions not attached to the version, a sign-in that doesn't work, or a link that doesn't open.

## Not in version 1

QuickBooks sync, repeat invoices, automatic reminders, push notifications, and Apple or Google sign-in. If Google sign-in is ever added, Apple also requires a private option such as Sign in with Apple.
