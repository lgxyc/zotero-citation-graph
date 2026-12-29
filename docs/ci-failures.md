# CI failure record

Before pushing, run the applicable prevention checks below and follow the [pre-push procedure](../CONTRIBUTING.md#pre-push-and-ci).

Keep one section per cause. Describe the diagnostic evidence, correction and reusable prevention check or retry condition. Link the relevant test or guide. For a recurrence, extend that section with any new findings and append one line per failed attempt. Group repeated symptoms from the same attempt together.

- PR number, run/attempt link, full failing SHA, job and step, sanitized evidence, action taken and local verification result or reason unavailable.

Use a pending entry while investigating an unknown cause. Omit credentials, personal data and raw logs. Keep subsequent remote verification links and outcomes in the PR so a successful check requires no further documentation commit. Add entries only for observed failures.
