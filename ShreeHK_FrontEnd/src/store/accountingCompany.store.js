import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

const useAccountingCompanyStore = create(
  persist(
    (set) => ({
      companyId: null,
      yearId: null,
      companyName: null,

      setAccountingCompany: ({ companyId, yearId, companyName = null }) =>
        set({
          companyId: companyId != null ? Number(companyId) : null,
          yearId: yearId != null ? Number(yearId) : null,
          companyName: companyName || null,
        }),

      clearAccountingCompany: () =>
        set({
          companyId: null,
          yearId: null,
          companyName: null,
        }),
    }),
    {
      name: "accounting-company-storage",
      storage: createJSONStorage(() => sessionStorage),
    }
  )
);

export default useAccountingCompanyStore;
