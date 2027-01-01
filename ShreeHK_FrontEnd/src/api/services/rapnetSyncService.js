import { api } from "../client/axiosInstance";
import { ENDPOINTS } from "../endpoints";

export const fetchRapnetSyncConfig = async () => {
    const res = await api.get(ENDPOINTS.rapnetSync.config);
    return res.data;
};

export const saveRapnetSyncConfig = async (payload) => {
    const res = await api.put(ENDPOINTS.rapnetSync.saveConfig, payload);
    return res.data;
};

export const startRapnetSync = async () => {
    const res = await api.post(ENDPOINTS.rapnetSync.start, {});
    return res.data;
};

export const pauseRapnetSync = async () => {
    const res = await api.post(ENDPOINTS.rapnetSync.pause, {});
    return res.data;
};

export const previewRapnetSyncStock = async (filters) => {
    const res = await api.post(ENDPOINTS.rapnetSync.preview, filters || {});
    return res.data;
};

export const runRapnetSyncNow = async (filters) => {
    const res = await api.post(ENDPOINTS.rapnetSync.run, filters ? { filters } : {});
    return res.data;
};

export const clearAllRapnetStock = async (payload) => {
    const res = await api.post(ENDPOINTS.rapnetSync.clearAll, payload);
    return res.data;
};

export const fetchRapnetSyncLogs = async (params) => {
    const res = await api.get(ENDPOINTS.rapnetSync.logs, { params });
    return res.data;
};

export const fetchRapnetSyncLogDetail = async (id) => {
    const res = await api.get(ENDPOINTS.rapnetSync.logDetail(id));
    return res.data;
};
