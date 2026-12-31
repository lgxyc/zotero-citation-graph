# CI failure record

Before pushing, run the applicable prevention checks below and follow the [pre-push procedure](../CONTRIBUTING.md#pre-push-and-ci).

Keep one section per cause. Describe the diagnostic evidence, correction and reusable prevention check or retry condition. Link the relevant test or guide. For a recurrence, extend that section with any new findings and append one line per failed attempt. Group repeated symptoms from the same attempt together.

- PR number, run/attempt link, full failing SHA, job and step, sanitized evidence, action taken and local verification result or reason unavailable.

Use a pending entry while investigating an unknown cause. Omit credentials, personal data and raw logs. Keep subsequent remote verification links and outcomes in the PR so a successful check requires no further documentation commit. Add entries only for observed failures.

## Selection before the library item tree is attached

The [isolated graph probe](../scripts/zotero/probe.js) started creating records when the tab bar appeared. Zotero 10.0.11 initializes the collection and item views separately. Until the first collection binds its item tree, `CollectionTree.selectItems` can call `waitForLoad()` on a null reference. The probe now waits for that binding and for the attached tree to load before creating records. The [offline regression test](../tests/workspace.test.cjs) delays the binding and checks that a load failure reaches the caller.

- [PR #44](https://github.com/lgxyc/zotero-research-workspace/pull/44), [run 52915800173, attempt 1](https://github.com/lgxyc/zotero-research-workspace/actions/runs/52915800173/attempts/1), `a80f296db4c8013d5f49f68b16aab78c445a3a62`, `verify` / `Exercise the XPI in an isolated Zotero profile`. The step failed with `this.itemTreeView is null` at `collectionTree.js:767`. Reproduced the failure offline with the bundled selection method and a delayed binding. With the readiness check in place, the same fixture selected its item and `node --test tests/workspace.test.cjs` passed.

## Late writes during probe cleanup

The [standalone probe runner](../scripts/zotero/run.py) removes its temporary tree after Zotero exits. A file created between the directory scan and removal can make the final `rmdir` fail with `ENOTEMPTY`. The runner retries only this cleanup error with bounded delays. Persistent errors and failed probe results still fail the check. The [regression test](../tests/test_probe_directory.py) creates a file immediately before removal and checks that cleanup preserves the original probe failure.

- [PR #46](https://github.com/lgxyc/zotero-research-workspace/pull/46), [run 52948677472, attempt 1](https://github.com/lgxyc/zotero-research-workspace/actions/runs/52948677472/attempts/1), `e8036b70105b379058665edd11ae02326381ea66`, `verify` / `Exercise the XPI in an isolated Zotero profile`. The Zotero 10.0.11 probe reported success before temporary directory removal failed with `Errno 39: Directory not empty`. The log did not identify the writer. Injecting a late file reproduced the failure locally. After the cleanup fix, `python3 -B -m unittest discover -s tests -p 'test_*.py'` passed.
