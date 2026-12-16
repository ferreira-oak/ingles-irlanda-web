# Plataforma de Inglês — Irlanda

Aplicação educacional interativa para estudo de inglês Elementary A1–A2.

## Publicação

O site é reconstruído e publicado no GitHub Pages pelo workflow
`.github/workflows/deploy-pages.yml`.

## Backend

Autenticação e sincronização de progresso utilizam Supabase.
A configuração pública fica em `supabase-config.js`.
Não inclua chaves secret ou service_role no frontend.
