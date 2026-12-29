import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { start } from "./setup.ts";

async function parts(t: TestContext, real: boolean) {
	const started = await start(t);
	const { panel, page } = await started.open();
	await panel.evaluate((on) => {
		(document.getElementById("write") as HTMLSelectElement).value = "free";
		(document.getElementById("real") as HTMLInputElement).checked = on;
	}, real);
	await page.goto(`${started.url}/parts`);
	const inner = page.frames().find((one) => one.url().includes("/inner"));
	assert(inner);
	const { agent } = started;
	const controls = await agent('read({ format: "controls" })');
	const selector = (label: string) => {
		const found = new RegExp(`${label}\\\\?".*?⟶ +(.*?)(?:\\\\n|\\n|",?\\s*$)`, "m").exec(controls)?.[1];
		assert(found, controls);
		return found.replaceAll('\\"', '"');
	};
	const frame = Number(/embedded frame (\d+):/.exec(controls)?.[1]);
	assert(frame > 0, controls);
	const act = (request: object) => agent(`interact(${JSON.stringify(request)})`);
	return { ...started, panel, page, inner, controls, selector, frame, act };
}

it("reads and acts inside web components and embedded frames", async (t) => {
	const { act, agent, page, inner, controls, selector, frame, panel, server, origin } = await parts(t, false);
	assert.match(await agent("read({})"), /CLOSED-TEXT/);
	assert.doesNotMatch(controls, /HUNTER3/);
	assert.match(selector("Deep"), />>>.*>>>/);
	assert.match(await act({ op: "click", selector: selector("Deep") }), /deep:false[\s\S]*simulated/);
	assert.match(await act({ op: "click", selector: selector("First") }), /first:false/);
	assert.match(await act({ op: "fill", selector: "#secret", value: "x" }), /for the person to type/);

	await act({ op: "click", selector: "#in", frame });
	assert.equal(await inner.textContent("#in"), "Inside false");
	await act({ op: "fill", selector: "#field", value: "Ada", frame });
	assert.equal(await inner.inputValue("#field"), "Ada");
	assert.match(await act({ op: "fill", selector: "#pin", value: "x", frame }), /for the person to type/);
	assert.match(await act({ op: "click", selector: "#in", frame: 999_999 }), /No frame/);

	// The question names the frame's own site; a frame loaded anew while it waits is left alone.
	await panel.evaluate(() => {
		(document.getElementById("write") as HTMLSelectElement).value = "ask";
	});
	const waiting = act({ op: "click", selector: "#in", frame });
	await panel.locator("#approval").waitFor({ state: "visible", timeout: 10_000 });
	assert.match(
		(await panel.locator("#approval").textContent()) ?? "",
		/on localhost:\d+\?[\s\S]*in a frame of 127\.0\.0\.1/,
	);
	await inner.goto(inner.url());
	await panel.evaluate(() => document.getElementById("allow")?.click());
	assert.match(await waiting, /page changed/);
	assert.equal(await inner.textContent("#in"), "Inside");

	// A frame at Pi's own address stays out of reach, in any mode.
	await panel.evaluate(() => {
		(document.getElementById("write") as HTMLSelectElement).value = "free";
	});
	await page.route(`${origin}/framed`, (route) =>
		route.fulfill({ contentType: "text/html", body: "<button id=yes>Pi</button>" }),
	);
	await page.evaluate((src) => {
		document.querySelector("iframe")!.src = src;
	}, `${origin}/framed`);
	await page.frameLocator("iframe").locator("#yes").waitFor({ timeout: 10_000 });
	const own = /embedded frame (\d+): [^\]]*framed/.exec(await agent('read({ format: "controls" })'))?.[1];
	assert(own);
	assert.match(await act({ op: "click", selector: "#yes", frame: Number(own) }), /off limits/);
	assert.equal(await page.title(), "Parts deep:false first:false");
	assert.deepEqual(server.errors, []);
});

it("gives real clicks and keys when the person turns them on", async (t) => {
	const { act, page, inner, selector, frame, server } = await parts(t, true);
	assert.match(await act({ op: "click", selector: selector("Deep") }), /deep:true[\s\S]*real/);
	assert.match(await act({ op: "click", selector: "#under" }), /covers/);

	await act({ op: "fill", selector: "#top", value: "old" });
	await act({ op: "fill", selector: "#top", value: "new" });
	assert.equal(await page.inputValue("#top"), "new");
	await act({ op: "press", selector: "#top", value: "Home" });
	await act({ op: "press", selector: "#top", value: "a" });
	assert.equal(await page.inputValue("#top"), "anew");
	await act({ op: "press", selector: "#top", value: "Control+a" });
	await act({ op: "press", value: "Backspace" });
	assert.equal(await page.inputValue("#top"), "");
	assert.match(await act({ op: "press", selector: "#top", value: "Control+v" }), /clipboard/);

	// In a frame of another site, scrolled out of view, with a border and the browser's zoom.
	for (const zoom of [1, 1.5]) {
		await page.evaluate(() => scrollTo(0, 0));
		await inner.evaluate(() => {
			document.getElementById("in")!.textContent = "Inside";
		});
		await (
			await page
				.context()
				.pages()
				.find((one) => one.url().includes("panel.html"))
		)?.evaluate(`chrome.tabs.query({ active: true }).then(([tab]) => chrome.tabs.setZoom(tab.id, ${zoom}))`);
		assert.match(await act({ op: "click", selector: "#in", frame }), /"real/);
		assert.equal(await inner.textContent("#in"), "Inside true");
	}
	await act({ op: "fill", selector: "#field", value: "Ada", frame });
	assert.equal(await inner.inputValue("#field"), "Ada");
	await act({ op: "press", selector: "#field", value: "Tab", frame });
	assert.equal(await inner.evaluate(() => document.activeElement?.id), "next");
	// Tab again reaches the password: keys stop there.
	await act({ op: "press", value: "Tab", frame });
	assert.match(await act({ op: "press", value: "a", frame }), /for the person to type/);
	assert.match(await act({ op: "press", value: "a" }), /embedded frame/);
	assert.deepEqual(server.errors, []);
});
