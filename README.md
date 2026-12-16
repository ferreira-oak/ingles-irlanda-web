# Plataforma de Inglês — Irlanda

Aplicação educacional interativa para estudo de inglês Elementary A1–A2.

## Publicação

O site é reconstruído e publicado no GitHub Pages pelo workflow
`.github/workflows/deploy-pages.yml`.

## Backend

Autenticação e sincronização de progresso utilizam Supabase.
A configuração pública fica em `supabase-config.js`.
Não inclua chaves secret ou service_role no frontend.


## Currículo pedagógico consolidado

O arquivo `public/weeks.js` reúne o conteúdo do guia interativo v2 no mesmo esquema de dados consumido por `app.js`. A sequência original foi preservada: 8 semanas, 7 aulas por semana (56 aulas no total).

Cada semana contém objetivo, moldes de fala com exemplos, vocabulário bilíngue, dica de pronúncia, aulas diárias, simulações, quizzes e teste de fim de semana. Os recursos finais incluem frases de sobrevivência, modelos de Speaking Test, revisão e aviso de que exemplos de imigração são apenas prática de idioma.

Os exercícios diários oferecem alternativas quando aplicável, correção imediata e resposta comentada. Os testes semanais incluem compreensão oral com transcrição recolhida e questões interativas. A progressão, autenticação e sincronização Supabase continuam sob responsabilidade da aplicação existente.
