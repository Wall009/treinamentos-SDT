# Controle de Treinamentos — AA Alternativa (SESMT)

Versão própria do sistema, para rodar no seu servidor com o EasyPanel e instalar no celular como app.

## O que tem nesta pasta

| Arquivo | Para que serve |
|---|---|
| `Dockerfile` | Receita que o EasyPanel usa para montar o app |
| `server.js` | Servidor (guarda os dados, senhas e anexos) |
| `package.json` | Identificação do app Node.js |
| `public/` | O app em si (telas, logo, ícones, instalação no celular) |
| `seed/` | Seus dados atuais: 48 turmas, ajustes de colaboradores e treinamentos externos. Entram no primeiro uso. |
| `.env.example` | Modelo das variáveis (senhas) |
| `docker-compose.yml` | Só para testar no computador (opcional) |
| `anexos_para_reenviar.csv` | Lista dos PDFs que estavam anexados, para anexar de novo |

## Subir no EasyPanel

1. **Coloque a pasta no GitHub** (repositório privado). Suba todos os arquivos desta pasta, inclusive `seed/` e `public/`.
2. No EasyPanel: **Create Project** → dentro do projeto, **+ Service → App**. Nome: `treinamentos`.
3. Aba **Source**: escolha **GitHub**, selecione o repositório e a branch `main`.
   - Sem GitHub? Use **Upload** e envie o `.zip` desta pasta.
4. Aba **Build**: escolha **Dockerfile** (caminho `Dockerfile`).
5. Aba **Environment**: cole e troque as senhas:
   ```
   ADMIN_PASSWORD=sua-senha-forte-do-sesmt
   VIEW_PASSWORD=
   SESSION_SECRET=um-texto-longo-e-aleatorio-qualquer
   ```
   - `ADMIN_PASSWORD`: senha para registrar e alterar (só o SESMT).
   - `VIEW_PASSWORD`: deixe vazio para quem tiver o link só ver. Preencha se quiser exigir senha também para ver.
6. Aba **Mounts** → **Add Volume**: Name `dados`, Mount Path **`/data`**.
   **Importante:** sem esse volume, os dados e anexos somem a cada atualização.
7. Aba **Domains**: adicione o domínio (ex.: `treinamentos.suaempresa.com.br`) com **HTTPS ligado**, porta **3000**.
8. Clique em **Deploy**. Em 1–2 minutos o sistema abre no domínio.

## Instalar no celular

- **Android (Chrome):** abra o link → menu ⋮ → **Instalar app** (ou "Adicionar à tela inicial").
- **iPhone (Safari):** abra o link → botão Compartilhar → **Adicionar à Tela de Início**.

O ícone com o logo aparece na tela e o sistema abre em tela cheia, como um app.
Precisa de HTTPS (passo 7) para a instalação funcionar.

## Uso

- Sem senha: todos veem painel, turmas, colaboradores, externos e PDI.
- **Entrar (SESMT)** no topo → digite a `ADMIN_PASSWORD` → libera cadastrar, editar, anexar e excluir. Fica logado por 30 dias naquele aparelho.
- Alterações aparecem na hora para quem está com o sistema aberto.

## Anexos (listas de presença e certificados)

Os 71 PDFs que estavam anexados no claude.ai **não vieram** neste pacote. Os registros das turmas foram
mantidos, então o nome do arquivo antigo continua aparecendo, mas ao abrir aparece "Arquivo não encontrado".
Use o `anexos_para_reenviar.csv` (abre no Excel) para saber o que anexar de novo em cada turma,
remova o item antigo e anexe o PDF novamente.

## Backup

- Logado como SESMT, acesse `https://seu-dominio/api/backup` para baixar todos os dados em um arquivo.
- No EasyPanel também dá para fazer backup do volume `/data` (pasta `db/` = dados, `uploads/` = PDFs).

## Atualizar o app depois

Troque os arquivos no GitHub e clique em **Deploy** de novo. Os dados ficam no volume `/data` e não se perdem.
Os arquivos de `seed/` só são usados na primeira vez (quando o volume está vazio).

## Testar no computador (opcional)

```
docker compose up --build
```
Abra http://localhost:3000 — senha de teste: `sesmt123`.
