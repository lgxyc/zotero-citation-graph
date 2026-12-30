/* exported install, startup, onMainWindowLoad, onMainWindowUnload, shutdown, uninstall, CitationGraphResolver */
/* Citation Graph — Zotero bootstrap entry point.
 *
 * Zotero loads this file into a privileged sandbox and calls the lifecycle
 * functions below. The real code lives in src/; it is loaded into the same
 * scope with loadSubScript so that the plugin object survives between calls.
 */

/* global Components, Services, Zotero */

var CitationGraph;
var CitationGraphResolver;

function log(msg) {
	Zotero.debug("Citation Graph: " + msg);
}

function install() {
	log("installed");
}

async function startup({ id, version, rootURI }) {
	log(`starting ${version}`);
	// resource://citationgraph/… serves the pages. A resource: document gets an ordinary content
	// principal (a chrome: one would be system-privileged, where innerHTML is sanitised), so the
	// page behaves like a web page and talks to the plugin through postMessage.
	var resProto = Services.io.getProtocolHandler("resource").QueryInterface(Components.interfaces.nsISubstitutingProtocolHandler);
	var contentURI = Services.io.newURI(rootURI + "content/");
	if (resProto.setSubstitutionWithFlags) {
		resProto.setSubstitutionWithFlags("citationgraph", contentURI, resProto.ALLOW_CONTENT_ACCESS);
	}
	else {
		resProto.setSubstitution("citationgraph", contentURI);
	}
	Services.scriptloader.loadSubScript(rootURI + "src/import.js");
	Services.scriptloader.loadSubScript(rootURI + "content/reading.js");
	Services.scriptloader.loadSubScript(rootURI + "src/discovery.js");
	Services.scriptloader.loadSubScript(rootURI + "src/resolver.js");
	Services.scriptloader.loadSubScript(rootURI + "src/reader-marks.js");
	Services.scriptloader.loadSubScript(rootURI + "src/reader-elements.js");
	Services.scriptloader.loadSubScript(rootURI + "content/lib/chat/markdown-it.min.js");
	Services.scriptloader.loadSubScript(rootURI + "content/paper-markdown.js");
	for (let file of ["notices", "codex", "mineru", "paper-index", "sources", "chat-notes", "chat-memory", "chat-window", "passage", "capture", "chat-dock", "paper-chat", "bilingual-layout", "bilingual-text", "bilingual-translation", "bilingual-view", "bilingual", "native-notes", "plugin"]) {
		Services.scriptloader.loadSubScript(rootURI + "src/" + file + ".js");
	}
	Services.scriptloader.loadSubScript(rootURI + "src/bilingual-export.js");
	await CitationGraph.startup({ id, version, rootURI });
}

function onMainWindowLoad({ window }) {
	CitationGraph?.onMainWindowLoad(window);
}

function onMainWindowUnload({ window }) {
	CitationGraph?.onMainWindowUnload(window);
}

function shutdown() {
	log("shutting down");
	CitationGraph?.shutdown();
	CitationGraph = undefined;
	CitationGraphResolver = undefined;
	try {
		Services.io.getProtocolHandler("resource").QueryInterface(Components.interfaces.nsISubstitutingProtocolHandler).setSubstitution("citationgraph", null);
	}
	catch (e) {
		log("could not remove the resource substitution: " + e);
	}
}

function uninstall() {
	log("uninstalled");
}
