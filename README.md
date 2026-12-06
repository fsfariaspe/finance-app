# Finance App — Web PWA + Supabase + IA (Deploy Docker + Traefik na VPS)

Sistema web multiplataforma (instalável como app no celular/PC) para controle pessoal de cartões, leitura de faturas (PDF/CSV/OFX), lançamento por texto livre (Web e Telegram opcional) e alertas de vencimento separados por responsável com cobrança pronta no WhatsApp.

## 1. Desenvolvimento Local
1. Copie `.env.example` para `.env.local` e preencha suas chaves do Supabase e do Gemini (`GEMINI_API_KEY`).
2. Rode localmente:
   ```bash
   npm install
   npm run dev
   ```
3. Acesse `http://localhost:3000`.

## 2. Banco de Dados (Supabase)
1. Crie o projeto no [supabase.com](https://supabase.com) e execute todo o conteúdo de `supabase/schema.sql` no **SQL Editor**.
2. Crie seu usuário em **Authentication → Users → Add user**.
3. Em **Authentication → Sign In / Providers → Email**, **desative** `Allow new users to sign up` para impedir novos cadastros públicos.

## 3. Deploy na VPS (Ubuntu + Docker + Traefik)

### Passo A — Conferir rede, entrypoint e certresolver do Traefik na VPS
Na VPS, rode os dois comandos abaixo para confirmar os nomes exatos usados pelo seu container `n8n-traefik-traefik-1`:

```bash
# 1. Nome da rede Docker onde o Traefik está conectado
docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' n8n-traefik-traefik-1

# 2. Entrypoint HTTPS e nome do certresolver configurados no Traefik
docker inspect -f '{{range .Config.Cmd}}{{println .}}{{end}}' n8n-traefik-traefik-1
```

### Passo B — Apontar o DNS
No seu provedor de domínio, crie um registro **Tipo A** apontando o subdomínio desejado (ex: `finance.seudominio.com.br`) para o IP público da sua VPS.

### Passo C — Clonar e subir o container na VPS
```bash
git clone https://github.com/SEU_USUARIO/finance-app.git /opt/finance-app
cd /opt/finance-app

cp .env.example .env
nano .env   # preencha chaves + APP_DOMAIN + TRAEFIK_NETWORK + TRAEFIK_ENTRYPOINT + TRAEFIK_CERTRESOLVER

docker compose up -d --build
```

Verifique se o container ficou saudável (`healthy`) e sem conflito com o n8n/Chat Center:
```bash
docker ps --filter name=finance-app
docker logs -f finance-app
```

Para atualizar o app no futuro após novos commits:
```bash
cd /opt/finance-app && git pull && docker compose up -d --build
```

## 4. Conectar o Telegram (Opcional, com dupla trava de segurança)
Com o app no ar em `https://finance.seudominio.com.br` e as variáveis `TELEGRAM_*` preenchidas no `.env` da VPS:
```bash
curl -X POST "https://api.telegram.org/botSEU_TOKEN/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://finance.seudominio.com.br/api/telegram/webhook","secret_token":"SEU_WEBHOOK_SECRET"}'
```

## Scripts úteis
- `npm test` — roda os testes unitários do motor financeiro, parsers de fatura e WhatsApp.
- `npm run typecheck` — valida tipos TypeScript.
- `npm run build` — build de produção (`standalone`).
