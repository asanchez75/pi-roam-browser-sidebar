import { actInPage, relayPoint, sendPoint } from "./act-page.js";
import { click, keyOf, press, type, withInput } from "./real-input.js";
import { readFrame } from "./read-page.js";

const $ = (id) => document.getElementById(id);
const frame = $("pi");
const LIMIT = 1_000_000;
const {
	origin: saved = "http://127.0.0.1:8799",
	scope = "active",
	write = "ask",
	real = false,
	path = "/",
} = await chrome.storage.local.get(["origin", "scope", "write", "real", "path"]);
let origin = saved;
/** Whether the framed Pi says it is signed in and connected; every page it loads starts as not. */
let connected = false;
/** After Disconnect, no tab is shared until the person connects again, whatever the framed page does. */
let cut = false;
/** Settles the sign-out under way: with nothing once Pi's page loaded again, else with why it failed. */
let leaving;

$("scope").value = scope;
$("scope").addEventListener("change", () => chrome.storage.local.set({ scope: $("scope").value }));
$("write").value = write;
$("write").addEventListener("change", () => chrome.storage.local.set({ write: $("write").value }));
$("real").checked = real;
$("real").addEventListener("change", () => chrome.storage.local.set({ real: $("real").checked }));
$("connect-open").addEventListener("click", () => {
	if (connected) return disconnect();
	$("connect").hidden = !$("connect").hidden;
	if (!$("connect").hidden) $("link").focus();
});
$("connect").addEventListener("submit", async (event) => {
	event.preventDefault();
	$("error").textContent = "";
	let url;
	try {
		url = new URL($("link").value.trim());
	} catch {
		$("error").textContent = "That isn't a link. Paste the whole address pi-roam printed.";
		return;
	}
	// Only a Pi on this computer: the sidebar must never frame, or answer, another site.
	if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname)) {
		$("error").textContent = "Only a Pi on this computer works (http://127.0.0.1 or http://localhost).";
		return;
	}
	cut = false;
	origin = url.origin;
	await chrome.storage.local.set({ origin, path: "/" });
	$("link").value = "";
	$("connect").hidden = true;
	show(url.href);
});

frame.addEventListener("load", () => {
	void leave(shown);
	setConnected(false);
	leaving?.();
	// The new page may have said it is connected before its load ended: ask again.
	frame.contentWindow.postMessage({ type: "sidebar:hello" }, origin);
});

function setConnected(value) {
	connected = value;
	$("connect-open").textContent = value ? "Disconnect" : "Connect";
	$("connect-open").title = value ? "Sign this Chrome out of Pi and stop sharing tabs" : "";
	if (value && !cut) $("connect").hidden = true;
}

/** Stops sharing at once, then has Pi end this browser's sign-in, so a new link is needed to come back. */
async function disconnect() {
	const button = $("connect-open");
	button.disabled = true;
	cut = true;
	sites.clear();
	asking?.settle("cancel");
	$("error").textContent = "";
	// The agent hears why its question ended before the sign-out closes the page's link.
	await pause(200);
	const failed = await new Promise((resolve) => {
		const timer = setTimeout(() => resolve("Pi didn't answer"), 10_000);
		leaving = (why) => {
			clearTimeout(timer);
			resolve(why);
		};
		frame.contentWindow.postMessage({ type: "sidebar:sign-out" }, origin);
	});
	leaving = undefined;
	button.disabled = false;
	$("connect").hidden = false;
	note("");
	if (failed === undefined) {
		$("link").focus();
	} else {
		$("error").textContent = `Your tabs are no longer shared, but this Chrome is still signed in (${failed}). Press Disconnect to try again.`;
	}
}

function show(url) {
	// A link differing only in its fragment would not load again: start from an empty frame.
	frame.src = "about:blank";
	setTimeout(() => {
		frame.src = url;
	}, 50);
}
frame.src = origin + (path.startsWith("/") ? path : "/");
fetch(`${origin}/`, { method: "HEAD" }).catch(() => {
	$("connect").hidden = false;
	$("error").textContent = `Pi Roam isn't answering at ${origin}. Run pi-roam login --link.`;
});

/** Requests the agent no longer waits for (stopped, timed out, another chat opened): never acted on. */
const cancelled = new Set();
/** The question on screen: its request, and what settles it. */
let asking;

