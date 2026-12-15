import useAuthStore from "../store/Auth.Store";
import { formatDateDisplay } from "./dateDisplayFormat";

const fmtDate = (value) => formatDateDisplay(value, "—");

const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const buildDescription = (product) => {
  const color = product.main_color || product.color || "";
  const parts = [product.shape, color, product.clarity, product.size].filter(Boolean).join(" ");
  const labPart = product.report_no ? ` GIA : ${product.report_no}` : "";
  return `${parts}${labPart}`.trim() || "—";
};

const mapProductToLineItem = (product) => ({
  sku: product.sku || product.mfg_code || "—",
  shape: product.shape || product.cut || "",
  clarity: product.clarity || "",
  color: product.color || "",
  main_color: product.main_color || "",
  size: product.size || "",
  report_no: product.report_no || "",
  pcs: toNumber(product.polish_pcs ?? product.rought_pcs),
  carat: toNumber(product.polish_carat ?? product.rought_carat),
  price: toNumber(product.sell_price ?? product.purchase_price ?? product.price ?? product.cost),
  amount: toNumber(product.sell_amount ?? product.purchase_amount ?? product.amount),
  lab: product.lab || "",
  description: buildDescription(product),
});

/**
 * Maps a transaction stock group (outward/inward row + products) to Venya invoice props.
 */
