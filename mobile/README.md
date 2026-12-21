# Lentik Mobile — Android-приложение

React Native (Expo) прототип семейного мессенджера **Lentik** для Android 13+.

## Дизайн

- Тёплые цвета: бежевый фон `#FFF8F0`, акцент — терракот `#b07d52` (единый с веб-приложением)
- Шрифт: минимум 18px во всех элементах
- Touch-targets: кнопки не менее 56dp
- Иконки везде с подписями
- Целевая аудитория: пожилые пользователи

---

## Структура

```
src/
├── api/            # HTTP-клиент + методы API
│   ├── client.js   # axios с Bearer-токеном
│   ├── auth.js     # Вход, регистрация
│   ├── chats.js    # Чаты, сообщения
│   ├── families.js # Семьи
│   ├── gallery.js  # Галерея
│   └── me.js       # Текущий пользователь
├── context/
│   ├── AuthContext.js   # Авторизация + хранение токена
│   └── FamilyContext.js # Выбранная семья
├── navigation/
│   └── RootNavigator.js # Роутинг: Auth / FamilySelect / Tabs
├── screens/
│   ├── LoginScreen.js
│   ├── RegisterScreen.js
│   ├── FamilySelectScreen.js
│   ├── ChatsListScreen.js
│   ├── ChatScreen.js       # WebSocket + отправка сообщений
│   ├── GalleryScreen.js    # Фото-сетка + загрузка
│   └── ProfileScreen.js
└── components/
    ├── PinKeypad.js    # Цифровая клавиатура для PIN
    ├── MessageBubble.js
    └── ChatListItem.js
```

---

## Предварительные требования

| Инструмент | Версия |
|-----------|--------|
| Node.js   | 18+    |
| npm / yarn | любая |
| Expo CLI  | последняя |
| EAS CLI   | для сборки APK |
| Android Studio | для эмулятора |

```bash
# Установить глобально
npm install -g expo-cli eas-cli
```

---

## Шаг 1 — Настройка URL сервера

Адрес API задаётся через `EXPO_PUBLIC_API_BASE_URL` в окружении сборки и запуска Metro. По умолчанию `src/config.ts` использует `https://lentik.onrender.com` для релизной сборки и `http://192.168.1.100:8000` в режиме разработки.

Для локального API укажите частный IPv4-адрес компьютера в той же сети Wi-Fi до генерации Android-проекта.

```bash
export EXPO_PUBLIC_API_BASE_URL=http://192.168.1.100:8000
```

При смене HTTP-адреса пересоберите приложение. Плагин `app.config.js` добавляет разрешение HTTP для указанного адреса в Android-проект при prebuild. Для публичного сервера используйте HTTPS.

---

## Шаг 2 — Установка зависимостей

Из корня репозитория выполните

```bash
cd mobile
npm ci
```

---

## Шаг 3 — Добавить иконки приложения (опционально)

Положите в папку `assets/`:
- `icon.png` — 1024×1024 (иконка приложения)
- `splash.png` — 1284×2778 (заставка при запуске)
- `adaptive-icon.png` — 1024×1024 (Android adaptive icon)

Если иконок нет — приложение запустится с пустой иконкой.

---

## Шаг 4 — Запуск на реальном устройстве или эмуляторе

### Способ А: Expo Go (быстрый старт)

