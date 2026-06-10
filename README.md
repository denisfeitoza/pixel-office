# Pixel Office — Console White-Label

Mockup funcional de um console multi-tenant onde cada cliente tem o **próprio escritório virtual**
(pixel-art, renderer real do [pixel-agents](https://github.com/pixel-agents-hq/pixel-agents)) com
placa, **uniforme dos bots**, roster de agentes e **modelo de sala** personalizáveis.

100% estático (sem backend) — o estado por cliente vive no `localStorage`, que em produção seria uma
linha no Supabase isolada por RLS.

## Estrutura

- `whitelabel.html` / `whitelabel.js` — o console (abas de cliente + painel de personalização).
- `office-frame.html` / `office-frame.js` — o `<iframe>` que roda o renderer real, dirigido por config.
- `rooms.js` — catálogo de modelos de sala (sala única + plantas multi-sala), gerado pelo `rooms.gen.mjs`.
- `office/assets`, `office/fonts` — bundle do renderer + sprites + fontes.
- `vercel.json` — site estático, `/` → `whitelabel.html`.

## Rodar local

Precisa de um servidor HTTP (não funciona abrindo o arquivo direto — módulos ES + fetch + canvas
exigem `http://`):

```bash
python3 -m http.server 8000
# abra http://localhost:8000/whitelabel.html
```
