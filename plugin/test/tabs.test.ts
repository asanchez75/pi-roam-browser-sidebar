import assert from "node:assert/strict";
import { it } from "node:test";
import { start } from "./setup.ts";

it("lets the chat in the sidebar read only the shared tabs", async (t) => {
	const { agent, open, server } = await start(t);
	const { panel } = await open();
	const text = await agent("read({})");
	assert.match(text, /VISIBLE-TEXT/);
	assert.doesNotMatch(text, /OTHER-TAB-TEXT/);

	const html = await agent('read({ format: "html" })');
	assert.match(html, /hero/);
	assert.match(html, /\[hidden\]/);
	assert.doesNotMatch(html, /HUNTER2|SCRIPT-BODY|onclick/);
	assert.match(await agent('read({ selector: "#hero" })'), /VISIBLE-TEXT/);

	const one = await agent("tabs({})");
	assert.match(one, /Fixture/);
	assert.doesNotMatch(one, /Other/);

	const scope = (value: string) =>
		panel.evaluate((to) => {
			const select = document.getElementById("scope") as HTMLSelectElement;
			select.value = to;
			select.dispatchEvent(new Event("change"));
		}, value);
	await scope("all");
	const all = await agent("tabs({})");
	assert.match(all, /Other/);
	assert.doesNotMatch(all, /QUERY-SECRET/);
	const id = /"tab":\s*(\d+),\s*"title":\s*"Other"/.exec(all)?.[1];
	assert.match(await agent(`read({ tab: ${id} })`), /OTHER-TAB-TEXT/);
	await scope("active");
	assert.match(await agent(`read({ tab: ${id} })`), /isn't shared/);
	await scope("off");
	assert.match(await agent("read({})"), /turned off/);

	assert.deepEqual(server.errors, []);
});