// The plugin's part of the framed Pi page asks; only that exact frame and origin is answered.
window.addEventListener("message", async (event) => {
	if (event.source !== frame.contentWindow || event.origin !== origin) return;
	const message = event.data;
	if (message?.type === "sidebar:at" && typeof message.path === "string") {
		shown = message.session;
		asked = false;
		await chrome.storage.local.set({ path: message.path });
		return;
	}
	if (message?.type === "sidebar:left") {
		await leave(message.session);
		return;
	}
	if (message?.type === "sidebar:connected") {
		setConnected(message.connected === true);
		return;
	}
	if (message?.type === "sidebar:sign-out-failed") {
		leaving?.(String(message.error));
		return;
	}
	if (message?.type === "sidebar:cancel") {
		cancelled.add(message.id);
		if (asking?.id === message.id) asking.settle("cancel");
		return;
	}
	if (message?.type !== "sidebar:ask" || typeof message.id !== "string") return;
	let answer;
	try {
		answer = { ok: true, value: await run(message.request, message) };
	} catch (error) {
		answer = { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
	frame.contentWindow.postMessage({ type: "sidebar:answer", id: message.id, answer }, origin);
});

/** The session whose chat shows here, and whether it used the browser since it does. */
let shown;
let asked = false;

/**
 * The tab `session` works in when it names none: for the chat shown here, the one in front; for one in the background,
 * the one it last worked in, or that was in front when the person left its chat, so it doesn't follow them around.
 */
async function frontOf(session) {
	if (session === shown) return inFront();
	const key = `tab:${session}`;
	const { [key]: kept } = await chrome.storage.session.get(key);
	return kept === undefined ? inFront() : chrome.tabs.get(kept).catch(() => undefined);
}

async function inFront() {
	const { id: windowId } = await chrome.windows.getCurrent();
	const [active] = await chrome.tabs.query({ active: true, windowId });
	return active;
}

/** Keeps the tab `session` works in, for all the sidebars of this Chrome until it quits. */
function keepTab(session, tab) {
	if (session === shown) asked = true;
	return chrome.storage.session.set({ [`tab:${session}`]: tab });
}

/** The person left `session`'s chat: unless it worked in a tab meanwhile, the one in front stays its own. */
async function leave(session) {
	if (session === undefined || session !== shown) return;
	// At once: the next chat may already be on its way.
	shown = undefined;
	if (asked) return;
	const front = await inFront();
	if (front !== undefined) await keepTab(session, front.id);
}

/** The tabs the person shares with `session` now, read at each request so a change of the switch holds at once. */
async function shared(session) {
	notCut();
	const mode = $("scope").value;
	if (mode === "off") throw new Error("The person has turned off tab reading in the sidebar.");
	const tabs = mode === "all" ? await chrome.tabs.query({}) : [await frontOf(session)].filter(Boolean);
	return tabs.filter((tab) => !tab.incognito);
}

function notCut() {
	if (cut) throw new Error("The person disconnected the sidebar.");
}

async function run(request, by) {
	const { session } = by;
	const tabs = await shared(session);
	if (request.action === "tabs") {
		return tabs.map((tab) => ({ tab: tab.id, title: tab.title ?? "", url: plain(tab.url), active: tab.active }));
	}
	if (request.action === "interact") return interact(request, tabs, by);
	if (request.action === "navigate") return navigate(request, tabs, by);
	if (request.action !== "read") throw new Error("Unknown request");
	const tab = await tabOf(request, tabs, session);
	if (tab.discarded) throw new Error("That tab is asleep. Ask the person to open it.");
	note(`Pi read: ${tab.title}`);
	let results;
	try {
		results = await chrome.scripting.executeScript({
			target: { tabId: tab.id, allFrames: true },
			func: readFrame,
			args: [{ format: request.format, selector: request.selector ?? null }],
		});
	} catch (error) {
		throw new Error(`Chrome doesn't let extensions read this page (${error.message}).`);
	}
	const frames = results.flatMap(({ result, frameId }) => (result ? [{ ...result, frameId }] : []));
	const failed = frames.find(({ error }) => error);
	if (failed) throw new Error(failed.error);
	const content = frames
		.filter((each) => each.content.trim() !== "")
		.map((each) => (each.frameId === 0 ? each.content : `\n\n[embedded frame ${each.frameId}: ${plain(each.url)}]\n${each.content}`))
		.join("");
	return { tab: tab.id, title: tab.title ?? "", url: plain(tab.url), content: content.slice(0, LIMIT) };
}

async function tabOf(request, tabs, session) {
	const wanted = request.tab ?? (await frontOf(session))?.id;
	if (wanted === undefined) {
		throw new Error("The tab this chat worked in is closed. Open one, or ask the person to open this chat on a tab.");
	}
	const tab = tabs.find(({ id }) => id === wanted);
	if (tab) await keepTab(session, tab.id);
	else throw new Error("That tab isn't shared. The person can choose \"all tabs\" in the sidebar.");
	return tab;
}

/** Clicks, types or edits in a tab, once the person allows it. */
async function interact(request, tabs, by) {
	const { session } = by;
	const tab = await tabOf(request, tabs, session);
	notPi(tab.url);
	const { op, selector = null, value = null, attribute = null, frame: frameId = 0 } = request;
	const stroke = op === "press" ? keyOf(value ?? "Enter") : null;
	// The frame first; once described, that very document, so nothing loaded there since is touched.
	let target = { tabId: tab.id, frameIds: [frameId] };
	const inPage = async (phase, expected = null) => {
		let results;
		try {
			results = await chrome.scripting.executeScript({
				target,
				func: actInPage,
				args: [{ phase, op, selector, value, attribute, expected, stroke }],
			});
		} catch (error) {
			if (/No document with id/i.test(error.message)) throw new Error("The page changed since this was asked. Read it again.");
			// The click itself may have taken the page away.
			if (phase === "do" && /removed|closed|No frame/i.test(error.message)) return {};
			throw new Error(`Chrome doesn't let extensions change this page (${error.message}).`);
		}
		const result = results[0]?.result;
		if (result?.error) throw new Error(result.error);
		if (phase === "describe") target = { tabId: tab.id, documentIds: [results[0].documentId] };
		return result ?? {};
	};
	const { what, origin: from, url: at } = await inPage("describe");
	notPi(at);
	notPi(from);
	const outer = siteOf(tab.url);
	// An embedded frame is asked about, and allowed, as the site it comes from.
	const site = frameId === 0 ? outer : from === "null" ? `an unnamed frame in ${outer}` : siteOf(from);
	const verb = {
		click: "Click", fill: "Fill in", press: `Press ${value ?? "Enter"} in`, scroll: "Scroll to",
		set_text: "Replace the text of", set_html: "Replace the content of", set_attribute: `Set ${attribute} on`, remove: "Remove",
	}[op];
	if (verb === undefined) throw new Error("Unknown action");
	const where = frameId === 0 ? what : `${what}\nin a frame of ${outer}`;
	const detail = value !== null && !["press", "scroll"].includes(op) ? `${where}\nwith: ${value}` : where;
	// Scrolling changes nothing: it needs write access, but no question.
	await allowed({ ...by, title: `${verb} this on ${site}?`, detail, site, quiet: op === "scroll" });
	// Again after the wait: still shared, still the same page.
	const now = (await shared(session)).find((one) => one.id === tab.id);
	if (!now || now.url !== tab.url) throw new Error("The tab changed while waiting. Read it again.");
	note(`Pi: ${verb.toLowerCase()} ${what}`);
	// Chrome delivers real input only to the tab in front of its window.
	const input = $("real").checked && now.active && ["click", "fill", "press"].includes(op) ? "real" : "simulated";
	if (input === "simulated") {
		await inPage("do", what);
		return { ...(await settled(tab.id)), input };
	}
	const way = await withInput(tab.id, async (send) => {
		const ready = await inPage("ready", what);
		if (ready.way === "none" || ready.way === "simulated") return ready.way;
		let point = ready;
		if (frameId !== 0) {
			point = await inTopPage(tab.id, target, ready);
			if (!point || (ready.way === "click" ? !point.shows : !point.focus)) {
				throw new Error(`The embedded frame with ${what} is covered, out of view or without the focus.`);
			}
		}
		// Last moment to stop.
		notCut();
		if (cancelled.has(by.id)) throw new Error("Stopped.");
		if (ready.way === "click") await click(send, point);
		else if (ready.way === "key") await press(send, stroke);
		else await type(send, value ?? "");
		return "real";
	});
	if (way === "simulated") await inPage("do", what);
	return { ...(await settled(tab.id)), input: way === "simulated" ? way : input };
}

/** Where a point of an embedded frame is in the tab, and whether that frame shows there and has the focus. */
async function inTopPage(tabId, target, { x = 0, y = 0 }) {
	const nonce = crypto.randomUUID();
	const [results] = await Promise.all([
		chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: relayPoint, args: [{ nonce }], injectImmediately: true }),
		chrome.scripting.executeScript({ target, func: sendPoint, args: [{ nonce, x, y }], injectImmediately: true }),
	]);
	return results.find(({ frameId }) => frameId === 0)?.result;
}

