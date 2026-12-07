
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


// A pesquisa é executada em Python; Node.js continua cuidando do servidor e do streaming.
const { spawn } = require("child_process");

function shouldSearch(query) {
  const text = String(query || "");
  const explicit = /\b(pesquise|pesquisar|pesquisa na internet|pesquisa na web|procure na internet|procure na web|busque na internet|busque na web|pesquisa online|pesquisar online|pesquise online|notícias|noticias|novidades|lançamento|lancamento|lançou|lancou|mais recente|atualmente|hoje|agora|preço atual|preco atual|versão|versao|atualização|atualizacao|update|release|latest|new features)\b/i.test(text);
  const asksMinecraftUpdates = /minecraft/i.test(text) && /\b(últim[ao]s?|ultim[ao]s?|atualizaç(?:ão|ões)|atualizac(?:ao|oes)|novidade|novidades|vers(?:ão|ões)|vers(?:ao|oes)|lançamento|lancamento|update|release|snapshot)\b/i.test(text);
  return explicit || asksMinecraftUpdates;
}

function searchWeb(query) {
  return new Promise((resolve, reject) => {
    const python = process.env.PYTHON || "python3";
    const child = spawn(python, [path.join(ROOT, "search.py")], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new Error("A pesquisa em Python demorou demais.")); }, 20000);
    function finish(error, results) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(results);
    }
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      stdout += chunk;
      if (stdout.length > 1024 * 1024) { child.kill("SIGKILL"); finish(new Error("A resposta do pesquisador ficou grande demais.")); }
    });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", error => finish(new Error("Não consegui iniciar o Python 3. " + error.message)));
    child.on("close", code => {
      if (settled) return;
      let data;
      try { data = JSON.parse(stdout); } catch { return finish(new Error("O pesquisador Python retornou uma resposta inválida. " + stderr.slice(0, 200))); }
      if (code !== 0 || data.error) return finish(new Error(data.error || stderr || "A pesquisa falhou."));
      finish(null, Array.isArray(data.results) ? data.results : []);
    });
    child.stdin.end(JSON.stringify({ query }));
  });
}

