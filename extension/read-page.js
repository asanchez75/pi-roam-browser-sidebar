// Runs inside a page (chrome.scripting, isolated world): must be self-contained. Never changes the page.
export function readFrame({ format, selector }) {
	const SECRET = /pass|secret|token|csrf|otp|cvc|cvv|card/i;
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
	let roots;
	try {
		roots = selector ? findAll(selector).slice(0, 50) : [document.documentElement];
	} catch {
		return { error: `Invalid CSS selector: ${selector}` };
	}
	if (roots.length === 0) return { url: location.href, content: "", matches: 0 };
	const sensitive = (el) =>
		el.type === "password" || el.type === "hidden" ||
		SECRET.test(`${el.name} ${el.id} ${el.autocomplete}`);

	if (format === "controls") {
		const pathOf = (el) => {
			const root = el.getRootNode();
			return root instanceof ShadowRoot ? `${pathOf(root.host)} >>> ${within(el, root)}` : within(el, root);
		};
		const within = (el, root) => {
			const single = (sel) => root.querySelectorAll(sel).length === 1;
			if (el.id && single(`#${CSS.escape(el.id)}`)) return `#${CSS.escape(el.id)}`;
			for (const name of ["data-testid", "name", "aria-label"]) {
				const held = el.getAttribute(name);
				const sel = held && `${el.localName}[${name}=${JSON.stringify(held)}]`;
				if (sel && single(sel)) return sel;
			}
			if (el === document.body || el === document.documentElement) return el.localName;
			const at = [...el.parentNode.children].indexOf(el) + 1;
			// At the top of a shadow root there is no parent element to start from.
			if (!el.parentElement) return `${CSS.escape(el.localName)}:nth-child(${at}):not(* > *)`;
			return `${within(el.parentElement, root)} > ${CSS.escape(el.localName)}:nth-child(${at})`;
		};
		const wanted = "a[href], button, input, select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [contenteditable=''], [contenteditable=true]";
		const all = new Set();
		const collect = (el) => {
			if (el.matches(wanted)) all.add(el);
			for (const child of [...(shadowOf(el)?.children ?? []), ...el.children]) collect(child);
		};
		roots.forEach(collect);
		const lines = [...all]
			.filter((el) => el.type !== "hidden" && el.getClientRects().length > 0)
			.slice(0, 500)
			.map((el) => {
				const label = el.getAttribute("aria-label") || el.labels?.[0]?.innerText || el.innerText || el.placeholder || el.title || "";
				const now = el.matches("input, select, textarea") && !el.matches("[type=submit], [type=button]")
					? ` = ${sensitive(el) ? "[hidden]" : JSON.stringify(el.type === "checkbox" || el.type === "radio" ? el.checked : String(el.value).slice(0, 100))}`
					: "";
				const kind = el.localName === "input" ? `input ${el.type}` : el.getAttribute("role") ?? el.localName;
				return `${kind} ${JSON.stringify((label || (now ? "" : el.value) || "").trim().replace(/\s+/g, " ").slice(0, 80))}${now}  ⟶  ${pathOf(el)}`;
			});
		return { url: location.href, content: lines.join("\n"), matches: lines.length };
	}
	if (format === "text") {
		// innerText leaves out shadow roots: theirs follows.
		const shadowText = (root) =>
			[...root.childNodes]
				.map((node) => (node instanceof HTMLElement ? (node.checkVisibility() ? node.innerText : "") : node.nodeType === Node.TEXT_NODE && root.host.checkVisibility() ? node.data.trim() : ""))
				.filter(Boolean)
				.join("\n");
		const content = roots
			.map((el) => (el === document.documentElement ? document.body : el))
			.filter(Boolean)
			.flatMap((el) => [el.innerText ?? "", ...[shadowOf(el)].filter(Boolean).flatMap((own) => [own, ...shadowsIn(own)]).map(shadowText), ...shadowsIn(el).map(shadowText)])
			.filter((text) => text !== "")
			.join("\n\n");
		return { url: location.href, content, matches: roots.length };
	}
	const DROP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "LINK"]);
	const copy = (node) => {
		if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.data);
		if (node.nodeType !== Node.ELEMENT_NODE || DROP.has(node.tagName)) return null;
		const out = node.cloneNode(false);
		for (const { name, value } of [...out.attributes]) {
			if (/^on/i.test(name) || name === "style" || name === "nonce" || name === "srcdoc") out.removeAttribute(name);
			else if (value.startsWith("data:")) out.setAttribute(name, "data:…");
		}
		if (node.tagName === "INPUT") {
			if (sensitive(node)) out.setAttribute("value", "[hidden]");
			else if (node.value) out.setAttribute("value", node.value);
		}
		if (node.tagName === "META" && SECRET.test(node.name)) out.setAttribute("content", "[hidden]");
		if (node.tagName === "TEXTAREA") {
			out.textContent = sensitive(node) ? "[hidden]" : node.value;
			return out;
		}
		// Shadow roots are part of what the person sees.
		for (const child of [...(shadowOf(node)?.childNodes ?? []), ...node.childNodes]) {
			const made = copy(child);
			if (made) out.append(made);
		}
		return out;
	};
	// An inert document, so copied images and custom elements neither load nor run.
	const inert = document.implementation.createHTMLDocument("");
	const content = roots.map((el) => {
		const made = copy(el);
		return made ? inert.importNode(made, true).outerHTML : "";
	}).join("\n");
	return { url: location.href, content, matches: roots.length };
}