/** Opens, moves, switches or closes tabs, once the person allows it. */
async function navigate(request, tabs, by) {
	const { session } = by;
	const { op } = request;
	const { id: windowId } = await chrome.windows.getCurrent();
	let url;
	if (op === "open" || op === "go") {
		try {
			url = new URL(request.url);
		} catch {
			throw new Error("This needs a whole address, such as https://example.com/.");
		}
		if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only http and https addresses.");
		notPi(url.href);
	}
	if (op === "open") {
		await allowed({ ...by, title: `Open a new tab at ${url.host}?`, detail: url.href, site: url.host });
		note(`Pi opened ${url.host}`);
		// A chat in the background opens its tabs there too, and goes on in the new one.
		const made = await chrome.tabs.create({ url: url.href, windowId, active: session === shown });
		await keepTab(session, made.id);
		return settled(made.id);
	}
	const tab = await tabOf(request, tabs, session);
	notPi(tab.url);
	const title = {
		go: `Go to ${url?.host} in this tab?`, back: "Go back in this tab?", forward: "Go forward in this tab?",
		reload: "Reload this tab?", activate: "Switch to this tab?", close: "Close this tab?",
	}[op];
	if (title === undefined) throw new Error("Unknown action");
	const detail = op === "go" ? `${tab.title}\n→ ${url.href}` : `${tab.title}\n${tab.url}`;
	await allowed({ ...by, title, detail, site: url?.host ?? siteOf(tab.url) });
	const now = (await shared(session)).find((one) => one.id === tab.id);
	if (!now || now.url !== tab.url) throw new Error("The tab changed while waiting. List the tabs again.");
	note(`Pi: ${op} ${tab.title}`);
	if (op === "close") {
		await chrome.tabs.remove(tab.id);
		return { tab: tab.id, title: tab.title ?? "", url: "", closed: true };
	}
	if (op === "go") await chrome.tabs.update(tab.id, { url: url.href });
	else if (op === "back") await chrome.tabs.goBack(tab.id);
	else if (op === "forward") await chrome.tabs.goForward(tab.id);
	else if (op === "reload") await chrome.tabs.reload(tab.id);
	else await chrome.tabs.update(tab.id, { active: true });
	return settled(tab.id);
}

