# Inglês para a Irlanda — versão 2.0

Plataforma interativa de inglês prático para brasileiros, com currículo Elementary A1–A2 organizado em oito semanas.

## Evolução V2

- Preserva a sequência original de oito semanas e 56 aulas diárias.
- Amplia as simulações para dois cenários semanais com três turnos por cenário.
- Versiona o progresso em schema V2 e migra dados salvos no formato anterior sem descartar semanas, checklists, variações, quizzes, flashcards ou testes.
- Adiciona registro de sessões de estudo e métricas de tempo.
- Permite selecionar a duração do dever de casa (10, 15, 30 ou 60 minutos).
- Mantém autenticação e sincronização de progresso com Supabase.
- Executa validação do currículo, dos assets e testes de regressão antes da publicação.

## Estrutura principal

- public/index.html: entrada da aplicação publicada.
- public/app.js: controlador da interface, autenticação e interações.
- public/core.js: regras de progresso, migração, persistência e métricas.
- public/weeks.js: fonte de dados das oito semanas.
- public/styles.css: interface responsiva.
- public/supabase-config.js: configuração publicável do Supabase.
- scripts/validate-project.js: validação do currículo e caminhos estáticos.
- tests/: testes automatizados de regressão.

## Desenvolvimento

Requer Node.js 22 ou superior.

    npm run validate
    npm test

## Publicação

O workflow .github/workflows/deploy-pages.yml valida o projeto, monta o site a partir de public/ e envia o artefato oficial do GitHub Pages. A publicação só ocorre na branch main; Pull Requests executam validação e build sem publicar.

## Supabase

A autenticação e a sincronização utilizam Supabase. A configuração pública fica em public/supabase-config.js. Uma chave publishable/anon pode estar no frontend quando as políticas RLS estiverem corretas. Nunca inclua uma chave secret ou service_role no frontend.

## Estado de homologação da V2

O indicador exibido no painel mede o tempo registrado pelo cronômetro de dever de casa (não estima o tempo gasto fora dele). O workflow de Pull Request faz checkout explícito do SHA da branch de origem para evitar depender de uma referência temporária de merge.


## Corrigir sincronização do progresso entre dispositivos

Se o status mostrar falha na nuvem, execute o script `supabase/learning-progress.sql` no SQL Editor do projeto Supabase. Ele cria a tabela `learning_progress`, ativa RLS e limita leitura/gravação ao próprio usuário autenticado. Não concede acesso anônimo nem exclusão de progresso.
