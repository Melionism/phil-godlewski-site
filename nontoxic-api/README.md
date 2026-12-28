# nontoxic-api

Обработчик формы Pure Haven (`/nontoxic/customer`). Один файл Node без зависимостей, работает в контейнере сайта рядом с Caddy (`Dockerfile`), наружу виден только как `POST /api/nontoxic` (`Caddyfile`).

Письмо с именем, телефоном и email уходит на `appointments@philgodlewski.live` через Resend; «Ответить» пишет сразу посетителю. На сервере заявки не хранятся.

| Переменная | Назначение |
|---|---|
| `RESEND_API_KEY` | ключ Resend с правом Sending access. Секрет, только в env Coolify |
| `MAIL_FROM` | отправитель на домене, подтверждённом в Resend, например `Pure Haven form <form@philgodlewski.link>` |
| `MAIL_TO` | получатель, по умолчанию `appointments@philgodlewski.live` |

Без `RESEND_API_KEY` или `MAIL_FROM` форма отвечает 503: посетитель видит ошибку и адрес почты, заявка не считается отправленной.

Защита: скрытое поле от ботов, проверка источника запроса, 5 заявок с адреса за 10 минут и 60 всего за час.

```
node --test nontoxic-api/server.test.mjs
```

Страницы: `src/pages/nontoxic/`, вёрстка `src/layouts/Nontoxic.astro` и `src/styles/nontoxic.css`. Фон `#4AA2A6` и тонкий шрифт заданы клиентом; Raleway взят из его макета. Счётчиков на этих страницах нет, чтобы Вебвизор не записывал личные данные.
