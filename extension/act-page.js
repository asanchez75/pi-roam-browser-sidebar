// Runs inside a page (chrome.scripting, isolated world): must be self-contained.
// `describe` says what an action would touch, for the person's yes; `do` acts, only on what was described.
export function actInPage({ phase, op, selector, value, attribute, expected }) {
	const fail = (error) => ({ error });
	const visible = (el) => el.checkVisibility?.({ visibilityProperty: true }) !== false && el.getClientRects().length > 0;
	const unsafeUrl = (text) => /^\s*(javascript|vbscript|data):/i.test(text.replace(/[\u0000-\u0020]/g, ""));
	let el;
	if (selector) {
		let all;
		try {
			all = [...document.querySelectorAll(selector)];
		} catch {
			return fail(`Invalid CSS selector: ${selector}`);
		}
		const shown = all.filter(visible);
		const found = shown.length > 0 ? shown : all;
		if (found.length === 0) return fail(`Nothing matches ${selector}. Read the page with format "controls" for selectors.`);
		if (found.length > 1) return fail(`${found.length} elements match ${selector}: use one that matches a single element.`);
		el = found[0];
	} else if (op === "press") el = document.activeElement ?? document.body;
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
	if (phase === "describe") return { what };
	if (what !== expected) return fail("The page changed since this was asked. Read it again.");

	const tell = (name, Type = Event, init = {}) =>
		el.dispatchEvent(new Type(name, { bubbles: true, cancelable: true, composed: true, ...init }));
	if (op !== "scroll") el.scrollIntoView({ block: "center", behavior: "instant" });
	switch (op) {
		case "click": {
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
			const key = value ?? "Enter";
			if (selector) el.focus();
			const go = tell("keydown", KeyboardEvent, { key, code: key });
			// The browser does a real key's default action only for real keys: Enter in a field submits its form.
			if (go && key === "Enter" && el.matches("input") && el.form) el.form.requestSubmit();
			tell("keyup", KeyboardEvent, { key, code: key });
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
