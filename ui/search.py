#!/usr/bin/env python3
"""Busca na web usando DuckDuckGo HTML e retorna resultados estruturados em JSON."""
import json
import sys
from html.parser import HTMLParser
from urllib.parse import parse_qs, unquote, urlparse, urljoin, quote
from urllib.request import Request, urlopen


class ResultsParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.results = []
        self.capture = None
        self.buffer = []
        self.pending = None

    @staticmethod
    def classes(attrs):
        return dict(attrs).get("class", "").split()

    def handle_starttag(self, tag, attrs):
        classes = self.classes(attrs)
        attrs_map = dict(attrs)
        if tag == "a" and "result__a" in classes:
            self.capture = "title"
            self.buffer = []
            self.pending = {"url": attrs_map.get("href", ""), "title": "", "snippet": ""}
        elif tag in ("a", "div") and "result__snippet" in classes:
            self.capture = "snippet"
            self.buffer = []

    def handle_data(self, data):
        if self.capture:
            self.buffer.append(data)

    def handle_endtag(self, tag):
        if self.capture == "title" and tag == "a":
            if self.pending:
                self.pending["title"] = " ".join("".join(self.buffer).split())
                self.results.append(self.pending)
                self.pending = None
            self.capture = None
            self.buffer = []
        elif self.capture == "snippet" and tag in ("a", "div"):
            if self.results:
                self.results[-1]["snippet"] = " ".join("".join(self.buffer).split())
            self.capture = None
            self.buffer = []


def clean_url(raw):
    raw = raw.strip()
    raw = urljoin("https://duckduckgo.com", raw)
    parsed = urlparse(raw)
    if "duckduckgo.com" in (parsed.hostname or ""):
        target = parse_qs(parsed.query).get("uddg", [""])[0]
        if target:
            raw = unquote(target)
            parsed = urlparse(raw)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return ""
    if parsed.hostname and parsed.hostname.endswith("duckduckgo.com"):
        return ""
    return raw


def search(query):
    query = str(query or "").strip()[:300]
    if not query:
        return []
    url = "https://html.duckduckgo.com/html/?q=" + quote(query)
    request = Request(url, headers={
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
        "Accept": "text/html"
    })
    with urlopen(request, timeout=15) as response:
        html = response.read(2_500_000).decode("utf-8", errors="replace")
    parser = ResultsParser()
    parser.feed(html)
    output, seen = [], set()
    for item in parser.results:
        link = clean_url(item.get("url", ""))
        title = item.get("title", "").strip()
        if not link or not title or link in seen:
            continue
        seen.add(link)
        output.append({
            "title": title[:240],
            "url": link,
            "snippet": item.get("snippet", "")[:700]
        })
        if len(output) == 7:
            break
    return output


if __name__ == "__main__":
    try:
        payload = json.load(sys.stdin)
        print(json.dumps({"results": search(payload.get("query", ""))}, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False))
        sys.exit(1)