1. Установите [Expo Go](https://expo.dev/go) на Android-устройство
2. Запустите dev-сервер:
   ```bash
   npm start
   ```
3. Сканируйте QR-код в Expo Go

> **Ограничение:** Expo Go не поддерживает всё — используйте способ Б для полноценного теста.

### Способ Б: Development Build (рекомендуется)

```bash
# Создать development build для Android
npx expo run:android
```

Требует Android Studio с настроенным эмулятором или подключённым устройством.

---

## Шаг 5 — Сборка APK для установки

### Облачная сборка через EAS (рекомендуется)

Проект привязан к EAS через `extra.eas.projectId` в `app.json`. Профили уже описаны в [eas.json](eas.json). Войдите через `eas login` и выберите команду в каталоге `mobile/`.

| Профиль | Назначение | Команда |
|---|---|---|
| development | Клиент для разработки с Metro | `eas build --platform android --profile development` |
| preview | APK для внутреннего тестирования | `npm run build:android:preview` |
| production | Релизная сборка | `npm run build:android:release` |

### Локальная сборка (требует Android SDK)

```bash
# Сгенерировать android/ папку
npx expo prebuild --platform android

# Собрать debug APK
cd android && ./gradlew assembleDebug

# APK будет здесь:
# android/app/build/outputs/apk/debug/app-debug.apk
```

---

## Установка APK на телефон

1. Включите «Установку из неизвестных источников» в настройках Android
2. Скопируйте APK на телефон (USB, облако, email)
3. Откройте файловый менеджер и нажмите на APK
4. Подтвердите установку

---

## Требования к серверу

Приложение подключается к **Lentik FastAPI backend** по REST API и WebSocket:

| Метод | Путь | Назначение |
|-------|------|-----------|
| POST | `/auth/pin` | Вход |
| POST | `/auth/register` | Регистрация |
| GET  | `/me` | Данные пользователя |
| GET  | `/me/families` | Список семей |
| GET  | `/families/:id` | Детали семьи |
| GET  | `/families/:id/chats` | Список чатов |
| GET  | `.../chats/:id/messages` | Сообщения |
| POST | `.../chats/:id/messages` | Отправить сообщение |
| WS   | `.../chats/:id/ws?token=` | Real-time чат |
| GET  | `/families/:id/gallery` | Галерея |
| POST | `/families/:id/gallery` | Загрузить фото |

---

## Технологии

- **Expo SDK 51** — мобильная платформа
- **React Native 0.74** — UI фреймворк
- **React Navigation v6** — навигация
- **Axios** — HTTP запросы
- **expo-secure-store** — безопасное хранение токена
- **expo-image-picker** — выбор фото из галереи

---

## Разработка

```bash
# Запуск с очисткой кеша
npx expo start --clear

# Запуск только на Android
npx expo start --android

# Логи
npx expo start --verbose
```

---

## Поддерживаемые версии Android

- Минимум: **Android 13** (SDK 33)
- Цель: **Android 14** (SDK 34)

---

## Безопасность зависимостей (`npm audit`)

`npm audit` показывает ~26 advisories (Expo SDK 51). **Все они — в dev/build-инструментарии**
(`@expo/cli`, `@expo/metro-config`, `@expo/prebuild-config`, `@react-native-community/cli-*`,
`tar`, `xcode`, `@xmldom/xmldom`, `cacache`, `send` и т.п.). Эти пакеты выполняются **на машине
разработчика** во время `expo start` / `eas build` и **не попадают в собранный APK/IPA** —
рантайм-экспозиция опубликованного приложения по ним близка к нулю.

Безопасный `npm audit fix` (без `--force`) их **не закрывает**: все фиксы тянут мажорный апгрейд
`expo@~56` (SDK 51 → 56) или `react-native@0.86`, т.е. несколько ломающих мажоров (RN 0.74→0.81+,
React 18→19, native-модули). `npm audit fix --force` запускать **нельзя** — он сломает сборку.

**Решение (осознанно принято):** оставляем на SDK 51; апгрейд Expo SDK планируется отдельной
задачей при активной разработке, **инкрементально** (51→52→53→…) с тестированием на устройстве/
эмуляторе после каждого шага:

```bash
npx expo install expo@^52   # поднять на следующую SDK
npx expo install --fix      # выровнять expo-* и RN под неё
npx tsc --noEmit            # проверить типы
# затем прогон на устройстве/эмуляторе
```

> Рантайм-безопасность мобильного клиента обеспечена иначе: JWT хранится в `expo-secure-store`
> (Keychain/Keystore, не в доступном из JS хранилище), а трафик идёт по HTTPS к API.

## Push-уведомления на устройстве

Приложение связано с проектом EAS `@remodiks-team/lentik` через `extra.eas.projectId` в `app.json`. Для Android зарегистрируйте `com.lentik.app` в Firebase и настройте ключ FCM v1 в EAS. Для облачной сборки задайте файловую переменную EAS `GOOGLE_SERVICES_JSON` с клиентской конфигурацией Firebase. Локально положите файл в `mobile/google-services.json` или передайте путь к нему через ту же переменную. Без файла можно собрать приложение, но доставка через FCM не будет настроена. Для iOS нужны учётные данные APNs.

Из `mobile/` запустите `npx eas-cli@latest build --platform android --profile development`. Установите APK на физическое устройство, запустите Metro через `npx expo start --dev-client`, войдите в Лентик и разрешите уведомления.

Проверьте доставку сообщением из другого аккаунта и сработавшим напоминанием. Уведомления содержат краткую подпись, а содержимое загружается после открытия приложения. [Настройка Expo Push](https://docs.expo.dev/push-notifications/push-notifications-setup/)

### Восстановление экрана на Android

В Expo SDK 51 при восстановлении Activity старый Intent из `onCreate` может попасть в очередь раньше нового нажатия из `onNewIntent`. Патч `patches/expo-notifications+0.28.19.patch` оставляет в очереди до подключения слушателя только последний ответ. Он применяется при `npm ci` через `postinstall`. После изменения патча нужно пересобрать APK.

При обновлении Expo проверьте, нужен ли ещё патч. Запустите `node --test tests/android_push_queue.test.cjs` с JDK 17 и повторите проверку на устройстве.

1. Откройте напоминание из уведомления, сверните приложение кнопкой «Домой» и сохраните его карточку в недавних.
2. Выполните `adb shell am kill com.lentik.app`. Убедитесь, что `adb shell pidof com.lentik.app` ничего не выводит.
3. Заблокируйте телефон и отправьте сообщение из другого аккаунта. После доставки снова завершите фоновый процесс той же командой.
4. Разблокируйте телефон и нажмите на уведомление. Должен открыться чат с новым сообщением. Повторите в обратном порядке, из чата в напоминание.
