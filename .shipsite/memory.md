# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-23 · 已同意替换卡片所指的线上版本，上线结果请在「进度」查看。 — owner's words: "已同意替换卡片所指的线上版本。这个选择只适用于该次部署，上线结果请看「进度」。" — examples, not rules: 卡片所指的线上版本; 进度 — why: 这是该次部署的一次性替换决定，由操作者在聊天中确认。 (from owner)

## Never do
_(none yet)_

## Product decisions
- 2026-12-22 · Maker chose build: components/native/tools/UrlConvertTool.tsx type-checks cleanly so `next build` completes and the version can deploy: the three TS2322 prop mismatches at lines 1 — why: The build check shows all three failures are TypeScript TS2322 prop mismatches confined to one file, components/native/tools/UrlConvertTool.tsx lines 169/173/198: the call sites pass props (children, hint, state/working) that the shared com (from run_38e4cbd3-fc6)

## Open issues
- 2026-12-27 · Live-payments go-live still blocked (verified 2026-12-27): shared gateway owner-payments-f85d35b0 still lacks prj_76d20155-580 in both ingress registry and hosts map (POST /probe/prj_76d20155-580?host=websitetomd.com ->  — why: Task forbids any secret or catalog write before relay probe verification (204 + X-Shipsite-Relay-Host) and forbids editing the shared gateway or overriding explicit checkout/sales closure. (from run_1fa90bce-d13)
- 2026-12-27 · Live-payments go-live still blocked: shared gateway owner-payments-f85d35b0 script's ingress/hosts maps (lines 5/8) do not list prj_76d20155-580 at all, so POST /stripe/probe/prj_76d20155-580?host=websitetomd.com returns (from run_befeae76-b15)
- 2026-12-27 · Live-payments go-live blocked: shared Stripe relay gateway (owner-payments-f85d35b0) has no ingress route for prj_76d20155-580, so its signed probe returns 404; Stripe-side endpoint we_1Up8F6GILeKe9Uoaf1sMUocb is already — why: grep -c 'prj_76d20155' on the downloaded gateway script = 0; POST /stripe/probe/prj_76d20155-580?host=websitetomd.com → 404 (handler replies 404 when route missing). Task forbids any write before relay verification passes. (from run_3a1d5f0c-790)
- 2026-12-27 · phone-320 layout: every page fails "short header word breaks across lines"; prime suspect is app/frame.css:723 narrow rule .ss-header-actions { white-space:normal; overflow-wrap:anywhere } letting the "Convert a page" he — why: quality ruler failed /:rendered-layout:phone-320 plus all 11 inner pages after sign-in control was added to the header (run at build check check-24); diagnosis from frame.css narrow rules read in final turn, unfixed. (from run_4fd63b14-fff)
- 2026-12-26 · QA keeps finding: real-use-blocked:html-to-markdown: 合法输入下主按钮被置灰、拦死: the main button "Paste HTML to convert" stayed greyed out 120.5 s after water-lilies.jpg (6.2 MB) was loaded, with nothing working; the page said "This — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_c4f93053-6f2-infra-qa)

## Lessons
- 2026-12-22 · Native tool JSX must pass only props the shared UI components declare: UrlConvertTool.tsx blocked deploy with TS2322 (children on the status component, hint on the label component, state/working on Button) — read the com — why: ver_38e4cbd3-fc6 never deployed: three prop mismatches failed `next build`'s type check after the engineer's rounds were spent. (from run_38e4cbd3-fc6)
