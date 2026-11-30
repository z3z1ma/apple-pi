if (/\bat\s*:\s*[^\n,;{}]*Date\.now\s*\(/.test(event.content ?? "")) {
	return "Outside event timestamps cannot fall back to discovery time; use provider dates or a conservative observation floor.";
}
