// Runs inside a page (chrome.scripting, isolated world): must be self-contained.
// `describe` says what an action would touch, for the person's yes; `do` acts, only on what was described; `ready`
// prepares that same element for real input, and says which kind it takes.
export function actInPage({ phase, op, selector, value, attribute, expected, stroke }) {
	// Shadow roots, closed ones too: what they hold is on the page like the rest.
	const shadowOf = (host) =>
		(host instanceof HTMLElement ? globalThis.chrome?.dom?.openOrClosedShadowRoot(host) : null) ?? host.shadowRoot ?? null;
	const shadowsIn = (from) =>
		[...from.querySelectorAll("*")].flatMap((host) => {
			const root = shadowOf(host);
			return root ? [root, ...shadowsIn(root)] : [];
		});
	/** `host >>> inner` goes into host's shadow root; a plain selector goes into all of them if the page itself has no match. */
	const findAll = (wanted) => {
		const [first, ...inner] = wanted.match(/(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?!>>>)[\s\S])+|>>>/g)?.filter((part) => part !== ">>>") ?? [""];
		let found = [...document.querySelectorAll(first)];
		if (found.length === 0 && inner.length === 0) found = shadowsIn(document).flatMap((root) => [...root.querySelectorAll(first)]);
		for (const part of inner) found = found.flatMap((host) => [...(shadowOf(host)?.querySelectorAll(part) ?? [])]);
		return found;
	};
	const fail = (error) => ({ error });
	const visible = (el) => el.checkVisibility?.({ visibilityProperty: true }) !== false && el.getClientRects().length > 0;
	const unsafeUrl = (text) => /^\s*(javascript|vbscript|data):/i.test(text.replace(/[\u0000-\u0020]/g, ""));
	/** The element with the focus, inside shadow roots too. */
	const focused = () => {
		let at = document.activeElement;
		for (let inner = at; inner; inner = shadowOf(at)?.activeElement) at = inner;
		return at;
	};
	let el;
	if (selector) {
		let all;
		try {
			all = findAll(selector);
		} catch {
			return fail(`Invalid CSS selector: ${selector}`);
		}
		const shown = all.filter(visible);
		const found = shown.length > 0 ? shown : all;
		if (found.length === 0) return fail(`Nothing matches ${selector}. Read the page with format "controls" for selectors.`);
		if (found.length > 1) return fail(`${found.length} elements match ${selector}: use one that matches a single element.`);
		el = found[0];
	} else if (op === "press") {
		el = focused() ?? document.body;
		if (el.matches("iframe, frame")) return fail("The focus is in an embedded frame: give its `frame`.");
	}
	else if (op === "scroll") el = document.scrollingElement;
	else return fail("This needs a selector.");

	const type = (el.type ?? "").toLowerCase();
	const field = el.matches("input, textarea, select");
	const button = el.matches("button, input[type=submit], input[type=button], input[type=reset]");
	const label = (
		el.getAttribute("aria-label") ||
		el.labels?.[0]?.innerText ||
		(field && !button ? el.placeholder || el.name || el.id : el.innerText || el.value || el.title) ||
		""
	).trim().replace(/\s+/g, " ").slice(0, 80);
	const link = el.closest("a[href]")?.href;
	const what = `${el.tagName.toLowerCase()}${type && field ? ` (${type})` : ""}${label ? ` "${label}"` : ""}${op === "click" && link ? ` → ${link.slice(0, 200)}` : ""}`;

	if (["fill", "press", "set_text", "set_html", "set_attribute"].includes(op)) {
		if (type === "password" || /^(cc-|current-password|new-password|one-time-code)/.test(el.autocomplete ?? ""))
			return fail("Passwords, codes and card details are for the person to type.");
	}
	if (op === "fill") {
		if (!field && !el.isContentEditable) return fail(`${what} isn't a field.`);
		if (type === "file") return fail("Files are for the person to choose.");
		if (el.disabled || el.readOnly) return fail(`${what} can't be edited.`);
	}
	if (op === "set_attribute") {
		if (!attribute) return fail("This needs an attribute.");
		if (/^on|^srcdoc$/i.test(attribute) || unsafeUrl(value ?? "")) return fail("That attribute could run code.");
	}
	if (phase === "describe") return { what, origin: self.origin, url: location.href };
	if (what !== expected) return fail("The page changed since this was asked. Read it again.");

	const tell = (name, Type = Event, init = {}) =>
		el.dispatchEvent(new Type(name, { bubbles: true, cancelable: true, composed: true, ...init }));
	if (op !== "scroll") el.scrollIntoView({ block: "center", behavior: "instant" });
	if (phase === "ready") {
		const box = type === "checkbox" || type === "radio";
		if (op === "fill" && box && !["true", "false"].includes(value)) return fail('Fill a checkbox with "true" or "false".');
		if (op === "fill" && box && el.checked === (value === "true")) return { way: "none" };
		if (op === "click" || (op === "fill" && box)) {
			// The middle of what shows of its first line box: a link over two lines has nothing in its middle.
			const rect = [...el.getClientRects()].find(({ width, height }) => width > 0 && height > 0);
			if (!rect) return fail(`${what} doesn't show on the page.`);
			const x = (Math.max(rect.left, 0) + Math.min(rect.right, innerWidth)) / 2;
			const y = (Math.max(rect.top, 0) + Math.min(rect.bottom, innerHeight)) / 2;
			let hit = document.elementFromPoint(x, y);
			for (let inner = hit; inner; ) {
				const deeper = shadowOf(inner)?.elementFromPoint(x, y);
				inner = deeper && deeper !== inner ? deeper : null;
				hit = inner ?? hit;
			}
			for (let at = hit; at; at = at.assignedSlot ?? at.parentNode ?? at.host)
				if (at === el || (at.localName === "label" && at.control === el)) return { way: "click", x, y };
			return fail(`Something covers ${what}. Close or scroll away what is over it.`);
		}
		const typed = !field || el.tagName === "TEXTAREA" || ["text", "search", "email", "tel", "url"].includes(type);
		if (op !== "press" && !(op === "fill" && typed)) return { way: "simulated" };
		if (selector) el.focus();
		// Keys go wherever the focus is: never to another field.
		if (focused() !== el && !(op === "press" && !selector)) return fail(`${what} doesn't take the focus.`);
		if (op === "press") return { way: "key" };
		if (field) el.select();
		else getSelection().selectAllChildren(el);
		return { way: "text" };
	}
	switch (op) {
		case "click": {
			for (const [name, Type] of [["pointerover", PointerEvent], ["mouseover", MouseEvent], ["pointermove", PointerEvent], ["mousemove", MouseEvent]])
				tell(name, Type);
			for (const [name, Type] of [["pointerdown", PointerEvent], ["mousedown", MouseEvent], ["pointerup", PointerEvent], ["mouseup", MouseEvent]])
				tell(name, Type, { button: 0 });
			el.focus?.();
			el.click();
			break;
		}
		case "fill": {
			el.focus();
			const text = value ?? "";
			if (el.tagName === "SELECT") {
				const option = [...el.options].find((one) => one.value === text || one.text.trim() === text);
				if (!option) return fail(`No option "${text}". Options: ${[...el.options].slice(0, 40).map((one) => one.text.trim()).join(", ")}`);
				el.value = option.value;
			} else if (type === "checkbox" || type === "radio") {
				if (!["true", "false"].includes(text)) return fail('Fill a checkbox with "true" or "false".');
				if (el.checked !== (text === "true")) el.click();
				break;
			} else if (field) {
				// The prototype's setter: frameworks that wrap `value` notice the change.
				const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
				Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
			} else {
				getSelection().selectAllChildren(el);
				document.execCommand(text === "" ? "delete" : "insertText", false, text);
				break;
			}
			tell("input", InputEvent, { inputType: "insertReplacementText" });
			tell("change");
			break;
		}
		case "press": {
			const { key, code, keyCode, ctrlKey, altKey, shiftKey, metaKey } = stroke;
			const held = { key, code, keyCode, ctrlKey, altKey, shiftKey, metaKey };
			if (selector) el.focus();
			const go = tell("keydown", KeyboardEvent, held);
			// The browser does a real key's default action only for real keys: Enter in a field submits its form.
			if (go && key === "Enter" && el.matches("input") && el.form) el.form.requestSubmit();
			tell("keyup", KeyboardEvent, held);
			break;
		}
		case "scroll":
			if (selector) el.scrollIntoView({ block: "center" });
			else window.scrollBy({ top: Number(value ?? innerHeight * 0.8) || 0 });
			break;
		case "set_text":
			el.textContent = value ?? "";
			break;
		case "set_html": {
			const made = new DOMParser().parseFromString(value ?? "", "text/html");
			for (const bad of made.querySelectorAll("script, iframe, frame, object, embed, base, meta, link")) bad.remove();
			for (const one of made.querySelectorAll("*"))
				for (const { name, value: held } of [...one.attributes])
					if (/^on|^srcdoc$/i.test(name) || unsafeUrl(held)) one.removeAttribute(name);
			el.replaceChildren(...made.body.childNodes);
			break;
		}
		case "set_attribute":
			el.setAttribute(attribute, value ?? "");
			break;
		case "remove":
			el.remove();
			break;
		default:
			return fail("Unknown action");
	}
	return { what };
}

