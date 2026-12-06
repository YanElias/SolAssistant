
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = 3000;
const HOST = "127.0.0.1";
const OLLAMA_URL = "http://127.0.0.1:11434";
const MODEL = "sol-assistant";
const ROOT = __dirname;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function sendJSON(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8"
  });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let body = "";

  for await (const chunk of req) {
    body += chunk;

    if (body.length > 30 * 1024 * 1024) {
      throw new Error("Envio muito grande. Limite de 30 MB.");
    }
  }

  return JSON.parse(body || "{}");
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);

  if (req.method === "GET" && url.pathname === "/api/health") {
    try {
      const response = await fetch(`${OLLAMA_URL}/api/tags`);
      sendJSON(res, 200, { connected: response.ok });
    } catch {
      sendJSON(res, 200, { connected: false });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/chat") {
    try {
      const body = await readBody(req);

      if (!Array.isArray(body.messages)) {
        return sendJSON(res, 400, { error: "Mensagens inválidas." });
      }

      const hasImages = body.messages.some(m => Array.isArray(m?.images) && m.images.length > 0);
      const selectedModel = hasImages ? (process.env.SOL_VISION_MODEL || "qwen2.5vl:3b") : MODEL;

      const messages = body.messages
        .filter(m =>
          m &&
          ["user", "assistant"].includes(m.role) &&
          typeof m.content === "string"
        )
        .map(m => ({
          role: m.role,
          content: m.content,
          ...(Array.isArray(m.images) && m.images.length ? { images: m.images.filter(image => typeof image === "string").slice(0, 4) } : {})
        }));

      const response = await fetch(`${OLLAMA_URL}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: selectedModel,
          messages,
          stream: false
        })
      });

      const data = await response.json();

      if (!response.ok) {
        return sendJSON(res, response.status, {
          error: data.error || "Erro no Ollama."
        });
      }

      sendJSON(res, 200, data);
    } catch (error) {
      sendJSON(res, 500, {
        error: error.message || "Não foi possível conectar ao Ollama."
      });
    }

    return;
  }

  if (req.method !== "GET") {
    return sendJSON(res, 405, { error: "Método não permitido." });
  }

  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") pathname = "/index.html";

  const filePath = path.resolve(ROOT, "." + pathname);

  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
    res.writeHead(403);
    return res.end("Acesso negado.");
  }

  fs.readFile(filePath, (error, file) => {
    if (error) {
      res.writeHead(404);
      return res.end("Arquivo não encontrado.");
    }

    const type = mimeTypes[path.extname(filePath)] || "application/octet-stream";

    res.writeHead(200, {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff"
    });

    res.end(file);
  });
});

server.listen(PORT, HOST, () => {
  console.log("");
  console.log("☀️ SOL AI");
  console.log(`Site: http://localhost:${PORT}`);
  console.log(`Modelo: ${MODEL}`);
  console.log("");
});
