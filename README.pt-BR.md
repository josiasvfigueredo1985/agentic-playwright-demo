# Agentic Playwright Demo

[English](./README.md) · **Português (BR)**

Testes Playwright agênticos guiados por especificação: o QA é dono do
cenário Gherkin e do comportamento esperado, um agente explora a
aplicação real e implementa o teste, e guardrails garantem que o
resultado seja revisado antes de chegar na `main`. É um projeto
pessoal de aprendizado e portfólio, compartilhado para leitura e
referência; veja a [licença](./LICENSE).

Não é chat-e-cola: o cenário é a fonte da verdade, o agente trabalha
numa branch isolada sob instruções versionadas (skills em
`.github/skills/`), uma verificação independente roda os testes de
novo, um checker no CI bloqueia enfraquecimento de assertions, e um
humano revisa e faz o merge. O fluxo completo está em
[docs/workflow.md](./docs/workflow.md) (em inglês, como o restante da
documentação detalhada).

## Quem faz o quê

| Ator | Responsabilidade |
| --- | --- |
| **QA** | Decide o que testar e o que validar. Escreve os cenários, revisa o PR, faz o merge, assina exceções. |
| **Launcher** (`npm run agentic-pw`) | Coordena a execução: recusa working tree suja, cria uma branch `agent/*`, chama o agente selecionado, roda os testes de novo de forma independente, commita só os paths permitidos. Abrir o PR é opt-in (`--pr`). |
| **Agente** (selecionado uma vez no `agentic.config.json`; GitHub Copilot CLI é o padrão, Claude Code suportado) | Explora a aplicação, implementa ou atualiza testes e page/component objects. Não inventa intenção, não altera cenários. |
| **Skills** (`.github/skills/`) | Instruções e padrões de código versionados que o agente lê do repositório. |
| **Checker** (workflow Guardrails) | Script determinístico no CI que reprova o PR quando assertions são removidas/enfraquecidas, skips são adicionados ou a sincronia cenário↔teste quebra. |
| **Label** (`assertion-change-approved`) | A exceção assinada pelo QA: transforma uma violação do checker em warning visível quando a mudança é intencional. |

## Alvos de teste

- **Automation Test Store (local app)** (`apps/automation-test-store-local/`, padrão): uma lojinha determinística
  dentro deste repositório, 5 cenários (SH-01…SH-05). `npm test` roda
  só esse projeto; o Playwright sobe a fixture local automaticamente via
  `webServer`, sem site ao vivo e sem Docker.
- **Automation Test Store (live app)** (opt-in, site ao vivo): prova a abordagem
  numa aplicação que não controlamos. Roda à noite e sob demanda, não
  como gate de PR, pra instabilidade de terceiro não virar flake
  deste repositório.

A fixture local atualmente tem produtos e fluxos diferentes do site ao
vivo; os nomes não implicam paridade de cenários ou comportamento.

## Quickstart

Pré-requisitos: Node 24 (veja `.nvmrc`; `>=22` também funciona) e, pros
comandos do agente, o GitHub Copilot CLI ou o Claude Code CLI instalado
e autenticado. Configure seu agente uma vez no `agentic.config.json` na
raiz do repo (`{ "agent": "copilot" }` ou `{ "agent": "claude" }`) e o
comando do dia a dia continua o mesmo; `--agent <nome>` fica como
override pontual. Precedência: flag > arquivo de config > padrão
(`copilot`).

```bash
npm install
npx playwright install chromium

npm test                # gate padrão: Automation Test Store (local app), sobe automaticamente
npm run test:local       # executa explicitamente a suite local
npm run test:live       # opt-in: Automation Test Store ao vivo
```

Pra rodar o app local você mesmo em vez de deixar o Playwright subir — um
app local já rodando é reutilizado:

```bash
npm run store:local           # standalone, http://localhost:3000
# ou: docker compose up -d --wait   (depois: docker compose down)
```

Se a porta 3000 estiver ocupada:
`AUTOMATION_TEST_STORE_LOCAL_URL=http://localhost:3001 npm test` (o Playwright sobe o app local
nessa porta; com Compose, mantenha o `AUTOMATION_TEST_STORE_LOCAL_PORT` em sincronia). Pra
ver o relatório HTML:
`npx playwright show-report .playwright-results/report`.

Comandos de contribuidor:

```bash
npm run test:local-app   # testes unitários da fixture local
npm run test:launcher    # testes unitários do launcher
npm run test:assertions  # testes unitários do checker
npm run check:assertions # checker desta branch contra a main, como num PR
```

## Criar ou atualizar um teste

1. Teste manualmente primeiro; confirme o comportamento e os valores
   esperados exatos.
2. Escreva ou edite o cenário em `src/business/features/<sut>/` com um
   ID único, por exemplo `[SH-06]`. O cenário é a fonte da verdade; o
   agente nunca edita ele.
3. Commite ou guarde seu trabalho (o launcher recusa working tree
   suja, pra suas mudanças não se misturarem com as do agente).
