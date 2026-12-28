# Деплой — сайт Phil Godlewski

Статический сайт на Astro. Без сервера и БД — на выходе `dist/` с HTML/CSS/JS.
Схема та же, что у saksonaudzmitry.com, но проще: **один язык, один контейнер**.

## Вариант 1. Docker (рекомендуется)

```bash
docker build --build-arg SITE_URL=https://<домен> -t philgodlewski .
docker run -d --name philgodlewski -p 8080:8080 --restart unless-stopped philgodlewski
```

Контейнер слушает `:8080` (plain HTTP). Перед ним — Cloudflare Tunnel или любой reverse-proxy с TLS.
`/healthz` отдаёт `ok` для healthcheck.

`SITE_URL` обязателен: от него зависят canonical, `og:url` и sitemap. Если домен поменялся — пересобрать образ.

## Вариант 2. Просто статика

```bash
SITE_URL=https://<домен> npm run build
```

Содержимое `dist/` выложить на любой статический хостинг (nginx, Cloudflare Pages, Vercel, Netlify).
Для nginx: `try_files $uri $uri.html $uri/index.html =404;` и отдавать `404.html` на 404.

## Перед публикацией

1. Домен **philgodlewski.link** прописан в `Caddyfile` (www → apex, /index.html → /), `public/robots.txt`, `Dockerfile` и `astro.config.mjs`. При смене домена править эти четыре места.
2. Проверить, что в `src/content/site.ts` заполнены: портрет, ссылки проектов, `contact.formEndpoint`.
3. Редиректы на уровне прокси: `http → https`, `www → apex`.
4. После деплоя: Google Search Console → добавить домен (DNS-запись в Cloudflare или `analytics.gscVerification` в `site.ts`) → отправить `/sitemap-index.xml`.
5. Проверить превью ссылки (OG) через https://www.opengraph.xyz/ или отправив ссылку в Telegram.

## Блог и автодеплой

Прод: Coolify-приложение `phil-godlewski-site` на atom-server. Push в `main` подхватывает cron-поллер (`~/autodeploy`) и запускает деплой примерно за минуту.

Проверка сборки — GitHub Actions `.github/workflows/build.yml` на каждый push в `main` и PR. Она только сигналит: деплой от неё не зависит. Если сборка сломана, поллер делает 8 попыток и ждёт следующего коммита, прод остаётся на прежней версии.

Отложенная публикация (статья с будущей `pubDate`) появляется только при следующей сборке — нужен push или ручной Redeploy в Coolify в нужный день.

301 со старых адресов статей: при сборке из `aliases` генерируется `dist/redirects.caddy`, Dockerfile переносит его в `/etc/caddy/`, Caddyfile подключает через `import`. При деплое без Docker эти редиректы нужно настроить на своём прокси.

## Форма /nontoxic/customer

В том же контейнере рядом с Caddy работает `nontoxic-api/server.mjs`: Caddy передаёт ему `POST /api/nontoxic`, он отправляет письмо через Resend. Переменные `RESEND_API_KEY` и `MAIL_FROM` задаются в Coolify — см. `nontoxic-api/README.md`. Без них страницы работают, но форма показывает посетителю ошибку и адрес почты.

## Аналитика

GA4 подключается заполнением `analytics.gaId` в `src/content/site.ts`. После этого в GA4: отметить `social_click` как ключевое событие (Admin → Events), при желании зарегистрировать custom dimensions `channel` и `placement`.

## Что не сделано

- Обработчик контакт-формы — нужен адрес endpoint от клиента.
