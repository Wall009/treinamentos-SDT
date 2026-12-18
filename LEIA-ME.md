# SESMT · AA Alternativa — 3 sistemas em 1 app

Um único app com **login único** e três módulos:

| Módulo | Endereço | Origem |
|---|---|---|
| Portal (início, usuários, backup) | `/` | novo |
| Inspeção de Extintores | `/extintores/` | AA-Extintores-EasyPanel |
| Controle de Treinamentos | `/treinamentos/` | controle-treinamentos-easypanel |
| Ocorrências SSMA | `/ocorrencias/` | ocorrencias-ssma-easypanel |

As telas de cada módulo são as mesmas de antes. No computador há uma barra de módulos no topo; no celular, uma barra fixa embaixo.

## Permissões

Cada pessoa entra com **e-mail e senha** e recebe, **por módulo**, um destes níveis:

- **Sem acesso**: o módulo some para ela e o servidor recusa qualquer pedido.
- **Ver**: consulta tudo, sem alterar nada.
- **Editar**: registra, altera, anexa e exclui naquele módulo.

**Administrador** edita tudo, cadastra pessoas, muda permissões, baixa o backup completo e importa dados.
Quem cadastra e muda permissões: portal → **Usuários e permissões**.

## Subir no EasyPanel (um único serviço)

1. Suba esta pasta inteira em um repositório do GitHub (privado), com `public/`, `seed/` e `tools/`.
2. No EasyPanel: **+ Service → App**, nome `ssma`. **Source**: GitHub, branch `main`. **Build**: Dockerfile.
3. **Environment** (veja `.env.example`):
   ```
   ADMIN_NAME=Karolinne - SESMT
   ADMIN_EMAIL=seu.email@aaalternativa.com.br
   ADMIN_PASSWORD=uma-senha-forte
   APP_SECRET=um-texto-longo-e-aleatorio
   ```
   Esses `ADMIN_*` só são usados no primeiro start, para criar o administrador.
4. **Mounts → Add Volume**: caminho **`/data`**. Sem ele, tudo some a cada atualização.
5. **Domains**: seu domínio, porta **3000**, HTTPS ligado.
6. **Deploy**, abra o domínio e entre com o e-mail e a senha do passo 3.

## Seus dados atuais

No primeiro start o app já carrega os dados que estavam nos pacotes: 36 equipamentos, 2 inspeções e 9 NCs com as 7 fotos de extintores, e 48 turmas, colaboradores e externos de treinamentos. **Ocorrências começa vazio.**

Esses dados são uma fotografia do dia em que os pacotes foram gerados. Se os sistemas antigos continuaram recebendo registros, traga o que há de mais novo (com fotos e PDFs) pelo script abaixo, que pode rodar quantas vezes precisar.

**Trazer o volume antigo, com anexos e usuários**

1. No serviço antigo, anote onde está o volume. No novo serviço, em **Mounts**, adicione o volume antigo como **somente leitura** em `/antigo-ext`, `/antigo-trein` ou `/antigo-ocor`.
2. Abra o **Console** do novo serviço e rode, conforme o sistema:
   ```
   node tools/migrar-volume.js ext   /antigo-ext
   node tools/migrar-volume.js trein /antigo-trein
   node tools/migrar-volume.js ocor  /antigo-ocor
   ```
3. Em Ocorrências, os **usuários antigos vêm com a mesma senha e o mesmo id**, então "Minhas ações" e os responsáveis continuam certos. Eles ficam só com acesso a Ocorrências; libere os outros módulos em Usuários e permissões.
4. Depois de conferir, desligue os 3 serviços antigos.

**Sem acesso ao volume antigo (só os registros, sem fotos)**: portal → **Dados e backup** → **Importar dados de um backup**. Aceita o JSON de backup dos sistemas antigos.

**Treinamentos:** os 71 PDFs não estavam no pacote antigo. Só voltam pelo script acima ou anexando de novo (use `seed/trein/anexos_para_reenviar.csv`).

## Instalar no celular

- **Android (Chrome):** menu ⋮ → **Instalar app**.
- **iPhone (Safari):** Compartilhar → **Adicionar à Tela de Início**.

Precisa de HTTPS. Um único ícone abre o portal com os três módulos.

## Backup

- Cópia automática diária do banco em `/data/backups` (guarda as 14 mais recentes).
- Portal → **Dados e backup** → backup completo (JSON). Cada módulo também tem o seu, para quem edita.
- Para copiar tudo, inclusive fotos e PDFs, copie o volume `/data`.

## Testar no computador (opcional)

```
cp .env.example .env     # edite as senhas
docker compose up -d     # abre em http://localhost:3000
```
