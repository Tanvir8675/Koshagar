# Actual staging UI sale edit/cancellation

QA shop c6ae3df7-8d34-4291-a28f-5caadebf81be, staging pntsyrtjjpdfdswxbufb only. No live changes.

Baseline from DB views/ledger: quantity5,value50,cash141,customer due29,supplier due70.

- UI posted fully-paid sale1 at20, INV-2026-000002, line9936860c-a642-4b51-b1fa-aedfed1dfae0. DB quantity4,value40,cash161; dues unchanged.
- UI edit quantity99 rejected. DB financial/stock snapshot unchanged. This is frontend oversell rejection evidence, not proof of a failed database edit transaction; separate SQL tests cover transaction rollback.
- UI edit quantity2 at20 succeeded. DB quantity3,value30,cash181; dues unchanged. Existing reverse-and-replace behavior produced INV-2026-000003, line0552f662-2962-4828-9f2e-484d29f7a6a3.
- Canceled replacement through its report-row Delete and confirmation. DB returned exactly to baseline; persistent cancellation success displayed. Reversed QA documents remain for audit.

Harness initially searched the old invoice number after edit and could not locate Delete. Follow-up selected the actual replacement invoice, completed cancellation and independently asserted full baseline. Harness now resolves the replacement instead of assuming bill identity remains unchanged. No application behavior changed in this test.

Script: scripts/verify-staging-sale-edit.cjs. Scope is this fully-paid single-line sale cycle; not all bill edits, multi-line edits, authenticated permission combinations or concurrency.
