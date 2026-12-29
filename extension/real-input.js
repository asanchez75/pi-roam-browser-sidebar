// Real clicks and keys, through chrome.debugger: Chrome shows a banner while it is attached, so only during an action.
const NAMED = {
	Enter: ["Enter", 13, "\r"], Tab: ["Tab", 9], Escape: ["Escape", 27], Backspace: ["Backspace", 8], Delete: ["Delete", 46],
	" ": ["Space", 32, " "], ArrowLeft: ["ArrowLeft", 37], ArrowUp: ["ArrowUp", 38], ArrowRight: ["ArrowRight", 39],
	ArrowDown: ["ArrowDown", 40], Home: ["Home", 36], End: ["End", 35], PageUp: ["PageUp", 33], PageDown: ["PageDown", 34],
	Insert: ["Insert", 45],
	...Object.fromEntries(Array.from({ length: 12 }, (_, at) => [`F${at + 1}`, [`F${at + 1}`, 112 + at]])),
};
const ALIAS = { Space: " ", Esc: "Escape", Return: "Enter", Del: "Delete", Up: "ArrowUp", Down: "ArrowDown", Left: "ArrowLeft", Right: "ArrowRight" };
const MODIFIER = { Control: "ctrlKey", Ctrl: "ctrlKey", Alt: "altKey", Shift: "shiftKey", Meta: "metaKey", Cmd: "metaKey" };

/** The keyboard event for a key such as `a`, `Enter` or `Control+Shift+K`. */
export function keyOf(text) {
	const [, before, last] = /^((?:[A-Za-z]+\+)*)([\s\S]+)$/.exec(text) ?? [];
	const held = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
	for (const name of (before ?? "").split("+").filter(Boolean)) {
		if (!MODIFIER[name]) throw new Error(`Unknown key: ${text}`);
		held[MODIFIER[name]] = true;
	}
	let key = ALIAS[last] ?? last;
	const named = Object.hasOwn(NAMED, key) ? NAMED[key] : undefined;
	if (key === undefined || (!named && [...key].length !== 1)) throw new Error(`Unknown key: ${text}. Use one such as Enter, Tab, ArrowDown, a or Control+a.`);
	if ((held.ctrlKey || held.metaKey) && key.toLowerCase() === "v" || held.shiftKey && key === "Insert") {
		throw new Error("The clipboard is the person's: pasting is for them.");
	}
	if (held.shiftKey && /^[a-z]$/.test(key)) key = key.toUpperCase();
	const [code, keyCode, typed] = named ?? (/^[a-z]$/i.test(key)
		? [`Key${key.toUpperCase()}`, key.toUpperCase().charCodeAt(0), key]
		: /^\d$/.test(key) ? [`Digit${key}`, key.charCodeAt(0), key] : ["", 0, key]);
	const inserts = typed !== undefined && !held.ctrlKey && !held.altKey && !held.metaKey;
	return { key, code, keyCode, ...held, ...(inserts ? { text: typed } : {}) };
}

/** Attaches to the tab for as long as `act` runs. */
export async function withInput(tabId, act) {
	const target = { tabId };
	try {
		await chrome.debugger.attach(target, "1.3");
	} catch (error) {
		throw new Error(`Real clicks and keys don't work in this tab (${error.message}). Developer tools may be open there; the person can close them or turn real input off.`);
	}
	try {
		// The banner pushes the page down: aim only once it is there.
		await new Promise((resolve) => setTimeout(resolve, 400));
		return await act((method, params) => {
			let timer;
			// A dialog the click opened holds the answer back: the click is done all the same.
			const late = new Promise((resolve) => {
				timer = setTimeout(resolve, 3_000);
			});
			return Promise.race([chrome.debugger.sendCommand(target, method, params), late]).finally(() => clearTimeout(timer));
		});
	} finally {
		await chrome.debugger.detach(target).catch(() => {});
	}
}

export async function click(send, { x, y }) {
	const at = { x, y, button: "left", clickCount: 1 };
	await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
	await send("Input.dispatchMouseEvent", { ...at, type: "mousePressed", buttons: 1 });
	await gone(send("Input.dispatchMouseEvent", { ...at, type: "mouseReleased", buttons: 0 }));
}

export async function press(send, { key, code, keyCode, text, ctrlKey, altKey, shiftKey, metaKey }) {
	const modifiers = (altKey ? 1 : 0) + (ctrlKey ? 2 : 0) + (metaKey ? 4 : 0) + (shiftKey ? 8 : 0);
	const event = { key, code, windowsVirtualKeyCode: keyCode, modifiers };
	await send("Input.dispatchKeyEvent", { ...event, type: text === undefined ? "rawKeyDown" : "keyDown", text });
	await gone(send("Input.dispatchKeyEvent", { ...event, type: "keyUp" }));
}

/** Types over what is selected. */
export async function type(send, text) {
	if (text === "") await press(send, keyOf("Delete"));
	else await send("Input.insertText", { text });
}

/** The page or tab may go away with the last event: that is what it was for. */
function gone(sent) {
	return sent.catch((error) => {
		if (!/closed|detached|navigated|not attached/i.test(error.message)) throw error;
	});
}
