import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { start } from "./setup.ts";

it("acts in the browser as the person's switches and answers allow", async (t) => {
	const { agent, open, server, browser, url, origin } = await start(t);
	const { panel, page } = await open();
	const press = (id: string) => panel.evaluate((to) => document.getElementById(to)?.click(), id);
	const asked = () => panel.locator("#approval").waitFor({ state: "visible", timeout: 10_000 });
	const mode = (value: string) =>
		panel.evaluate((to) => {
			const select = document.getElementById("write") as HTMLSelectElement;
			select.value = to;
			select.dispatchEvent(new Event("change"));
		}, value);
	const click = 'interact({ op: "click", selector: "#b" })';

	const controls = await agent('read({ format: "controls" })');
	assert.match(controls, /button.*Go.*#b/);
	assert.doesNotMatch(controls, /HUNTER2/);

	// Asks by default: nothing happens before the yes, nor after a no.
	const no = agent(click);
	await asked();
	assert.match((await panel.locator("#approval").textContent()) ?? "", /button "Go"/);
	assert.equal(await page.title(), "Fixture");
	await press("deny");
	assert.match(await no, /said no/);
	assert.equal(await page.title(), "Fixture");
	const yes = agent(click);
	await asked();
	await press("allow");
	assert.match(await yes, /Fixture1/);

	// A page that moved on while the question waited is left alone.
	const moved = agent(click);
	await asked();
	await page.goto(`${url}/#elsewhere`);
	await press("allow");
	assert.match(await moved, /changed while waiting/);

	await mode("off");
	assert.match(await agent(click), /read only/);

	await mode("free");
	await agent('interact({ op: "fill", selector: "#name", value: "Ada" })');
	assert.equal(await page.inputValue("#name"), "Ada");
	assert.match(await agent('interact({ op: "fill", selector: "#pw", value: "x" })'), /for the person to type/);
	await agent('interact({ op: "set_html", selector: "#hero", value: "<b onclick=x()>NEW</b><script>1</script>" })');
	assert.equal(await page.innerHTML("#hero"), "<b>NEW</b>");
	assert.match(await agent('interact({ op: "remove", selector: "input" })'), /elements match/);
	assert.match(await agent('interact({ op: "press", selector: "#name", value: "Enter" })'), /Other/);

	// Tabs: opened, switched, closed; Pi's own pages and other schemes never.
	const made = browser.waitForEvent("page");
	const opened = await agent(`navigate({ op: "open", url: "${url}/other?new" })`);
	const tab = /"tab":\s*(\d+)/.exec(opened)?.[1];
	const fresh = await made;
	assert.match(fresh.url(), /other\?new/);
	const closed = fresh.waitForEvent("close");
	assert.match(await agent(`navigate({ op: "close", tab: ${tab} })`), /"closed":\s*true/);
	await closed;
	assert.match(await agent(`navigate({ op: "open", url: "${origin}/" })`), /off limits/);
	assert.match(
		await agent(`navigate({ op: "open", url: "${origin.replace("127.0.0.1", "localhost")}/" })`),
		/off limits/,
	);
	assert.match(await agent('navigate({ op: "open", url: "file:///etc/passwd" })'), /Only http/);
	assert.deepEqual(server.errors, []);
});

it("drops a question once its agent is gone, not when another page shows", async (t) => {
	const { agent, harness, open, show } = await start(t);
	const { panel, page } = await open();
	void agent('interact({ op: "click", selector: "#b" })').catch(() => {});
	const question = panel.locator("#approval");
	await question.waitFor({ state: "visible", timeout: 10_000 });
	await show(panel, "/");
	await new Promise((resolve) => setTimeout(resolve, 1_500));
	assert.equal(await question.isVisible(), true);
	await harness.close(context);
	await question.waitFor({ state: "hidden", timeout: 10_000 });
	assert.equal(await page.title(), "Fixture");
});
