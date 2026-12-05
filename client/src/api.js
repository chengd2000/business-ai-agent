export const API_BASE =
  import.meta.env.VITE_API_BASE || "http://localhost:4000/api";

export async function readJsonResponse(response) {
  let body;
  try {
    body = await response.text();
  } catch {
    return { error: "לא ניתן לקרוא את תשובת השרת" };
  }

  if (!body.trim()) {
    return {};
  }

  try {
    const data = JSON.parse(body);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { error: "השרת החזיר תשובה בפורמט לא תקין" };
    }
    return data;
  } catch {
    return { error: "השרת החזיר תשובה שאינה JSON תקין" };
  }
}

export async function fetchJson(url, options) {
  try {
    const response = await fetch(url, options);
    const data = await readJsonResponse(response);
    return { ok: response.ok && !data.error, data };
  } catch (error) {
    return {
      ok: false,
      data: { error: error?.message || "שגיאת תקשורת מול השרת" },
    };
  }
}