export function mapTransactionToInvoice(record, options = {}) {
  const {
    productIds = null,
    invoiceTitle = "Purchase Invoice",
    printType,
    company = {},
    disclaimer,
    footerNote = "Receive the above goods as per condition overleaf.",
  } = options;

  const authState = typeof window !== "undefined" ? useAuthStore?.getState?.() || {} : {};

  const allProducts = Array.isArray(record?.products) ? record.products : [];
  const products =
    Array.isArray(productIds) && productIds.length
      ? allProducts.filter((p) => productIds.includes(p.id))
      : allProducts;

  const lineItems = products.map(mapProductToLineItem);
  const subtotal = lineItems.reduce((sum, row) => sum + row.amount, 0);
  const finalAmount = toNumber(record?.final_amount) || subtotal;
  const vatAmount = toNumber(record?.vat_amount);
  const adjustments = finalAmount - subtotal - vatAmount;

  const rawParty = record?.party && typeof record.party === "object" ? record.party : {};
  const isNumericStr = (v) => typeof v === "string" && v.trim() !== "" && !isNaN(Number(v));
  const rawPartyName = record?.party_name && !isNumericStr(record.party_name) ? record.party_name : null;
  const rawPartyParty = typeof record?.party === "string" && !isNumericStr(record.party) ? record.party : null;

  const resolvedPartyName =
    rawPartyName ||
    rawParty.name ||
    rawPartyParty ||
    record?.p_name ||
    (record?.party_name && record.party_name.trim()) ||
    (record?.party != null ? String(record.party) : "") ||
    "—";

  const party = {
    name: resolvedPartyName,
    address: record?.party_address || rawParty.address || record?.address || record?.p_address || "",
    pincode: record?.party_pincode || rawParty.pincode || record?.pincode || record?.p_pincode || "",
    country: record?.party_country || rawParty.country || record?.country || record?.p_country || "",
    contact: record?.party_contact || rawParty.contact || rawParty.contact_number || record?.contact_number || record?.p_contact || record?.contact || record?.phone || record?.tel || "",
    fax: record?.party_fax || rawParty.fax || record?.fax || record?.p_fax || "",
    contactPerson: record?.contact_person || rawParty.contactPerson || rawParty.contact_person || record?.contactPerson || record?.p_contact_person || "",
  };

  const companyPayload = {
    name: company.name || company.company_name || company.companyName || authState.companyName,
    company_name: company.company_name || company.name || authState.companyName,
    shortcutName: company.shortcutName || authState.companyShortcutName,
    logo: company.logo || company.logoUrl || authState.companyLogo || null,
    logoUrl: company.logoUrl || company.logo || authState.companyLogo || null,
    address: company.address || company.companyAddress || authState.companyAddress || null,
    companyAddress: company.companyAddress || company.address || authState.companyAddress || null,
    number: company.number || company.companyNumber || company.tel || authState.companyNumber || null,
    companyNumber: company.companyNumber || company.number || authState.companyNumber || null,
    city: company.city || company.companyCity || authState.companyCity || null,
    companyCity: company.companyCity || company.city || authState.companyCity || null,
    state: company.state || company.companyState || authState.companyState || null,
    companyState: company.companyState || company.state || authState.companyState || null,
    pincode: company.pincode || company.companyPincode || authState.companyPincode || null,
    companyPincode: company.companyPincode || company.pincode || authState.companyPincode || null,
    country: company.country || company.companyCountry || authState.companyCountry || null,
    companyCountry: company.companyCountry || company.country || authState.companyCountry || null,
    email: company.email || company.companyEmail || authState.companyEmail || null,
    companyEmail: company.companyEmail || company.email || authState.companyEmail || null,
    website: company.website || company.companyWebsite || authState.companyWebsite || null,
    companyWebsite: company.companyWebsite || company.website || authState.companyWebsite || null,
    rapnetId: company.rapnetId || company.companyRapnetId || company.rapnet_id || authState.companyRapnetId || null,
    companyRapnetId: company.companyRapnetId || company.rapnetId || authState.companyRapnetId || null,
    skype: company.skype || company.companySkype || company.skype_id || company.skypeId || authState.companySkypeId || authState.companySkype || null,
    companySkype: company.companySkype || company.skype || authState.companySkypeId || null,
    ...company,
  };

  return {
    invoiceTitle,
    printType: printType || "",
    docType: record?.type || "",
    inwardType: record?.inward_type || "",
    type: record?.type || record?.inward_type || "",
    company: companyPayload,
    entryNo: record?.entryno ?? "—",
    invoiceNo: record?.invoiceno ?? "—",
    date: fmtDate(record?.invoicedate || record?.date),
    dueDate: fmtDate(record?.duedate || record?.invoicedate || record?.date),
    reference: record?.reference || "—",
    party,
    lineItems,
    terms: record?.terms ?? "",
    shippingName: record?.shipping_name || "",
    shippingCharge: toNumber(record?.shipping_charge),
    originOf: record?.origin_of || "",
    manufactureOrigin: record?.manufacture_origin || "",
    cif: record?.cif || "",
    paidAmount: toNumber(record?.paid_amount),
    dueAmount: toNumber(record?.due_amount),
    vatAmount,
    vatPercent: record?.vat_percent ?? 7,
    invoiceFrom: toNumber(record?.invoice_from),
    selectedBanks: (() => {
      let compBanks = company?.bank_details || company?.banks;
      if (typeof compBanks === "string" && compBanks.trim()) {
        try {
          compBanks = JSON.parse(compBanks);
        } catch {
          compBanks = [];
        }
      }
      if (!Array.isArray(compBanks)) compBanks = [];

      const hasExplicitSelectedBanks =
        record?.selected_banks != null && record?.selected_banks !== "" ||
        record?.selectedBanks != null && record?.selectedBanks !== "";
      let b = record?.selected_banks ?? record?.selectedBanks;
      if (typeof b === "string" && b.trim()) {
        try {
          b = JSON.parse(b);
        } catch {
          b = [];
        }
      }
      if (Array.isArray(b)) {
        if (b.length === 0 && hasExplicitSelectedBanks) return [];
        if (b.length > 0) {
          if (compBanks.length > 0) {
            return b.map((sb) => {
              const sbLabel = String(sb?.bank_label || "").trim().toLowerCase();
              const sbAcc = String(sb?.account_no || "").trim().toLowerCase();
              const sbName = String(sb?.bank_name || "").trim().toLowerCase();
              const fresh = compBanks.find((cb) => {
                const cbLabel = String(cb?.bank_label || "").trim().toLowerCase();
                const cbAcc = String(cb?.account_no || "").trim().toLowerCase();
                const cbName = String(cb?.bank_name || "").trim().toLowerCase();
                if (sbLabel && cbLabel && sbLabel === cbLabel) return true;
                if (sbAcc && cbAcc && sbAcc === cbAcc) return true;
                if (sbName && cbName && sbName === cbName) return true;
                return false;
              });
              return fresh || sb;
            });
          }
          return b;
        }
      }

      if (compBanks.length > 0) {
        const matched = compBanks.filter((cb) => {
          const lbl = String(cb.bank_label || cb.bank_name || "").toLowerCase();
          if (record?.boc && lbl.includes("boc")) return true;
          if (record?.citi && lbl.includes("citi")) return true;
          if (record?.dbs && lbl.includes("dbs")) return true;
          if (record?.sc && (lbl.includes("sc") || lbl.includes("standard"))) return true;
          return false;
        });
        if (matched.length) return matched;
      }
      return [];
    })(),
    bankFlags: {
      boc: record?.boc,
      citi: record?.citi,
      dbs: record?.dbs,
      sc: record?.sc,
      boc_sksm: record?.boc_sksm,
      citi_sksm: record?.citi_sksm,
    },
    finalAmount,
    totals: {
      subtotal,
      adjustments,
      finalAmount,
    },
    disclaimer,
    footerNote,
  };
}

export default mapTransactionToInvoice;
