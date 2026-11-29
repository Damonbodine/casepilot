# CasePilot

Case management for social-services nonprofits: clients, cases, case notes, goals, service deliveries, referrals and documents, with AI drafting and analysis via OpenRouter.

Built with Next.js 16 (App Router), Clerk for sign-in, and Convex for the database and backend functions.

## Roles

- **Admin**: manages users and organization settings, sees everything in their organization.
- **Case Manager**: supervises caseloads, reassigns cases, sees private notes.
- **Case Worker**: works only their assigned cases.
- **Intake Specialist**: registers clients and opens cases.
- **Read Only Viewer**: can view, can't change anything.

Every record belongs to one organization. Users only ever see and change data in their own organization.

Anyone can create a Clerk sign-in, but a new account has no organization, the Read Only Viewer role and no access. It sees a "Waiting for access" screen until an Admin adds it on the **Users** page (by the email it signed up with) or it is bootstrapped from the CLI. If the deployment has more than one organization, add `"organizationId":"..."` to the activateAdmin call. New organizations are created from the CLI with `npx convex run organizations:create ...`.

## Local development

```bash
npm ci
cp .env.example .env.local   # fill in your dev Convex and Clerk values
npx convex dev               # pushes functions and keeps them in sync
npm run dev
```

## Production setup

1. **Clerk:** create a production instance on your own domain, add a JWT template named `convex`, and copy its issuer URL.
2. **Convex:** create a production deployment, then:
   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://clerk.<your-domain> --prod
   npx convex env set OPENROUTER_API_KEY ... --prod
   npx convex env set OPENROUTER_MODEL ... --prod   # optional; defaults to a free model
   npx convex deploy
   ```
3. **Vercel:** set the variables in `.env.example` for Production, pointing at the production Convex URL and the `pk_live_`/`sk_live_` Clerk keys.
4. **First admin:** sign in once on the live site, then activate yourself from the CLI:
   ```bash
   npx convex run users:activateAdmin '{"email":"you@example.org"}' --prod
   ```
   After that, manage everyone else from the app.

Sample data: `npx convex run seed:seed` fills a dev deployment with a demo organization and records. Don't run it in production; its demo users carry dev Clerk IDs. Partners created before this change have no organization and are read-only until you run `npx convex run partners:assignUnscopedToOrganization '{"organizationId":"..."}' --prod`.
