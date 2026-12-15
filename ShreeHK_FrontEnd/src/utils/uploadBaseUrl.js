import { api } from "../api/client/axiosInstance";

/**
 * Base URL for static uploads (profile images, etc.)
 */
export const getUploadBaseUrl = () => {
  const baseUrl = api?.defaults?.baseURL || import.meta.env.VITE_NODE_API_URL || "";
  if (baseUrl) return baseUrl.replace(/\/$/, "");
  if (import.meta.env.DEV) return "";
  return "https://crmapi.shreehk.com";
};

export const resolveUploadUrl = (path) => {
  if (!path) return null;
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  const base = getUploadBaseUrl();
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
};
