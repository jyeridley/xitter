import { expect, test } from "bun:test";
import { renderMarkdown, slugify, validSlug } from "../src/markets-md";

test("slugify and validSlug", () => {
	expect(slugify("Why Bloxburg Politics Needs a Centralised Trading Database")).toBe(
		"why-bloxburg-politics-needs-a-centralised-trading-database",
	);
	expect(validSlug("why-bloxburg-politics-needs-a-centralised-trading-database")).toBe(true);
	expect(validSlug("Hello")).toBe(false);
	expect(validSlug("a")).toBe(false);
	expect(validSlug("-nope")).toBe(false);
	expect(validSlug("ok-slug-2")).toBe(true);
});

test("headings, emphasis, lists and links", () => {
	const html = renderMarkdown(`# Title

A *little* **bold** and a [link](/signup) plus [out](https://example.com/a).

- one
- two

1. first
2. second
`);
	expect(html).toContain("<h1>Title</h1>");
	expect(html).toContain("<em>little</em>");
	expect(html).toContain("<strong>bold</strong>");
	expect(html).toContain('<a href="/signup">link</a>');
	expect(html).toContain('<a href="https://example.com/a">out</a>');
	expect(html).toContain("<ul><li>one</li><li>two</li></ul>");
	expect(html).toContain("<ol><li>first</li><li>second</li></ol>");
});

test("raw HTML and unsafe URLs are escaped or dropped", () => {
	const html = renderMarkdown(`Hello <script>alert(1)</script> and [x](javascript:foo) and [ok](https://bse.jye.supply/press).

![pic](javascript:foo)
`);
	expect(html).toContain("&lt;script&gt;");
	expect(html).not.toContain("<script>");
	expect(html).not.toContain("javascript:");
	expect(html).toContain("x"); // label kept, href dropped
	expect(html).toContain('href="https://bse.jye.supply/press"');
});

test("fenced code stays escaped", () => {
	const html = renderMarkdown("```\n<script>x</script>\n```");
	expect(html).toBe("<pre><code>&lt;script&gt;x&lt;/script&gt;</code></pre>");
});
