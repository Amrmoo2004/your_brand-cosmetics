import { Request, Response } from "express";
import { supplierModel } from "../DB/models/supplier.model.js";
import { BadRequestException } from "../../utilites/response/response.js";
import { stripUndefined } from "../../utilites/helpers/stripUndefined.js";
import { memoryCache } from "../../utilites/cache/memoryCache.js";
import * as validation from "./supplier.validation.js";

const PUBLIC_CACHE_PREFIX = "suppliers:public:";

class SupplierService {
  // Public: supplier submits a join request (always starts as "pending")
  apply = async (req: Request, res: Response): Promise<void> => {
    const data = validation.submitSupplierSchema.parse(req.body);

    const existingPending = await supplierModel
      .findOne({
        email: data.email.toLowerCase(),
        status: "pending",
      })
      .select("_id")
      .lean();

    if (existingPending) {
      throw new BadRequestException(
        "A pending supplier request with this email already exists. Our team will contact you soon."
      );
    }

    const supplier = await supplierModel.create(
      stripUndefined({
        ...data,
        status: "pending",
        isFeatured: false,
      }) as any
    );

    res.status(201).json({
      message: "Supplier request submitted successfully. Our team will contact you for review.",
      supplier: {
        _id: supplier._id,
        companyName: supplier.companyName,
        status: supplier.status,
      },
    });
  };

  // Public: list ONLY approved suppliers for the public directory
  getPublicApproved = async (req: Request, res: Response): Promise<void> => {
    const specialty = String(req.query.specialty || "").trim().slice(0, 80);
    const country = String(req.query.country || "").trim().slice(0, 80).toLowerCase();
    const q = String(req.query.q || "").trim().slice(0, 100).toLowerCase();

    const allApproved = await memoryCache.getOrSet(
      `${PUBLIC_CACHE_PREFIX}all`,
      () =>
        supplierModel
          .find({ status: "approved" })
          .select("-adminNotes -reviewedBy")
          .sort({ isFeatured: -1, createdAt: -1 })
          .lean(),
      2 * 60 * 1000
    );

    const suppliers = allApproved.filter((s: any) => {
      if (specialty && specialty !== "all" && s.specialty !== specialty) return false;
      if (country && country !== "all" && !String(s.country || "").toLowerCase().includes(country)) {
        return false;
      }
      if (q) {
        const products = Array.isArray(s.productsOffered) ? s.productsOffered.join(" ") : "";
        const haystack = `${s.companyName || ""} ${s.description || ""} ${s.country || ""} ${s.city || ""} ${products}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    res.status(200).json({
      message: "Approved suppliers retrieved successfully",
      count: suppliers.length,
      suppliers,
    });
  };

  // Admin: list all suppliers (pending / approved / rejected) with summary counts
  getAllAdmin = async (req: Request, res: Response): Promise<void> => {
    const status = String(req.query.status || "").trim();
    const filter: Record<string, any> = {};
    if (status && status !== "all") filter.status = status;

    const [suppliers, countsAgg] = await Promise.all([
      supplierModel.find(filter).sort({ createdAt: -1 }).lean(),
      supplierModel.aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);

    const counts = { pending: 0, approved: 0, rejected: 0, total: 0 };
    for (const row of countsAgg) {
      if (row._id === "pending") counts.pending = row.count;
      else if (row._id === "approved") counts.approved = row.count;
      else if (row._id === "rejected") counts.rejected = row.count;
      counts.total += row.count;
    }

    res.status(200).json({
      message: "Suppliers retrieved successfully",
      count: suppliers.length,
      counts,
      suppliers,
    });
  };

  // Admin: directly create a supplier (defaults to approved)
  createAdmin = async (req: Request, res: Response): Promise<void> => {
    const data = validation.adminCreateSupplierSchema.parse(req.body);
    const adminId = (req as any).user._id;

    const supplier = await supplierModel.create(
      stripUndefined({
        ...data,
        reviewedBy: adminId,
        reviewedAt: new Date(),
      }) as any
    );

    memoryCache.invalidatePrefix(PUBLIC_CACHE_PREFIX);

    res.status(201).json({
      message: "Supplier created successfully",
      supplier,
    });
  };

  // Admin: approve / reject / revert to pending (+ optional adminNotes & isFeatured)
  review = async (req: Request, res: Response): Promise<void> => {
    const { id } = validation.supplierIdParamSchema.parse(req.params);
    const data = validation.reviewSupplierSchema.parse(req.body);
    const adminId = (req as any).user._id;

    const supplier = await supplierModel.findByIdAndUpdate(
      id,
      stripUndefined({
        ...data,
        reviewedBy: adminId,
        reviewedAt: new Date(),
      }) as any,
      { new: true, runValidators: true }
    );

    if (!supplier) {
      throw new BadRequestException("Supplier not found");
    }

    memoryCache.invalidatePrefix(PUBLIC_CACHE_PREFIX);

    res.status(200).json({
      message: `Supplier status updated to ${supplier.status}`,
      supplier,
    });
  };

  // Admin: update supplier fields
  update = async (req: Request, res: Response): Promise<void> => {
    const { id } = validation.supplierIdParamSchema.parse(req.params);
    const data = validation.updateSupplierSchema.parse(req.body);

    const supplier = await supplierModel.findByIdAndUpdate(
      id,
      stripUndefined(data as any),
      { new: true, runValidators: true }
    );

    if (!supplier) {
      throw new BadRequestException("Supplier not found");
    }

    memoryCache.invalidatePrefix(PUBLIC_CACHE_PREFIX);

    res.status(200).json({
      message: "Supplier updated successfully",
      supplier,
    });
  };

  // Admin: delete supplier
  remove = async (req: Request, res: Response): Promise<void> => {
    const { id } = validation.supplierIdParamSchema.parse(req.params);
    const deleted = await supplierModel.findByIdAndDelete(id);
    if (!deleted) {
      throw new BadRequestException("Supplier not found");
    }

    memoryCache.invalidatePrefix(PUBLIC_CACHE_PREFIX);

    res.status(200).json({
      message: "Supplier deleted successfully",
    });
  };
}

export const supplierService = new SupplierService();