function buildSearchContext(query, results) {
  if (!results.length) return "PESQUISA NA INTERNET REALIZADA AGORA, MAS SEM RESULTADOS. A busca não encontrou páginas legíveis para: " + query + ". Você NÃO deve responder com lembranças antigas como se fossem atuais. Não invente uma versão, data ou fonte. Diga claramente que a busca não trouxe resultados suficientes.";
  const sources = results.map((item, index) => {
    const page = item.page_content
      ? "\
CONTEÚDO EXTRAÍDO DA PÁGINA (texto público):\
" + item.page_content
      : "\
CONTEÚDO DA PÁGINA: não foi possível abrir; use o trecho do buscador com cautela.";
    return (index + 1) + ". " + item.title + "\
URL: " + item.url +
      "\
Trecho do buscador: " + (item.snippet || "Sem trecho.") + page;
  }).join("\
\
");
  return "PESQUISA NA INTERNET REALIZADA AGORA. A aplicação pesquisou a web e abriu até três páginas. " +
    "REGRA PRINCIPAL: para fatos atuais, responda usando primeiro o conteúdo extraído abaixo, NÃO sua memória de treinamento. " +
    "Nunca diga que não tem acesso à internet: você recebeu resultados reais nesta mensagem. " +
    "Não invente informações ausentes. Diferencie anúncio oficial, notícia, rumor e informação não confirmada. " +
    "Se fontes divergirem, explique a divergência. Se não houver evidência suficiente para responder, diga exatamente o que não conseguiu confirmar. " +
    "Inclua uma seção Fontes com links Markdown para as páginas realmente usadas, copiando as URLs sem alterá-las. " +
    "Não invente datas de publicação nem afirme que uma página foi aberta se o conteúdo extraído estiver vazio. " +
    "\
\
PERGUNTA DO USUÁRIO: " + query + "\
\
RESULTADOS E CONTEÚDO:\
" + sources;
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

  if (req.method === "GET" && url.pathname === "/api/generate-image") {
    const prompt = (url.searchParams.get("prompt") || "").trim().slice(0, 700);
    const width = Math.min(1024, Math.max(512, Number(url.searchParams.get("width")) || 768));
    const height = Math.min(1024, Math.max(512, Number(url.searchParams.get("height")) || 768));
    if (!prompt) return sendJSON(res, 400, { error: "Escreva uma descrição para a imagem." });

    try {
      const imageUrl = new URL("https://image.pollinations.ai/prompt/" + encodeURIComponent(prompt));
      imageUrl.searchParams.set("width", String(width));
      imageUrl.searchParams.set("height", String(height));
      imageUrl.searchParams.set("nologo", "true");
      imageUrl.searchParams.set("seed", String(Math.floor(Math.random() * 2147483647)));
      const imageResponse = await fetch(imageUrl, { signal: AbortSignal.timeout(90000) });
      if (!imageResponse.ok) {
        const detail = await imageResponse.text().catch(() => "");
        return sendJSON(res, imageResponse.status, {
          error: imageResponse.status === 429 || imageResponse.status === 402
            ? "O gerador gratuito está no limite de uso. Aguarde um pouco e tente novamente."
            : "O serviço de imagens retornou um erro. " + detail.slice(0, 180)
        });
      }
      const image = Buffer.from(await imageResponse.arrayBuffer());
      res.writeHead(200, {
        "Content-Type": imageResponse.headers.get("content-type") || "image/jpeg",
        "Content-Length": image.length,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      res.end(image);
    } catch (error) {
      sendJSON(res, 502, {
        error: error.name === "TimeoutError"
          ? "O gerador demorou demais para responder. Tente novamente."
          : "Não foi possível acessar o gerador de imagens: " + error.message
      });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/chat") {
    const chatController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) chatController.abort();
    });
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

      if (hasImages) {
        const tagsResponse = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(6000) });
        const tags = tagsResponse.ok ? await tagsResponse.json() : { models: [] };
        const available = (tags.models || []).some(model =>
          model.name === selectedModel || model.name.startsWith(selectedModel + ":")
        );
        if (!available) {
          return sendJSON(res, 400, {
            error: `O modelo de visão "${selectedModel}" não está instalado. Execute no terminal: ollama pull ${selectedModel}`
          });
        }
      }

      const lastUserMessage = [...messages].reverse().find(message => message.role === "user");
      const searchQuery = lastUserMessage?.content || "";
      let searchResults = null;
      if (!hasImages && shouldSearch(searchQuery)) {
        try {
          searchResults = await searchWeb(searchQuery);
          messages.unshift({
            role: "system",
            content: buildSearchContext(searchQuery, searchResults)
          });
        } catch (error) {
          searchResults = [];
          messages.unshift({
            role: "system",
            content: "PESQUISA NA INTERNET SOLICITADA, MAS FALHOU. Erro técnico: " + error.message +
              ". Não use sua memória como informação atual, não invente resultados ou links. Informe que a ferramenta de pesquisa falhou."
          });
        }
      }

      const response = await fetch(`${OLLAMA_URL}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: selectedModel,
          messages,
          stream: true,
          options: { num_ctx: 4096 },
          keep_alive: "10m"
        }),
        signal: AbortSignal.any([chatController.signal, AbortSignal.timeout(180000)])
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        return sendJSON(res, response.status, {
          error: data.error || "Erro no Ollama."
        });
      }

      // Encaminha cada pedaço do Ollama imediatamente ao navegador.
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no"
      });

      if (searchResults !== null) {
        res.write(JSON.stringify({
          search: {
            performed: true,
            count: searchResults.length,
            failed: searchResults.length === 0
          }
        }) + "\n");
      }

      for await (const chunk of response.body) {
        if (res.destroyed || chatController.signal.aborted) break;
        if (!res.write(chunk)) {
          await new Promise(resolve => res.once("drain", resolve));
        }
      }

      if (!res.destroyed && !res.writableEnded) res.end();
    } catch (error) {
      if (res.destroyed || res.writableEnded) return;
      sendJSON(res, error.name === "TimeoutError" ? 504 : 500, {
        error: error.name === "TimeoutError"
          ? "O Ollama demorou mais de 3 minutos. Confira se o modelo está instalado e se há memória RAM disponível."
          : error.message || "Não foi possível conectar ao Ollama."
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
