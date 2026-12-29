/* global ChromeUtils, Services */
/* exported activateZotero */
async function activateZotero(...menu) {
	const { Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
	const helper = `import ApplicationServices
import Foundation
import AppKit

func read(_ node: AXUIElement, _ name: String) -> CFTypeRef? {
	var value: CFTypeRef?
	guard AXUIElementCopyAttributeValue(node, name as CFString, &value) == .success else { return nil }
	return value
}
func fail(_ reason: String) -> Never {
	FileHandle.standardError.write(Data(reason.utf8))
	exit(1)
}
func select(_ node: AXUIElement, _ label: String) -> AXUIElement {
	let entries = read(node, "AXChildren") as? [AXUIElement] ?? []
	let titles = entries.map { read($0, "AXTitle") as? String ?? "" }
	guard let index = titles.firstIndex(of: label) else { fail("Missing " + label + " among " + titles.joined(separator: ", ")) }
	let entry = entries[index]
	guard AXUIElementPerformAction(entry, "AXPress" as CFString) == .success else { fail("Cannot press " + label) }
	return entry
}
func submenu(_ node: AXUIElement) -> AXUIElement {
	Thread.sleep(forTimeInterval: 0.3)
	guard let menu = (read(node, "AXChildren") as? [AXUIElement])?.first else { fail("No submenu") }
	return menu
}
guard let process = NSRunningApplication(processIdentifier: Int32(CommandLine.arguments[1])!) else { fail("Isolated Zotero exited") }
let deadline = Date().addingTimeInterval(60)
while NSWorkspace.shared.frontmostApplication?.processIdentifier != process.processIdentifier {
	guard !process.isTerminated && Date() < deadline else { fail("Cannot activate isolated Zotero") }
	let idle = [CGEventType.keyDown, .leftMouseDown, .rightMouseDown].allSatisfy {
		CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) >= 2
	}
	if idle { process.activate(options: [.activateIgnoringOtherApps]) }
	RunLoop.current.run(until: Date().addingTimeInterval(0.5))
}
if CommandLine.arguments.count == 2 { exit(0) }
Thread.sleep(forTimeInterval: 0.5)
guard AXIsProcessTrusted() else { fail("Accessibility not available") }
let app = AXUIElementCreateApplication(Int32(CommandLine.arguments[1])!)
guard let bar = read(app, "AXMenuBar") else { fail("No menu bar for isolated Zotero") }
let tools = select(bar as! AXUIElement, "工具")
let workspace = select(submenu(tools), "文献工作台")
_ = select(submenu(workspace), CommandLine.arguments[2])`;
	const proc = await Subprocess.call({
		command: "/usr/bin/swift", arguments: ["-e", helper, String(Services.appinfo.processID), ...menu], stderr: "pipe"
	});
	const { exitCode } = await proc.wait();
	if (exitCode) throw Error(await proc.stderr.readString());
}
