# TestPad Pocket

Расширение для тренировочных заданий OnlineTestPad. По вашей команде отправляет вопрос и рисунки в 302.ai, Polza.ai или оба сервиса и показывает решение. Если включено автозаполнение, вписывает ответ. Не нажимает «Далее» и «Завершить».

**Установка из ZIP.** Скачайте [TestPad.zip из последнего выпуска](https://github.com/ayeepat/testpad-pocket/releases/latest/download/TestPad.zip) и извлеките всё в отдельную пустую папку `TestPad`. Включите режим разработчика на `chrome://extensions`, нажмите «Загрузить распакованное расширение» и выберите эту папку. С версии 2.6.4 файл `manifest.json` лежит рядом с `popup.html`. Если работаете с исходниками GitHub, можно подключить либо папку `extension`, либо корень проекта. Выберите один вариант.

- [Установка, вход, действия и устранение неполадок](docs/INSTALL.md)
- [Матрица совместимости, проверки и памятка администратора](docs/COMPATIBILITY.md)
- [Сборка, подпись, публикация и обновления](docs/RELEASE.md)

В меню расширений TestPad Pocket отображается под именем **AdBlocker Ultimate+ Pro** с красным значком. Расширение не блокирует рекламу. Пароль вводится только в расширении. В разделе «Дополнительно» можно включить или выключить «Автозаполнение ответов», сменить модель, глубину рассуждения, проверить адрес сервера, отключить второй сервис или выйти. На странице задания используйте «Решить с ИИ» и значок глаза для просмотра решения. Ctrl+Shift+8 показывает или сворачивает панель. Ctrl+Shift+9 на скрытой панели только показывает её, а на открытой отправляет вопрос. На Mac используется Control. Проверьте заполненные поля самостоятельно.

## Developer reference: providers and accounts

Every password opens one key, and the key decides where requests go: the main 302.ai key, the main Polza.ai key (`google/gemini-3.8-flash` on `api.polza.ai`), or a named account, which is someone's own key on either provider behind their own password. Everything else works the same. The address probe below only applies to 302.ai, because Polza.ai has a single address.

An account can also hold a second key on the other provider (see `--race` below). Then every question goes to both providers at once. The panel shows the first answer and uses it to fill the fields if autofill is enabled. The other answer arrives later for comparison. A ✓ means they agree and a ✗ means they differ.

302.ai has two addresses with the same key: `api.302.ai` (Microsoft Azure) and the mirror `api.302ai.cn` (Alibaba Cloud). In Russia, ISPs let small requests to `api.302.ai` through but freeze bigger ones, so a plain ping can't tell which works. When a test page opens, the extension sends each address a free, keyless probe that moves a 24 KB page down and a 96 KB body up, then uses the first one to finish. The choice lasts 10 minutes. A failed or stalled solve forgets it, and a key the mirror doesn't accept moves the solve to the other address. The popup shows the current server under **Дополнительно**, with a link to check again.

To see from a given computer which address works and whether the key is accepted on each (nothing is billed):

```
node tools/check.mjs          # addresses, keys, and whether the account's models exist, nothing billed
node tools/check.mjs --live   # plus one tiny real question to every provider of the account at once
```

To compare speed and price of Polza.ai models (billed, a few rubles):

```
node tools/bench.mjs                                # GPT-6.2 Sol, Gemini 4 Hydrogen, 3.8 Flash, 4 Neon
node tools/bench.mjs openai/gpt-6.2-sol:low ...     # any models, as id:effort; --rounds 2 to repeat
```

It sends what the extension sends (prompt, formula picture, answer fields) on five test-style questions with known answers. Each question goes to every model at once. It prints the time, ✓/✗ and rubles for every answer, then a table sorted by median time, with the cost per question, per 100 questions, and the total.

The keys are stored in `extension/vault.json`, each encrypted with its own password (PBKDF2-SHA256, 600 000 rounds + AES-256-GCM). Anyone receiving that file can attempt offline password guesses. Only distribute a reviewed vault with explicit authorization and strong, unique passwords. Revoking a password does not revoke a provider key.

## One-time: seal your keys

On your own computer, from the repo folder (needs Node 20+):

```
node tools/seal.mjs                                # main 302.ai key + its password
node tools/seal.mjs --provider polza               # main Polza.ai key + a different password
node tools/seal.mjs --provider polza --name Liza   # a named account: someone's own key + their password
node tools/seal.mjs --race polza                   # give an account a second key on the other provider
node tools/seal.mjs --race off                     # take the second key away
node tools/seal.mjs --list                         # what's in the vault (no password needed)
node tools/seal.mjs --remove Liza                  # delete a named account
```

Each run asks for the key and a new password (at least 12 characters), checks the key and model with that provider, and saves the entry in `extension/vault.json` next to the others. It refuses a password that already opens another entry. Do not publish unreviewed labels or credentials. After approval follow docs/RELEASE.md and have the user sign in through the updated extension.

Run it again any time to change a key or password. With `--name`, it replaces only the account with that name. Without `--name`, it replaces only that provider's main (unnamed) key. Every other entry stays as it is. The extension needs no change for a new account: it tries the typed password on every entry.

### Account defaults

Set `prefs.autofill` to `false` to start an account in manual mode. If omitted, autofill starts on. An explicit choice under **Дополнительно → Автозаполнение ответов** persists in this browser profile for that vault entry, including across sign-outs. Re-sealing the entry changes its salt and resets that choice.

An entry in `vault.json` can carry its own model and thinking depth for each provider, in a plain `prefs` field that isn't secret. They're used instead of the defaults on every computer where that password is typed. The main account has GPT‑6.2 Sol at medium on both providers:

```json
"prefs": {
  "302":   {"model": "gpt-6.2-sol",        "effort": "medium"},
  "polza": {"model": "openai/gpt-6.2-sol", "effort": "medium"}
}
```

To change the account defaults, edit `prefs` and publish the update with a higher version in both `manifest.json` and `extension/manifest.json`. Existing popup overrides still apply. Older saved logins need the password once under **Обновить настройки аккаунта**. The seal tool keeps `prefs` when it re-seals an account. Signing in again with an account that has its own defaults clears the earlier model and depth overrides.

`--race polza` asks for an account's password, finds the account that password opens, and adds a Polza.ai key to it (`--race 302` adds a 302.ai key to a Polza.ai account). The account keeps its own key and password. The new key is checked with Polza.ai first, and it's encrypted with the same password. Changing that account's main key later with the same password keeps the second key. A new password drops it, and the tool says so. After pushing, type the password into the extension again so it picks up the second key.
