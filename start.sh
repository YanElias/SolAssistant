
#!/bin/bash

cd "$HOME/SolAssistant" || exit 1

echo "☀️ Iniciando SolAssistant..."

# Inicia o Ollama se necessário
if ! curl -s http://localhost:11434/api/tags >/dev/null; then
    ollama serve >/dev/null 2>&1 &
    sleep 3
fi

# Carrega o modelo da Sol
ollama run sol-assistant " " >/dev/null 2>&1 &

# Verifica se o servidor já está rodando
if curl -s http://localhost:3000 >/dev/null; then
    echo "☀️ A Sol já está funcionando!"
    xdg-open http://localhost:3000
    exit 0
fi

# Inicia o servidor
cd "$HOME/SolAssistant/ui" || exit 1
node server.js
