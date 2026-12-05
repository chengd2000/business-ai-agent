# Bisnese AI Agent

מערכת לדוגמה לניהול סוכן שירות קולי מבוסס AI לעסק: ניהול שיחות ולידים, סינון פניות, תיאום ביקורים, וסיכום שיחות.

## יכולות מרכזיות

- דשבורד שיחות, לידים, ביקורים, טכנאים ומדדים.
- סימולטור שיחה בעברית עם Gemini וקריאות לכלי ניהול לידים ויומן.
- סיכומי שיחה אוטומטיים, עם תקציר מקומי חלופי כאשר Gemini אינו זמין.
- שליחת התראות וסיכומים דרך Telegram (אופציונלי).
- ייצוא לידים וביקורים ל-CSV.
- אחסון מקומי ב-SQLite באמצעות `sql.js`.

## מבנה הפרויקט

- `client/` — ממשק React ו-Vite.
- `server/src/server.js` — שרת Express, אתחול מסד הנתונים וטעינת הגדרות סביבה.
- `server/src/routes/api.js` — נקודות הקצה של ה-API.
- `server/src/tools/` — חיבור Gemini, ניהול לידים/יומן והתראות Telegram.
- `server/src/db/` — יצירת מסד הנתונים ונתוני הדגמה.

## דרישות

- Node.js 18 ומעלה ו-npm.
- מפתח Gemini עבור שיחות AI. Telegram אינו חובה.

## הגדרות סביבה

אין כרגע קובץ דוגמה להגדרות סביבה. קובץ ההגדרות הפעיל של השרת הוא `server/src/.env`; יש להגדיר בו את הערכים המקומיים. קובצי `.env` מוחרגים מ-Git.

- קובץ `server/src/.env` משמש את השרת וכולל `GEMINI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `PORT` ו-`VOICE_AGENT_DB_PATH`.
- אם נדרשת כתובת API שונה בדפדפן, צרו `client/.env` והגדירו בו `VITE_API_BASE` (ברירת מחדל: `http://localhost:4000/api`).
- `GEMINI_MODEL` ו-`GEMINI_FALLBACK_MODEL` מאפשרים לבחור מודל ראשי ומודל גיבוי. ברירות המחדל הן `gemini-2.5-flash` ו-`gemini-2.5-flash-lite`.
- ללא `VOICE_AGENT_DB_PATH`, השרת ייצור את `server/voice_agent.db`.

אין לשמור מפתחות, טוקנים או מזהי Telegram אמיתיים בקוד, בדוגמאות או ב-Git.

## התקנה והרצה מקומית

בחלון PowerShell ראשון, התקינו והפעילו את השרת:

```powershell
cd server
npm ci
npm run dev
```

השרת מאזין כברירת מחדל בכתובת `http://localhost:4000`; בדיקת מצב זמינה ב-`http://localhost:4000/health`.

בחלון PowerShell נוסף, הפעילו את ממשק המשתמש:

```powershell
cd client
npm ci
npm run dev
```

פתחו את כתובת Vite שמוצגת במסוף. לבניית גרסת הלקוח:

```powershell
cd client
npm run build
```

## API

השרת חושף את הנתיבים תחת `/api`:

- נתוני דשבורד: `GET /api/stats`, `GET /api/analytics`, `GET /api/system-logs`.
- לידים ושיחות: `GET /api/leads`, `PATCH /api/leads/:id`, `GET /api/calls`.
- יומן: `GET /api/appointments`, `POST /api/appointments`, `PATCH /api/appointments/:id`. זמינות, שיוך טכנאים והתנגשויות נבדקים בלוגיקת היומן בזמן קביעת ביקור או שינויו.
- שיחה והגדרות: `POST /api/chat-turn`, `POST /api/calls/finish`, `GET /api/config`, `PUT /api/config`.
- Telegram וייצוא: `POST /api/telegram/send`, `POST /api/calls/:id/send-telegram`, `GET /api/export/leads.csv`, `GET /api/export/appointments.csv`.
- בדיקת מצב השרת: `GET /health` (מחוץ לקידומת `/api`).

## בדיקות שרת

מהשורש של המאגר, הריצו:

```powershell
npm --prefix server test
```

הבדיקות משתמשות במסדי נתונים זמניים ומבודדים ומנקות אותם בסיום.

באתחול ראשון השרת יוצר מסד נתונים ומוסיף הגדרות, טכנאים ורשומות הדגמה. קובצי מסד הנתונים המקומיים מוחרגים מ-Git.
