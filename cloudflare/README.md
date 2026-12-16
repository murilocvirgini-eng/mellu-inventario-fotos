# Migração MELLU para Cloudflare Free

Estado: adaptação preparada; publicação depende da conexão GitHub autorizada, banco D1 e chave Gemini de projeto sem faturamento. Não representa migração concluída.

- Preserva os endpoints da interface e o contrato de gravação nas duas abas de Google Sheets.
- Usa D1 para recibos, cache e fotos compactadas. Não ativa R2 nem plano Workers Paid.
- Gemini usa MELLU_GEMINI_API_KEY como segredo do Worker; configurar somente uma chave de projeto Free sem Cloud Billing. Não publicar a chave no GitHub.
- Crie o banco mellu-inventario, substitua database_id em wrangler.jsonc e aplique cloudflare/migrations/0001_objects.sql antes de publicar.
- Build: npm run build:cloudflare. Publicação: wrangler deploy.
- O Worker conserva a transcrição dos dígitos impressos pelo Gemini e a validação EAN. A decodificação de pixels/rotação que usava CPU no Netlify não roda no servidor Free; testar embalagens inclinadas antes de liberar produção.
- Fotos e recibos históricos do Netlify ainda não foram copiados. Não apagar os dados do Netlify nem limpar armazenamento dos aparelhos; filas locais pertencem ao endereço anterior.
- A expansão de linhas da planilha já foi feita. O Apps Script existente permanece o mesmo.
- Limites Free não geram cobrança automática, mas podem interromper chamadas quando esgotados. Testar três usuários concorrentes e confirmar um request_id na Página1 e no histórico antes de liberar o link.
