/* global Zotero, IOUtils, PROFILE_DATA */
/* exported runProbe */
function runProbe(check) {
	Zotero.initializationPromise.then(async () => {
		const data = PROFILE_DATA;
		if (Zotero.DataDirectory.dir !== data) return;
		const report = text => IOUtils.writeUTF8(data + "/result", text);
		try {
			await report("PASS " + await check(data));
		}
		catch (error) {
			await report("FAIL " + error + "\n" + error.stack);
		}
	});
}
