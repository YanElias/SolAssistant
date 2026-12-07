
const $ = (selector) => document.querySelector(selector);

const historyElement = $("#history");
const messagesElement = $("#messages");
const welcome = $("#welcome");
const input = $("#messageInput");
const sendButton = $("#sendButton");
const modelStatus = $("#modelStatus");

let chats = JSON.parse(localStorage.getItem("sol-ai-chats") || "[]");
let currentChatId = null;
let waiting = false;
let pendingImages = [];
let activeChatController = null;
const cancelButton = $("#cancelButton");

function saveChats() {
  localStorage.setItem("sol-ai-chats", JSON.stringify(chats));
}

// Garante que toda resposta da Sol termine com ☀️

function ensureSun(text) {
  const clean = String(text || "")
    .trim()
    .replace(/[☀️☀🌞🌟]/gu, "")
    .trim();

  return clean + "☀️";
}


function createChat() {
  const chat = {
    id: Date.now().toString(),
    title: "Nova conversa",
    messages: []
  };

  chats.unshift(chat);
  currentChatId = chat.id;
  saveChats();
  render();
  input.focus();
}

function getCurrentChat() {
  return chats.find(chat => chat.id === currentChatId);
}

function renderHistory() {
  historyElement.innerHTML = "";

  chats.forEach(chat => {
    const row = document.createElement("div");
    row.className = "history-row" + (chat.id === currentChatId ? " active" : "");

    const item = document.createElement("button");
    item.type = "button";
    item.className = "history-item";
    item.textContent = chat.title || "Nova conversa";
    item.title = chat.title || "Nova conversa";
    item.addEventListener("click", () => {
      currentChatId = chat.id;
      render();
      $("#sidebar").classList.remove("open");
    });

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "delete-chat";
    remove.textContent = "×";
    remove.title = "Excluir conversa";
    remove.setAttribute("aria-label", "Excluir conversa: " + (chat.title || "Nova conversa"));
    remove.addEventListener("click", event => {
      event.stopPropagation();
      const label = chat.title || "Nova conversa";
      if (!confirm('Excluir a conversa "' + label + '"? Essa ação não pode ser desfeita.')) return;

      if (chat.id === currentChatId && waiting) {
        activeChatController?.abort();
      }

      chats = chats.filter(entry => entry.id !== chat.id);
      if (currentChatId === chat.id) {
        currentChatId = chats[0]?.id || null;
      }
      saveChats();
      render();
    });

    row.append(item, remove);
    historyElement.appendChild(row);
  });
}

function renderMessages() {
  messagesElement.innerHTML = "";

  const chat = getCurrentChat();

  if (!chat || chat.messages.length === 0) {
    welcome.style.display = "block";
    return;
  }

  welcome.style.display = "none";

  chat.messages.forEach(message => {
    addMessage(
      message.role,
      message.role === "assistant"
        ? ensureSun(message.content)
        : message.content,
      message.images || []
    );
  });

  scrollToBottom();
}

function render() {
  renderHistory();
  renderMessages();
}


