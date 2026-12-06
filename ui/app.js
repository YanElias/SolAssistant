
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
    const item = document.createElement("div");
    item.className = "history-item" + (chat.id === currentChatId ? " active" : "");
    item.textContent = chat.title;

    item.addEventListener("click", () => {
      currentChatId = chat.id;
      render();
      $("#sidebar").classList.remove("open");
    });

    historyElement.appendChild(item);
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
        : message.content
    );
  });

  scrollToBottom();
}

function render() {
  renderHistory();
  renderMessages();
}

function addMessage(role, content) {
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
  text.textContent = content;

  contentWrapper.append(name, text);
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
  text.textContent = "Sol está pensando...";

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

  if (!text || waiting) return;

  if (!currentChatId) createChat();

  const chat = getCurrentChat();

  chat.messages.push({ role: "user", content: text });

  if (chat.messages.length === 1) {
    chat.title = text.length > 27 ? text.slice(0, 27) + "..." : text;
  }

  saveChats();
  render();
  input.value = "";
  input.style.height = "auto";

  waiting = true;
  sendButton.disabled = true;
  showTyping();

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: chat.messages
      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Erro ao conversar com a Sol.");
    }

    const answer = data.message?.content;

    if (!answer) {
      throw new Error("A Sol não retornou uma resposta.");
    }

    // A proteção é aplicada ANTES de salvar e mostrar.
    const finalAnswer = ensureSun(answer);

    chat.messages.push({
      role: "assistant",
      content: finalAnswer
    });

    saveChats();
  } catch (error) {
    chat.messages.push({
      role: "assistant",
      content: "Não consegui conversar com o Ollama. Verifique se ele está funcionando e tente novamente. Erro: " + error.message
    });

    const last = chat.messages[chat.messages.length - 1];
    last.content = ensureSun(last.content);
    saveChats();
  } finally {
    waiting = false;
    sendButton.disabled = false;
    render();
    input.focus();
  }
}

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