/** The tab once it stopped loading (or 8 seconds later), as the agent is told it. */
async function settled(tabId) {
	const end = Date.now() + 8_000;
	await pause(300);
	let tab = await chrome.tabs.get(tabId).catch(() => undefined);
	while (tab?.status === "loading" && Date.now() < end) {
		await pause(200);
		tab = await chrome.tabs.get(tabId).catch(() => undefined);
	}
	return { tab: tabId, title: tab?.title ?? "", url: plain(tab?.url), closed: tab === undefined };
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The sites the person allowed a session everything on, until the sidebar closes. */
const sites = new Set();
let line = Promise.resolve();

/** Resolves once this action may go: by the switch, a site allowed before, or the person's yes; rejects otherwise. */
async function allowed({ id, session, chat, title, detail, site, quiet = false }) {
	const check = () => {
		notCut();
		if (cancelled.has(id)) throw new Error("Stopped.");
		if ($("write").value === "off") throw new Error("The person lets you read only. They can change it in the sidebar.");
	};
	check();
	// One question at a time, in order.
	const turn = line.then(async () => {
		check();
		if (quiet || $("write").value === "free" || sites.has(`${session} ${site}`)) return;
		const answer = await question(id, chat, title, detail, site);
		notCut();
		if (answer === "site") sites.add(`${session} ${site}`);
		else if (answer !== "allow") {
			throw new Error(answer === "deny" ? "The person said no. Don't try another way; ask them." : "Nobody answered in time.");
		}
		check();
	});
	line = turn.catch(() => {});
	return turn;
}

function question(id, chat, title, detail, site) {
	return new Promise((resolve) => {
		const settle = (answer) => {
			clearTimeout(timer);
			asking = undefined;
			$("approval").hidden = true;
			resolve(answer);
		};
		const timer = setTimeout(() => settle("timeout"), 120_000);
		asking = { id, settle };
		$("approval-chat").textContent = `The chat “${chat || "untitled"}” asks:`;
		$("approval-title").textContent = title;
		$("approval-detail").textContent = detail;
		$("allow-site").textContent = `Allow this chat everything on ${site} for now`;
		$("approval").hidden = false;
	});
}
$("allow").addEventListener("click", () => asking?.settle("allow"));
$("allow-site").addEventListener("click", () => asking?.settle("site"));
$("deny").addEventListener("click", () => asking?.settle("deny"));

/** Refuses Pi's own pages: there the agent could approve its own requests or change its own settings. */
function notPi(url) {
	const loopback = /^(localhost|.*\.localhost|127\.[\d.]+|0\.0\.0\.0|\[::1\]|\[::ffff:.*\])\.?$/;
	let to;
	try {
		to = new URL(url);
	} catch {
		return;
	}
	if (loopback.test(to.hostname) && to.port === new URL(origin).port) throw new Error("Pi's own pages are off limits.");
}

function siteOf(url) {
	try {
		return new URL(url).host || url;
	} catch {
		return "this page";
	}
}

/** An address without its query and fragment, where session ids and tokens ride. */
function plain(url) {
	try {
		const { origin: from, pathname, protocol } = new URL(url);
		return protocol.startsWith("http") ? from + pathname : `${protocol}…`;
	} catch {
		return "";
	}
}

function note(text) {
	$("activity").textContent = text;
	$("activity").title = text;
}
