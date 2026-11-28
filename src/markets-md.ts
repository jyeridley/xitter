// A small, safe Markdown-to-HTML renderer for BSE Press posts.
// Raw HTML in the source is escaped, not executed. Links and images may only
// point at http(s) URLs or a same-site path.
const esc = (t: string) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function slugify(title: string): string {
	const s = title
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 80);
	return s;
}

export function validSlug(s: string): boolean {
	return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s) && s.length >= 2 && s.length <= 80;
}

const SAFE_HREF = /^(https?:\/\/[^\s<>"']+|\/(?!\/)[^\s<>"']*)$/i;

function safeHref(raw: string): string | null {
	const u = raw.trim();
	if (!SAFE_HREF.test(u)) return null;
	if (/^[a-z]+:/i.test(u) && !/^https?:\/\//i.test(u)) return null;
	if (u.toLowerCase().startsWith("javascript:") || u.toLowerCase().startsWith("data:")) return null;
	return u;
}

function inline(s: string): string {
	// placeholders so emphasis doesn't chew through escaped HTML or code
	const slots: string[] = [];
	const keep = (html: string) => `\u0000${slots.push(html) - 1}\u0000`;
	let t = esc(s);
	t = t.replace(/`([^`]+)`/g, (_, c) => keep(`<code>${c}</code>`));
	t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, href) => {
		const u = safeHref(href);
		return u ? keep(`<img src="${esc(u)}" alt="${alt}">`) : _;
	});
	t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
		const u = safeHref(href);
		return u ? keep(`<a href="${esc(u)}">${label}</a>`) : label;
	});
	t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
	t = t.replace(/(^|[^\w*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
	t = t.replace(/\u0000(\d+)\u0000/g, (_, i) => slots[+i]);
	return t;
}

export function renderMarkdown(src: string): string {
	const text = String(src ?? "").replace(/\r\n/g, "\n").trim();
	if (!text) return "";
	const lines = text.split("\n");
	const out: string[] = [];
	let i = 0;
	const flushPara = (buf: string[]) => {
		const body = buf.join("\n").trim();
		if (body) out.push(`<p>${inline(body).replace(/\n/g, "<br>")}</p>`);
		buf.length = 0;
	};
	while (i < lines.length) {
		const line = lines[i];
		if (/^```/.test(line)) {
			const fence: string[] = [];
			i++;
			while (i < lines.length && !/^```/.test(lines[i])) fence.push(lines[i++]);
			if (i < lines.length) i++;
			out.push(`<pre><code>${esc(fence.join("\n"))}</code></pre>`);
			continue;
		}
		if (/^---+\s*$/.test(line) || /^\*\*\*+\s*$/.test(line)) {
			out.push("<hr>");
			i++;
			continue;
		}
		const h = /^(#{1,3})\s+(.+)$/.exec(line);
		if (h) {
			const n = h[1].length;
			out.push(`<h${n}>${inline(h[2].trim())}</h${n}>`);
			i++;
			continue;
		}
		if (/^>\s?/.test(line)) {
			const buf: string[] = [];
			while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i].replace(/^>\s?/, ""));
			out.push(`<blockquote>${renderMarkdown(buf.join("\n"))}</blockquote>`);
			continue;
		}
		if (/^\s*[-*]\s+/.test(line)) {
			const items: string[] = [];
			while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(`<li>${inline(lines[i].replace(/^\s*[-*]\s+/, ""))}</li>`), i++;
			out.push(`<ul>${items.join("")}</ul>`);
			continue;
		}
		if (/^\s*\d+\.\s+/.test(line)) {
			const items: string[] = [];
			while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) items.push(`<li>${inline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`), i++;
			out.push(`<ol>${items.join("")}</ol>`);
			continue;
		}
		if (!line.trim()) {
			i++;
			continue;
		}
		const buf: string[] = [];
		while (i < lines.length && lines[i].trim() && !/^#{1,3}\s/.test(lines[i]) && !/^```/.test(lines[i]) && !/^>\s?/.test(lines[i]) && !/^\s*[-*]\s+/.test(lines[i]) && !/^\s*\d+\.\s+/.test(lines[i]) && !/^---+\s*$/.test(lines[i])) buf.push(lines[i++]);
		flushPara(buf);
	}
	return out.join("\n");
}
