import { Request, Response, CookieOptions } from "express";

export const ACCESS_COOKIE_NAME = "ybc_access";
export const REFRESH_COOKIE_NAME = "ybc_refresh";
const LEGACY_COOKIE_NAME = "ybc_token";

const getBaseCookieOptions = (): CookieOptions => {
  const isProd = process.env.NODE_ENV === "production";
  const cookieDomain = (process.env.COOKIE_DOMAIN || "").trim();

  const options: CookieOptions = {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
  };

  if (cookieDomain) {
    options.domain = cookieDomain;
  } else if (isProd) {
    options.domain = ".yourbrandformulator.com";
  }

  return options;
};

export const setAuthCookies = (
  res: Response,
  accessToken: string,
  refreshToken: string
): void => {
  const base = getBaseCookieOptions();

  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    ...base,
    path: "/",
    maxAge: 15 * 60 * 1000, // 15 minutes
  });

  // Refresh cookie is scoped ONLY to /auth endpoints
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...base,
    path: "/auth",
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  });
};

export const clearAuthCookies = (res: Response): void => {
  const base = getBaseCookieOptions();
  res.clearCookie(ACCESS_COOKIE_NAME, { ...base, path: "/" });
  res.clearCookie(REFRESH_COOKIE_NAME, { ...base, path: "/auth" });
  res.clearCookie(LEGACY_COOKIE_NAME, { ...base, path: "/" });
};

const getCookieValue = (req: Request, name: string): string | null => {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;

  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      const rawVal = pair.slice(idx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return null;
};

export const getAccessTokenFromCookie = (req: Request): string | null => {
  return getCookieValue(req, ACCESS_COOKIE_NAME);
};

export const getRefreshTokenFromCookie = (req: Request): string | null => {
  return getCookieValue(req, REFRESH_COOKIE_NAME);
};
