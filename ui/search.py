#!/usr/bin/env python3
"""Pesquisa na web e extrai conteúdo legível de páginas públicas."""
import ipaddress
import json
import re
import socket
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
        elif tag in ("a", "div") and "result__snippet" in classes and self.results:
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
            self.capture, self.buffer = None, []
        elif self.capture == "snippet" and tag in ("a", "div"):
            self.results[-1]["snippet"] = " ".join("".join(self.buffer).split())
            self.capture, self.buffer = None, []


class PageParser(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "nav", "footer", "header", "form", "aside"}
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip = 0
        self.parts = []
        self.title = False
        self.in_title = False
        self.page_title = []

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.skip += 1
        if tag == "title":
            self.in_title = True
        if tag in ("p", "br", "div", "li", "h1", "h2", "h3", "article"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip:
            self.skip -= 1
        if tag == "title":
            self.in_title = False
        if tag in ("p", "br", "div", "li", "h1", "h2", "h3", "article"):
            self.parts.append("\n")

    def handle_data(self, data):
        if self.skip:
            return
        value = " ".join(data.split())
        if not value:
            return
        if self.in_title:
            self.page_title.append(value)
        self.parts.append(value)


def validate_public_url(raw):
    parsed = urlparse(raw)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    host = parsed.hostname.lower().rstrip(".")
    if host in ("localhost",) or host.endswith(".localhost") or host.endswith(".local"):
        return False
    try:
        addresses = socket.getaddrinfo(host, None)
        for item in addresses:
            ip = ipaddress.ip_address(item[4][0])
            if not ip.is_global:
                return False
    except (OSError, ValueError):
        return False
    return True


def clean_url(raw):
    raw = urljoin("https://duckduckgo.com", (raw or "").strip())
    parsed = urlparse(raw)
    if (parsed.hostname or "").endswith("duckduckgo.com"):
        target = parse_qs(parsed.query).get("uddg", [""])[0]
        if target:
            raw = unquote(target)
            parsed = urlparse(raw)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return ""
    if (parsed.hostname or "").endswith("duckduckgo.com"):
        return ""
    return raw


def fetch_page(url):
    if not validate_public_url(url):
        return ""
    request = Request(url, headers={
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml"
    })
    try:
        with urlopen(request, timeout=7) as response:
            content_type = response.headers.get("Content-Type", "").lower()
            if "text/html" not in content_type and "application/xhtml+xml" not in content_type:
                return ""
            raw = response.read(450_000)
            encoding = response.headers.get_content_charset() or "utf-8"
        parser = PageParser()
        parser.feed(raw.decode(encoding, errors="replace"))
        text = re.sub(r"[ \t]+\n", "\n", "\n".join(parser.parts))
        text = re.sub(r"\n{3,}", "\n\n", text).strip()
        return text[:4200]
    except Exception:
        return ""


def search(query):
    query = str(query or "").strip()[:300]
    if not query:
        return []
    url = "https://html.duckduckgo.com/html/?q=" + quote(query)
    request = Request(url, headers={
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36",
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
        if len(output) == 5:
            break
    # Abre apenas os três primeiros resultados, com limites de tempo e tamanho.
    for item in output[:3]:
        item["page_content"] = fetch_page(item["url"])
    return output


if __name__ == "__main__":
    try:
        payload = json.load(sys.stdin)
        print(json.dumps({"results": search(payload.get("query", ""))}, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False))
        sys.exit(1)
