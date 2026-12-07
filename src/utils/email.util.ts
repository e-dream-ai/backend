import env from "shared/env";

export const getEmailPrefix = () => {
  if (env.NODE_ENV === "production") {
    return "";
  }
  if (env.NODE_ENV === "stage") {
    return "[STAGE] - ";
  }

  return "[LOCAL] - ";
};

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "\"": "&quot;",
  "'": "&#39;",
};

export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
