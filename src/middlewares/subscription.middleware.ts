import { Request, Response, NextFunction } from "express";
import { ApplicationException } from "../utilites/response/response.js";

export function hasActivePaidSubscription(user: any): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  if (user.planStatus !== "active") return false;
  if (user.subscriptionEndDate && new Date() > new Date(user.subscriptionEndDate)) {
    return false;
  }
  return true;
}

/**
 * Middleware: Require Active Subscription (or 1 Free Trial Formula)
 *
 * - Admins bypass entirely.
 * - Users with an active, non-expired paid subscription pass through.
 * - Logged-in users without a paid subscription get 1 free trial formula:
 *   - While freeTrialFormulasUsed < 1: can browse templates and create 1 formula.
 *   - Once freeTrialFormulasUsed >= 1: can still view/edit/validate their existing
 *     formula (GET/PATCH on /api/formulas), but cannot create additional formulas
 *     until they subscribe.
 */
export const requireActiveSubscription = (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  const user = (req as any).user;

  if (hasActivePaidSubscription(user)) {
    (req as any).isFreeTrial = false;
    return next();
  }

  const baseUrl = String(req.baseUrl || "");
  const method = String(req.method || "").toUpperCase();

  // Expired paid subscriptions: allow read-only access to the user's own saved formulas (for PDF download),
  // while blocking creation, editing, deletion, validation, templates, and ingredients.
  const isExpiredPaid =
    user?.planStatus === "expired" ||
    Boolean(user?.subscriptionEndDate && new Date() > new Date(user.subscriptionEndDate));

  if (isExpiredPaid) {
    const isReadingSavedFormulas =
      baseUrl.includes("/api/formulas") &&
      method === "GET" &&
      !req.path.includes("/validate");

    if (isReadingSavedFormulas) {
      (req as any).isExpiredReadOnly = true;
      return next();
    }

    return next(
      new ApplicationException(
        "Your subscription has expired. You can still download your existing formulas as PDF, or resubscribe to create new formulas.",
        403
      )
    );
  }

  const used = Number(user?.freeTrialFormulasUsed || 0);
  if (used < 1) {
    (req as any).isFreeTrial = true;
    return next();
  }

  // Allow users who used their 1 free formula to still view/edit/validate that formula
  const isViewingOrEditingExistingFormula =
    baseUrl.includes("/api/formulas") &&
    (method === "GET" || method === "PATCH") &&
    !req.path.includes("from-template");

  if (isViewingOrEditingExistingFormula) {
    (req as any).isFreeTrial = true;
    return next();
  }

  return next(
    new ApplicationException(
      "You have used your 1 free trial formula. Please subscribe to a plan to create more formulas.",
      403
    )
  );
};
