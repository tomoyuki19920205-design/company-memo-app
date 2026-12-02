# Monthly evidence and forecast adoption repair

The sibling `earnings-forecast-system` is a local system without its own Git repository. `engine.patch` records its applied source/test changes, with before/after file hashes in `engine-hashes.json`. Paths in the patch are relative to that system. Do not apply it to the Viewer root or to stored forecast runs. Existing reports and evidence are immutable.

The collector now saves undated HTML without inventing a publication date. Retrieval, extraction and cutoff eligibility are separate. Rolling monthly pages pass only structured, scoped monthly observations to analysis. Their update-history bound is explicitly identified as an inference about page version; it is not an archived page at the cutoff. The independent review can reject that timing evidence, as it did for this Yoshinoya case.

Monthly validation checks each target month, factual input values, store scope, metric, and dependency/sensitivity paths to scenario revenue and operating profit. Missing actuals and disconnected calculations block adoption even when general coverage claims `reviewed`.

The Viewer keeps immutable details and index items. `eligibility.json` contains a separate, recomputed policy assessment. Normal selection requires structural validity, pre-announcement timing, evidence/calculation checks and an independent review without unresolved High/Critical findings. A reference report can be shown with an explicit warning; its numbers are not used as the calendar's normal central forecast. Old versions remain selectable.

Yoshinoya's new source analysis and independent review use cutoff `2026-12-02T13:48:36+09:00`. September/October all-store indices 115.1/117.4 feed revenue; November is an assumption. Central revenue is 62,924.41970591787 million yen. Final consolidated operating profit is unavailable because Kizuki consolidation/acquisition accounting remains unresolved. The 2,219.955112365933 million yen partial operating-profit calculation is explicitly not the consolidated forecast. Quality remains held; no review verdict was promoted.

The deterministic corrected version restores independently reviewed cumulative comparisons and fixes monthly scale metadata; all forecast inputs/formulas/scenario values and the original AI review are retained. This is not counted as an additional AI review.

Before the change, all 368 latest company targets lacked a passing independent review. Therefore the adoption policy intentionally moves all of them to reference-only display. This is not a claim that all 368 forecasts are financially wrong. The separate empty-publication-date audit found 319 affected companies, including 21 with KPI-source errors. No other company was regenerated.

Validation: engine unit/regression suite (56), importer suite (6), calendar/target suite (27), TypeScript checking and production build. The build has an existing unrelated `autoprefixer` warning in `app/globals.css`.