/**
 * Runs in every frame at once: takes a point in an embedded frame up to the page's own coordinates, each frame adding
 * where it holds the one below. A frame only passes on a point that really shows that frame, and whether it has the focus.
 */
export function relayPoint({ nonce }) {
	return new Promise((resolve) => {
		let last = null;
		const heard = ({ data, source }) => {
			if (data?.nonce !== nonce || last) return;
			const shadowOf = (host) =>
				(host instanceof HTMLElement ? globalThis.chrome?.dom?.openOrClosedShadowRoot(host) : null) ?? host.shadowRoot ?? null;
			const find = (from) => {
				for (const el of from.querySelectorAll("*")) {
					if (el.matches("iframe, frame") && el.contentWindow === source) return el;
					const root = shadowOf(el);
					const inner = root && find(root);
					if (inner) return inner;
				}
			};
			const held = find(document);
			if (!held) return;
			const rect = held.getBoundingClientRect();
			const style = getComputedStyle(held);
			const x = rect.left + (held.clientLeft + parseFloat(style.paddingLeft) + data.x) * (rect.width / held.offsetWidth);
			const y = rect.top + (held.clientTop + parseFloat(style.paddingTop) + data.y) * (rect.height / held.offsetHeight);
			const root = held.getRootNode();
			last = { nonce, x, y, shows: data.shows && root.elementFromPoint(x, y) === held, focus: data.focus && root.activeElement === held };
			if (window !== window.top) window.parent.postMessage(last, "*");
		};
		window.addEventListener("message", heard);
		setTimeout(() => {
			window.removeEventListener("message", heard);
			resolve(window === window.top ? last : null);
		}, 600);
	});
}

/** Starts the relay from the frame that holds the element; again and again, as the frames above may not listen yet. */
export function sendPoint({ nonce, x, y }) {
	const send = () => window.parent.postMessage({ nonce, x, y, shows: true, focus: true }, "*");
	send();
	const timer = setInterval(send, 50);
	setTimeout(() => clearInterval(timer), 500);
}
