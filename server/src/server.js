import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { initDatabase } from "./db/database.js";
import { seedInitialData } from "./db/seed.js";
import apiRoutes from "./routes/api.js";
import { logSystemEvent } from "./tools/telegramNotifier.js";

const currentFilePath = fileURLToPath(import.meta.url);
const currentDirPath = path.dirname(currentFilePath);
dotenv.config({ path: path.join(currentDirPath, ".env") });

export function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json());

  app.get("/health", (req, res) => {
    res.json({
      status: "ok",
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      telegramConfigured: Boolean(
        process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID,
      ),
    });
  });

  app.use("/api", apiRoutes);

  app.use((err, req, res, next) => {
    console.error("Unhandled server error:", err?.message || err);
    logSystemEvent("error", "server", "שגיאת שרת לא מטופלת", {
      path: req.originalUrl,
      error: err?.message || "Unknown error",
    });
    if (res.headersSent) {
      return next(err);
    }
    res.status(500).json({
      error: "שגיאה פנימית בשרת",
      details: err?.message || "Unknown error",
    });
  });

  return app;
}

export async function startServer() {
  await initDatabase();
  seedInitialData();

  const app = createApp();
  const port = process.env.PORT || 4000;
  return app.listen(port, () => {
    console.log(`Server running on http://localhost:${port}`);
  });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === currentFilePath
) {
  startServer().catch((error) => {
    console.error("Failed to start server:", error?.message || error);
    process.exitCode = 1;
  });
}