function renderInline(parent, source) {
  const pattern = /(\`[^\`]+\`|\*\*[^*]+\*\*|\*[^*]+\*|~~[^~]+~~|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
  let last = 0;
  for (const match of source.matchAll(pattern)) {
    if (match.index > last) parent.appendChild(document.createTextNode(source.slice(last, match.index)));
    const token = match[0];
    let node;
    if (token.startsWith("\`")) {
      node = document.createElement("code");
      node.textContent = token.slice(1, -1);
    } else if (token.startsWith("**")) {
      node = document.createElement("strong");
      node.textContent = token.slice(2, -2);
    } else if (token.startsWith("~~")) {
      node = document.createElement("del");
      node.textContent = token.slice(2, -2);
    } else if (token.startsWith("*")) {
      node = document.createElement("em");
      node.textContent = token.slice(1, -1);
    } else {
      const parts = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      node = document.createElement("a");
      node.textContent = parts[1];
      node.href = parts[2];
      node.target = "_blank";
      node.rel = "noopener noreferrer";
    }
    parent.appendChild(node);
    last = match.index + token.length;
  }
  if (last < source.length) parent.appendChild(document.createTextNode(source.slice(last)));
}

function renderMarkdown(container, markdown) {
  container.innerHTML = "";
  const lines = String(markdown || "").replace(/\r/g, "").split("\n");
  let paragraph = [];
  let list = null;
  let codeLines = null;
  let codeLanguage = "";

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const p = document.createElement("p");
    renderInline(p, paragraph.join(" "));
    container.appendChild(p);
    paragraph = [];
  };

  const closeList = () => {
    if (list) {
      container.appendChild(list);
      list = null;
    }
  };

  const flushCode = () => {
    const shell = document.createElement("div");
    shell.className = "code-block";
    const toolbar = document.createElement("div");
    toolbar.className = "code-toolbar";
    const language = document.createElement("span");
    language.className = "code-language";
    language.textContent = codeLanguage || "código";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "copy-code";
    copy.textContent = "Copiar código";
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = codeLines.join("\n");
    if (codeLanguage) code.className = "language-" + codeLanguage.replace(/[^a-z0-9_-]/gi, "");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code.textContent);
        copy.textContent = "Copiado!";
        setTimeout(() => copy.textContent = "Copiar código", 1400);
      } catch {
        copy.textContent = "Não foi possível copiar";
      }
    });
    toolbar.append(language, copy);
    pre.appendChild(code);
    shell.append(toolbar, pre);
    container.appendChild(shell);
    codeLines = null;
    codeLanguage = "";
  };

  const isTableRow = line => /^\s*\|.*\|\s*$/.test(line);
  const isTableDivider = line => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
  const makeTable = rows => {
    const table = document.createElement("table");
    const head = document.createElement("thead");
    const body = document.createElement("tbody");
    const cells = row => row.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
    const headers = cells(rows[0]);
    const headerRow = document.createElement("tr");
    headers.forEach(value => {
      const th = document.createElement("th");
      renderInline(th, value);
      headerRow.appendChild(th);
    });
    head.appendChild(headerRow);
    rows.slice(2).forEach(row => {
      const tr = document.createElement("tr");
      cells(row).forEach((value, index) => {
        const td = document.createElement("td");
        renderInline(td, value);
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });
    table.append(head, body);
    container.appendChild(table);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\`\`\`(.*)$/);

    if (fence) {
      flushParagraph();
      closeList();
      if (codeLines) flushCode();
      else {
        codeLines = [];
        codeLanguage = fence[1].trim().split(/\s+/)[0] || "";
      }
      continue;
    }

    if (codeLines) {
      codeLines.push(line);
      continue;
    }

    if (isTableRow(line) && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
      flushParagraph();
      closeList();
      const rows = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && isTableRow(lines[i])) rows.push(lines[i++]);
      i--;
      makeTable(rows);
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      closeList();
      continue;
    }

    if (/^\s*(---|___|\*\*\*)\s*$/.test(line)) {
      flushParagraph();
      closeList();
      container.appendChild(document.createElement("hr"));
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      closeList();
      const h = document.createElement("h" + Math.min(heading[1].length, 6));
      renderInline(h, heading[2]);
      container.appendChild(h);
      continue;
    }

    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      flushParagraph();
      closeList();
      const block = document.createElement("blockquote");
      renderInline(block, quote[1]);
      container.appendChild(block);
      continue;
    }

    const bullet = line.match(/^\s*[-*+]\s+(.+)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (bullet || numbered) {
      flushParagraph();
      const type = bullet ? "ul" : "ol";
      if (!list || list.tagName.toLowerCase() !== type) {
        closeList();
        list = document.createElement(type);
      }
      const item = document.createElement("li");
      renderInline(item, (bullet || numbered)[1]);
      list.appendChild(item);
      continue;
    }

    closeList();
    paragraph.push(line.trim());
  }

  flushParagraph();
  closeList();
  if (codeLines) flushCode();
}
function addMessage(role, content, images = []) {
  const wrapper = document.createElement("div");
  wrapper.className = "message " + role;

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = role === "assistant" ? "☀️" : "Y";

  const contentWrapper = document.createElement("div");
  contentWrapper.className = "message-content";

  const name = document.createElement("div");
  name.className = "message-name";
  name.textContent = role === "assistant" ? "Sol" : "Você";

  const text = document.createElement("div");
  text.className = "message-text";
  renderMarkdown(text, content);

  contentWrapper.append(name, text);

  if (images.length) {
    const gallery = document.createElement("div");
    gallery.className = "message-images";
    images.forEach(image => {
      const img = document.createElement("img");
      img.src = image.dataUrl;
      img.alt = image.name || "Imagem enviada";
      gallery.appendChild(img);
    });
    contentWrapper.appendChild(gallery);
  }

  if (role === "assistant") {
    addDownloadLinks(contentWrapper, content);
  }
  wrapper.append(avatar, contentWrapper);
  messagesElement.appendChild(wrapper);

  return wrapper;
}

function showTyping() {
  const typing = document.createElement("div");
  typing.className = "message";
  typing.id = "typing";

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = "☀️";

  const content = document.createElement("div");
  content.className = "message-content";

  const name = document.createElement("div");
  name.className = "message-name";
  name.textContent = "Sol";

  const text = document.createElement("div");
  text.className = "typing";
  text.textContent = "Preparando resposta...";

  content.append(name, text);
  typing.append(avatar, content);
  messagesElement.appendChild(typing);

  scrollToBottom();
}

function scrollToBottom() {
  const area = $("#chatArea");
  area.scrollTop = area.scrollHeight;
}

async function checkConnection() {
  try {
    const response = await fetch("/api/health");
    const data = await response.json();

    modelStatus.textContent = data.connected
      ? "Qwen conectado"
      : "Ollama desconectado";
  } catch {
    modelStatus.textContent = "Servidor indisponível";
  }
}

async function sendMessage(text) {
  text = text.trim();

  if ((!text && pendingImages.length === 0) || waiting) return;

  if (!currentChatId) createChat();

  const chat = getCurrentChat();

  const imagesToSend = pendingImages.slice();
  chat.messages.push({ role: "user", content: text || (imagesToSend.length ? "Analise esta imagem." : ""), images: imagesToSend });

  if (chat.messages.length === 1) {
    chat.title = text.length > 27 ? text.slice(0, 27) + "..." : text;
  }

  saveChats();
  render();
  input.value = "";
  input.style.height = "auto";

  waiting = true;
  sendButton.disabled = true;
  cancelButton.hidden = false;
  showTyping();
  activeChatController = new AbortController();
  const requestTimeout = setTimeout(() => activeChatController?.abort(), 185000);

  try {
    const response = await fetch("/api/chat", {
      signal: activeChatController.signal,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: chat.messages.map(message => ({
          role: message.role,
          content: message.content,
          ...(message.images?.length
            ? { images: message.images.map(image => image.data) }
            : {})
        }))
      })
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || "Erro ao conversar com a Sol.");
    }

    if (!response.body) {
      throw new Error("Este navegador não oferece suporte à resposta em tempo real.");
    }

    // A mensagem começa a aparecer assim que o Ollama abre o fluxo.
    $("#typing")?.remove();
    const assistantMessage = addMessage("assistant", "");
    const assistantText = assistantMessage.querySelector(".message-text");
    const assistantName = assistantMessage.querySelector(".message-name");
    const progress = document.createElement("div");
    progress.className = "response-progress";
    progress.innerHTML = '<span class="progress-dot"></span><span class="progress-label">Pensando</span>';
    assistantText.before(progress);
    let hasStartedWriting = false;
    let answer = "";
    let buffer = "";
    let pendingText = "";
    let receiving = true;
    const decoder = new TextDecoder();

    // Efeito de digitação: revela o texto gradualmente enquanto o Ollama gera.
    const typingEffect = (async () => {
      while (receiving || pendingText.length > 0) {
        if (pendingText.length > 0) {
          const amount = pendingText.length > 120 ? 5 : 2;
          const piece = pendingText.slice(0, amount);
          pendingText = pendingText.slice(amount);
          answer += piece;
          renderMarkdown(assistantText, answer);
          scrollToBottom();
          await new Promise(resolve => setTimeout(resolve, 18));
        } else {
          await new Promise(resolve => setTimeout(resolve, 10));
        }
      }
    })();

    const reader = response.body.getReader();

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.trim()) continue;
          const chunk = JSON.parse(line);
          if (chunk.error) throw new Error(chunk.error);

          if (chunk.search) {
            progress.querySelector(".progress-label").textContent =
              chunk.search.failed
                ? "Pesquisa não encontrou fontes"
                : chunk.search.count > 0
                  ? "Pesquisa concluída · " + chunk.search.count + " fontes"
                  : "Pesquisa sem resultados";
          }

          const piece = chunk.message?.content || "";
          if (piece) {
            if (!hasStartedWriting) {
              hasStartedWriting = true;
              progress.classList.add("writing");
              progress.querySelector(".progress-label").textContent = "Escrevendo resposta";
            }
            pendingText += piece;
          }
        }
      }

      buffer += decoder.decode();
      if (buffer.trim()) {
        const finalChunk = JSON.parse(buffer);
        if (finalChunk.error) throw new Error(finalChunk.error);
        pendingText += finalChunk.message?.content || "";
      }
    } finally {
      receiving = false;
    }

    await typingEffect;

    if (!answer.trim()) {
      throw new Error("A Sol não retornou uma resposta.");
    }

    // O ☀️ é acrescentado somente quando a geração termina.
    const finalAnswer = ensureSun(answer);
    progress.remove();
    assistantName.textContent = "Sol";
    renderMarkdown(assistantText, finalAnswer);
    addDownloadLinks(assistantMessage.querySelector(".message-content"), finalAnswer);

    chat.messages.push({
      role: "assistant",
      content: finalAnswer
    });

    saveChats();
  } catch (error) {
    $("#typing")?.remove();
    const partialMessage = messagesElement.querySelector(".message.assistant:last-child");
    partialMessage?.querySelector(".response-progress")?.remove();
    if (partialMessage && !chat.messages.some(message => message.role === "assistant" && partialMessage.querySelector(".message-text")?.textContent === message.content)) {
      partialMessage.remove();
    }
    const reason = error.name === "AbortError"
      ? "A operação foi cancelada ou passou de 3 minutos. Tente novamente; se enviou uma imagem, confirme se o modelo de visão está instalado com: ollama pull qwen2.5vl:3b"
      : error.message;
    chat.messages.push({
      role: "assistant",
      content: "Não consegui conversar com o Ollama. " + reason
    });

    const last = chat.messages[chat.messages.length - 1];
    last.content = ensureSun(last.content);
    saveChats();
  } finally {
    clearTimeout(requestTimeout);
    activeChatController = null;
    waiting = false;
    sendButton.disabled = false;
    cancelButton.hidden = true;
    render();
    input.focus();
  }
}

cancelButton.addEventListener("click", () => activeChatController?.abort());

$("#chatForm").addEventListener("submit", event => {
  event.preventDefault();
  sendMessage(input.value);
});

input.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    $("#chatForm").requestSubmit();
  }
});

input.addEventListener("input", () => {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 160) + "px";
});

function renderAttachmentPreview() {
  const preview = $("#attachmentPreview");
  preview.innerHTML = "";
  pendingImages.forEach((image, index) => {
    const item = document.createElement("div");
    item.className = "attachment-chip";
    const img = document.createElement("img");
    img.src = image.dataUrl;
    const label = document.createElement("span");
    label.textContent = image.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      pendingImages.splice(index, 1);
      renderAttachmentPreview();
    });
    item.append(img, label, remove);
    preview.appendChild(item);
  });
}

async function compressImage(file) {
  const source = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = source;
  });
  const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
}

$("#attachButton").addEventListener("click", () => $("#imageInput").click());
$("#imageInput").addEventListener("change", async event => {
  const files = Array.from(event.target.files || []);
  for (const file of files) {
    if (!file.type.startsWith("image/")) continue;
    if (file.size > 5 * 1024 * 1024) {
      alert(file.name + " é maior que 5 MB.");
      continue;
    }
    if (pendingImages.length >= 4) {
      alert("Você pode anexar até 4 imagens por mensagem.");
      break;
    }
    const dataUrl = await compressImage(file);
    pendingImages.push({ name: file.name, dataUrl, data: String(dataUrl).split(",")[1] });
  }
  event.target.value = "";
  renderAttachmentPreview();
});

function addDownloadLinks(container, content) {
  const blocks = [...content.matchAll(/```([^\n`]*?)\n([\s\S]*?)```/g)];
  const extensions = {
    html: "html", htm: "html", css: "css", javascript: "js", js: "js",
    typescript: "ts", ts: "ts", jsx: "jsx", tsx: "tsx", python: "py",
    py: "py", java: "java", json: "json", bash: "sh", sh: "sh",
    sql: "sql", xml: "xml", yaml: "yml", yml: "yml", markdown: "md",
    md: "md", text: "txt", txt: "txt", gdscript: "gd", gd: "gd"
  };
  const defaults = {
    html: "index.html", htm: "index.html", css: "style.css",
    javascript: "script.js", js: "script.js", typescript: "script.ts",
    ts: "script.ts", python: "main.py", py: "main.py", java: "Main.java",
    json: "data.json", bash: "script.sh", sh: "script.sh", sql: "database.sql",
    xml: "document.xml", yaml: "config.yml", yml: "config.yml",
    markdown: "README.md", md: "README.md", text: "document.txt",
    txt: "document.txt", gdscript: "main.gd", gd: "main.gd"
  };

  blocks.forEach((match, index) => {
    const header = match[1].trim();
    const code = match[2].replace(/\n$/, "");
    const language = (header.split(/\s+/)[0] || "txt").toLowerCase();
    const named = header.match(/(?:filename|file|nome)\s*=\s*["']?([^\s"'\`]+)["']?/i);
    const extension = extensions[language] || "txt";
    let filename = named?.[1] || defaults[language] || ("arquivo-" + (index + 1) + "." + extension);
    filename = filename.split(/[\\/]/).pop().replace(/[^\p{L}\p{N}._-]/gu, "_");
    if (!filename.includes(".")) filename += "." + extension;

    const button = document.createElement("button");
    button.className = "download-file";
    button.type = "button";
    button.textContent = "↓ Baixar " + filename;
    button.addEventListener("click", () => {
      const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    });
    container.appendChild(button);
  });
}

// Image Studio
const imageStudio = $("#imageStudio");
const imagePrompt = $("#imagePrompt");
const imageResult = $("#imageResult");
const generateImageButton = $("#generateImageButton");

$("#openImageStudio").addEventListener("click", () => {
  imageStudio.classList.add("open");
  imageStudio.setAttribute("aria-hidden", "false");
  imagePrompt.focus();
});
$("#closeImageStudio").addEventListener("click", closeImageStudio);
imageStudio.addEventListener("click", event => {
  if (event.target === imageStudio) closeImageStudio();
});
function closeImageStudio() {
  imageStudio.classList.remove("open");
  imageStudio.setAttribute("aria-hidden", "true");
}
generateImageButton.addEventListener("click", async () => {
  const prompt = imagePrompt.value.trim();
  if (!prompt) {
    imagePrompt.focus();
    imagePrompt.placeholder = "Escreva uma descrição antes de gerar...";
    return;
  }
  const dimensions = {
    square: [768, 768],
    landscape: [1024, 576],
    portrait: [576, 1024]
  }[$("#imageRatio").value];
  generateImageButton.disabled = true;
  generateImageButton.textContent = "Gerando...";
  imageResult.innerHTML = '<div class="image-loading"><span class="loading-orbit"></span><strong>Criando sua imagem...</strong><small>Isso pode levar alguns segundos.</small></div>';
  try {
    const params = new URLSearchParams({ prompt, width: dimensions[0], height: dimensions[1] });
    const response = await fetch("/api/generate-image?" + params.toString(), { signal: AbortSignal.timeout(100000) });
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok || !contentType.startsWith("image/")) {
      let message = "O serviço de imagens não conseguiu gerar essa imagem.";
      if (contentType.includes("application/json")) {
        const error = await response.json();
        message = error.error || message;
      }
      throw new Error(message);
    }
    const blob = await response.blob();
    const imageUrl = URL.createObjectURL(blob);
    imageResult.innerHTML = "";
    const image = document.createElement("img");
    image.src = imageUrl;
    image.alt = prompt;
    const actions = document.createElement("div");
    actions.className = "image-result-actions";
    const download = document.createElement("a");
    download.href = imageUrl;
    download.download = "sol-imagem-" + Date.now() + ".jpg";
    download.className = "download-file";
    download.textContent = "↓ Baixar imagem";
    actions.appendChild(download);
    imageResult.append(image, actions);
  } catch (error) {
    imageResult.innerHTML = "";
    const message = document.createElement("p");
    message.className = "image-error";
    message.textContent = error.name === "TimeoutError"
      ? "A geração demorou demais. Tente novamente mais tarde."
      : error.message;
    imageResult.appendChild(message);
  } finally {
    generateImageButton.disabled = false;
    generateImageButton.textContent = "✦ Gerar imagem";
  }
});

$("#newChat").addEventListener("click", createChat);

$("#clearChat").addEventListener("click", () => {
  const chat = getCurrentChat();
  if (!chat) return;

  chat.messages = [];
  chat.title = "Nova conversa";
  saveChats();
  render();
});

$("#mobileMenu").addEventListener("click", () => {
  $("#sidebar").classList.toggle("open");
});

document.querySelectorAll(".suggestion").forEach(button => {
  button.addEventListener("click", () => {
    sendMessage(button.dataset.prompt);
  });
});

if (chats.length > 0) {
  currentChatId = chats[0].id;
}

render();
checkConnection();
