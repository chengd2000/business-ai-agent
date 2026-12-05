import { logSystemEvent } from "./telegramNotifier.js";

const DEFAULT_MODEL = "gemini-2.5-flash";
const DEFAULT_FALLBACK_MODEL = "gemini-2.5-flash-lite";
const MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [1000, 2500];

function isTransientError(status, data, error) {
  if (error && (error.name === "AbortError" || error.name === "TimeoutError")) {
    return true;
  }
  const errorCode = error?.cause?.code;
  if (
    [
      "ECONNRESET",
      "ETIMEDOUT",
      "EAI_AGAIN",
      "ECONNREFUSED",
      "UND_ERR_CONNECT_TIMEOUT",
      "UND_ERR_HEADERS_TIMEOUT",
      "UND_ERR_BODY_TIMEOUT",
    ].includes(errorCode)
  ) {
    return true;
  }

  const message = String(
    data?.error?.message || error?.message || "",
  ).toLowerCase();
  if (
    message.includes("quota exceeded") ||
    message.includes("daily quota") ||
    message.includes("daily limit")
  ) {
    return false;
  }
  if ([429, 500, 502, 503, 504].includes(status)) {
    return true;
  }
  return (
    message.includes("high demand") ||
    message.includes("temporarily unavailable") ||
    message.includes("overloaded") ||
    message.includes("try again") ||
    message.includes("rate limit")
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function generateWithGemini({
  apiKey = process.env.GEMINI_API_KEY,
  requestBody,
  source,
}) {
  if (!apiKey) {
    return {
      ok: false,
      errorMessage: "חסר מפתח GEMINI_API_KEY",
      missingApiKey: true,
    };
  }

  const primaryModel = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  const fallbackModel =
    process.env.GEMINI_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL;
  const models = [...new Set([primaryModel, fallbackModel])];
  let lastResult = { ok: false, errorMessage: "שירות Gemini אינו זמין" };

  for (let modelIndex = 0; modelIndex < models.length; modelIndex++) {
    const model = models[modelIndex];
    if (modelIndex > 0) {
      logSystemEvent(
        "warn",
        source,
        `מעבר למודל Gemini חלופי: ${model}`,
        { previousModel: models[modelIndex - 1] },
      );
    }

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);

      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify(requestBody),
          },
        );

        let data;
        try {
          data = await response.json();
        } catch {
          data = null;
        }
        clearTimeout(timeoutId);

        if (
          !response.ok ||
          data?.error ||
          !data ||
          !Array.isArray(data.candidates)
        ) {
          const errorMessage =
            data?.error?.message ||
            (!data
              ? "Gemini החזיר תשובה שאינה JSON תקין"
              : !Array.isArray(data.candidates)
                ? "Gemini החזיר תשובה בפורמט לא תקין"
                : `Gemini HTTP ${response.status}`);
          const retryable = isTransientError(response.status, data, null);
          lastResult = {
            ok: false,
            retryable,
            errorMessage,
            data,
            model,
          };

          if (retryable && attempt < MAX_ATTEMPTS - 1) {
            logSystemEvent(
              "warn",
              source,
              `עומס זמני מול Gemini — ניסיון חוזר ${attempt + 2}/${MAX_ATTEMPTS}`,
              { model, error: errorMessage },
            );
            await sleep(RETRY_DELAYS_MS[attempt]);
            continue;
          }
          break;
        }

        return { ok: true, data, model };
      } catch (error) {
        clearTimeout(timeoutId);
        const retryable = isTransientError(null, null, error);
        lastResult = {
          ok: false,
          retryable,
          networkError: true,
          errorMessage: error?.message || "שגיאת רשת מול Gemini",
          model,
        };

        if (retryable && attempt < MAX_ATTEMPTS - 1) {
          logSystemEvent(
            "warn",
            source,
            `השהיה או עומס מול Gemini — ניסיון חוזר ${attempt + 2}/${MAX_ATTEMPTS}`,
            { model, error: lastResult.errorMessage },
          );
          await sleep(RETRY_DELAYS_MS[attempt]);
          continue;
        }
        break;
      }
    }
  }

  return lastResult;
}
