import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./client/axiosInstance";
import { toastApiSuccess, toastApiError } from "../utils/toastNotify";
import { toastDeleted } from "../utils/toastNotify";

/**
 * 1. GET Hook - Data fetch karne ke liye
 * @param {string} key - Unique key for caching (e.g., 'users')
 * @param {string} url - API Endpoint
 * @param {object} params - Query parameters (filters, pagination)
 */
export const useFetchApi = (key, url, params = {}, method = 'GET', options = {}) => {
    return useQuery({
        queryKey: [key, url, params, method],
        queryFn: async () => {
            if (method.toUpperCase() === 'POST') {
                const res = await api.post(url, params);
                return res.data;
            } else {
                const res = await api.get(url, { params });
                return res.data;
            }
        },
        staleTime: 5 * 60 * 1000,
        gcTime: 30 * 60 * 1000,
        placeholderData: (previousData) => previousData,
        ...options,
    });
};

const invalidateBySuccessKey = (queryClient, successKey) => {
    if (!successKey) return;
    const targetFirst = Array.isArray(successKey) ? successKey[0] : successKey;
    queryClient.invalidateQueries({
        predicate: (query) => {
            const key = query.queryKey?.[0];
            const queryFirst = Array.isArray(key) ? key[0] : key;
            return queryFirst === targetFirst || key === successKey;
        },
        refetchType: 'active',
    });
};

/**
 * 2. POST Hook - Naya data create karne ke liye
 * @param {string} url - API Endpoint
 * @param {string} successKey - Key to invalidate/refresh after success
 * @param {{ showToast?: boolean }} options - showToast false for read-only POST (reports)
 */
export const usePostApiRequest = (url, successKey, options = {}) => {
    const { showToast = true } = options;
    const queryClient = useQueryClient();

    const mutation = useMutation({
        mutationFn: async (payload) => {
            const res = await api.post(url, payload);
            return res.data;
        },
        onSuccess: (data) => {
            if (data?.status !== false) {
                invalidateBySuccessKey(queryClient, successKey);
            }
            if (showToast) {
                if (data?.status === false) toastApiError({ response: { data } });
                else toastApiSuccess(data);
            }
        },
        onError: (error) => {
            if (showToast) toastApiError(error);
        }
    });

    return {
        ...mutation,
        isLoading: mutation.isPending,
    };
};

/**
 * 3. PUT Hook - Data update karne ke liye
 * @param {string} url - API Endpoint (base url without ID)
 * @param {string} successKey - Key to refresh
 * @param {{ showToast?: boolean }} options
 */
export const usePutApiRequest = (url, successKey, options = {}) => {
    const { showToast = true } = options;
    const queryClient = useQueryClient();

    const mutation = useMutation({
        mutationFn: async ({ id, payload }) => {
            const res = await api.put(`${url}/${id}`, payload);
            return res.data;
        },
        onSuccess: (data) => {
            if (data?.status !== false) {
                invalidateBySuccessKey(queryClient, successKey);
            }
            if (showToast) {
                if (data?.status === false) toastApiError({ response: { data } });
                else toastApiSuccess(data);
            }
        },
        onError: (error) => {
            if (showToast) toastApiError(error);
        }
    });

    return {
        ...mutation,
        isLoading: mutation.isPending,
    };
};

/**
 * 4. DELETE Hook - Data delete karne ke liye
 * @param {string} url - API Endpoint (base url without ID)
 * @param {string} successKey - Key to refresh
 * @param {{ showToast?: boolean }} options
 */
export const useDeleteApiRequest = (url, successKey, options = {}) => {
    const { showToast = true, queryParam } = options;
    const queryClient = useQueryClient();

    const mutation = useMutation({
        mutationFn: async (id) => {
            const res = queryParam
                ? await api.delete(url, { params: { [queryParam]: id } })
                : await api.delete(`${url}/${id}`);
            return res.data;
        },
        onSuccess: (data) => {
            if (data?.status !== false) {
                invalidateBySuccessKey(queryClient, successKey);
            }
            if (showToast) {
                if (data?.status === false) toastApiError({ response: { data } });
                else toastDeleted(data?.message || 'Record deleted successfully');
            }
        },
        onError: (error) => {
            if (showToast) toastApiError(error);
        }
    });

    return {
        ...mutation,
        isLoading: mutation.isPending,
    };
};
