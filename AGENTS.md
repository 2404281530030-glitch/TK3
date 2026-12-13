<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

<!-- LOVABLE:END -->

- Organiser sign-in uses a dedicated browser client/storage key and database role verification; participant sessions must not unlock the console.
- Payments are confirmed against Razorpay's captured payment and original order, never the currently edited fee, so fee changes cannot alter payment records.
- Shared event schedule data drives both home and schedule pages; keep event day/date presentation consistent to avoid diverging calendars.
- Serve browser-visible brand assets from repository-hosted static files so deployments outside Lovable can resolve them.