4. Rode o launcher:

   ```bash
   npm run agentic-pw -- --sut automation-test-store-local                # agente do agentic.config.json
   npm run agentic-pw -- --agent claude --sut automation-test-store-local # override pontual
   ```

   O agente explora a aplicação, cria ou atualiza page objects e a
   spec, e roda os testes. O launcher roda tudo de novo de forma
   independente e commita só os paths permitidos numa branch
   `agent/*`.
5. Abra o PR (o launcher imprime o comando; `--pr` executa), preencha
   as seções de mudança do agente e contabilidade de assertions do
   template, revise e faça o merge manualmente. Não há auto-merge.

Atualizar funciona do mesmo jeito: mude o cenário, rode o launcher, e
só o que divergiu é atualizado. Quando um teste falha, o fluxo de
manutenção (o healer) diagnostica com evidência e corrige o teste só
quando o defeito está no teste; defeito da aplicação é preservado e
reportado, nunca maquiado. Detalhes:
[docs/workflow.md](./docs/workflow.md).

## Guardrails

- **Launcher na entrada:** nunca roda o agente na `main`, recusa
  working tree suja ou HEAD detached, commita só `tests/`,
  `src/business/pages/`, `src/business/features/` e
  `playwright.config.ts`. Ele roda o Copilot com
  `--allow-all-tools`: isolamento de branch é guardrail de gestão de
  mudança, não sandbox — rode só em código confiável, em ambiente
  isolado e com credenciais mínimas.
- **Skill durante a geração:** intenção nunca é substituída. Um
  produto que o cenário espera e a aplicação não mostra é uma falha
  pra reportar, não motivo pra testar outra coisa. Padrões de código:
  métodos atômicos de page object, assertions visíveis na spec,
  locators semânticos, nada de `.locator()` CSS/XPath, ações só pelos
  métodos do `BaseComponent`.
- **Checker no PR:** o workflow Guardrails roda
  `src/framework/scripts/check-assertions.cjs` em todo PR. Assertion
  removida ou enfraquecida, skip/fixme/fail adicionado, timeout
  inflado, ação crua no locator e sincronia cenário↔teste quebrada
  reprovam o PR. Referência:
  [docs/assertion-checker.md](./docs/assertion-checker.md).
- **Label como exceção assinada:** `assertion-change-approved`
  transforma a violação em warning visível quando a mudança é
  intencional e verificada. Ela nunca passa por cima de checker
  quebrado ou teste falhando.

O comportamento de rede também faz parte dos guardrails: ações
aguardam, assertions validam — antes de agir, os recursos pendentes da
aplicação (casados pela `baseURL` do projeto) são aguardados; depois
de agir, as APIs que a ação disparou são aguardadas; erros de
backend/UI falham rápido com evidência. Por padrão o endpoint REST do
Automation Test Store é monitorado e o monitoramento GraphQL fica
desligado (`src/framework/utils/network-config.ts`). Detalhes:
[docs/network-synchronization.md](./docs/network-synchronization.md).

## CI

- **Workflow Automation Test Store (local app)** (push, PR, manual): projeto local em dois
  shards, mais testes unitários do launcher e do app local. Um retry no
  CI, pra falha flaky gerar trace; localmente retries são 0 — fail
  fast. Execuções na `main` publicam o relatório no GitHub Pages; PR
  e branch não publicam.
- **Workflow Guardrails** (PR): testes unitários do checker, depois o
  checker de assertions contra a branch base, rodando de novo quando
  a label é aplicada ou removida.
- **Workflow Automation Test Store (live app)** (noturno 06:00 UTC, manual): o projeto
  Automation Test Store ao vivo.

Nenhum workflow chama o Copilot nem precisa de token do Copilot.

Os workflows renomeados alteram os nomes dos checks e publicam em novos
paths no Pages: `automation-test-store-local/` e `automation-test-store-live/`.
Atualize a proteção de branch e os favoritos; os paths antigos não redirecionam.

## Estrutura do projeto

```
src/business/features/<sut>/   Cenários Gherkin (fonte da verdade)
src/business/pages/<sut>/      Page/component objects
src/framework/components/      BaseComponent (ações guardadas)
src/framework/fixtures/        Fixtures compartilhadas do Playwright
src/framework/utils/           Guards de rede, recursos e UI
src/framework/scripts/         Launcher e checker (+ testes unitários)
apps/automation-test-store-local/   Fixture local (alvo padrão)
tests/automation-test-store-local/  Testes locais (projeto padrão)
tests/automation-test-store-live/   Testes do site ao vivo (opt-in)
docs/                          Docs de workflow, checker e rede
.github/skills/                Skills do agente
.github/workflows/             Local, live, Playwright reutilizável, Guardrails
docker-compose.yml             App local standalone via Docker
```

## Licença

Proprietária, apenas para leitura e referência. Veja
[LICENSE](./LICENSE) para os termos completos.
